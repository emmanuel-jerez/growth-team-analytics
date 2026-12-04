/**
 * Database checks for the ingest-health agent tool:
 * - `SELECT DISTINCT ON (source)` keeps a low-frequency source's latest run
 *   visible no matter how many runs other sources produced in the window.
 * - Coverage diagnostics summarize only the most recent diagnosed ingest
 *   run and carry its `asOf` timestamp so agents can detect staleness.
 */

import { neon } from "@neondatabase/serverless";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SPEND_RECONCILIATION_SOURCE } from "~/lib/attribution/daily-spend-reconciliation";
import {
  fetchIngestRunSummaries,
  fetchLatestCoverageDiagnostics,
} from "./ingest-health.server";

const SOURCE_PREFIX = "db_test_agent_health";
const BUSY_SOURCE = `${SOURCE_PREFIX}_busy`;
const QUIET_SOURCE = `${SOURCE_PREFIX}_quiet`;
const PRODUCTS_FAILURE_RUN_ID = "00000000-0000-0000-0000-00000000a705";

function requireDatabaseUrl(): string {
  const databaseUrl = process.env["DATABASE_URL"];
  if (databaseUrl === undefined || databaseUrl.trim() === "") {
    throw new Error("DATABASE_URL is required for database integration tests");
  }
  return databaseUrl;
}

const query = neon(requireDatabaseUrl());

async function deleteTestRows(): Promise<void> {
  // Coverage diagnostics cascade with their ingest run.
  await query`
    DELETE FROM ingest_runs WHERE source LIKE ${`${SOURCE_PREFIX}%`}
  `;
  await query`DELETE FROM ingest_runs WHERE id = ${PRODUCTS_FAILURE_RUN_ID}`;
  // The reconciliation run test needs the real source string, so scope its
  // cleanup to the window this file seeds ('2100-02-01'..'2100-02-07').
  await query`
    DELETE FROM ingest_runs
    WHERE source = ${SPEND_RECONCILIATION_SOURCE}
      AND window_start = '2100-02-01' AND window_end = '2100-02-07'
  `;
}

async function insertRun(input: {
  source: string;
  status: string;
  startedAtOffsetMinutes: number;
  rowsWritten: number;
}): Promise<string> {
  const rows = await query`
    INSERT INTO ingest_runs (
      source, window_start, window_end, started_at, finished_at, status,
      rows_written
    )
    VALUES (
      ${input.source}, '2100-02-01', '2100-02-07',
      NOW() - make_interval(mins => ${input.startedAtOffsetMinutes}),
      NOW() - make_interval(mins => ${input.startedAtOffsetMinutes - 1}),
      ${input.status}, ${input.rowsWritten}
    )
    RETURNING id
  `;
  const id: unknown = rows[0]?.["id"];
  if (typeof id !== "string") throw new Error("insertRun returned no id");
  return id;
}

// `fetchLatestCoverageDiagnostics` picks the globally newest `created_at`
// row, so these fixtures use reserved-range timestamps (above any real or
// e2e-leftover row, which live around the present and `2099-*`) to make the
// test rows deterministically the newest on the shared dev database.
async function insertDiagnostic(input: {
  ingestRunId: string;
  matchStatus: string;
  adSpend: string;
  adId: string;
  createdAt: string;
}): Promise<void> {
  await query`
    INSERT INTO meta_url_spend_coverage_diagnostics (
      ingest_run_id, date, destination_url_index, destination_url_count,
      campaign_id, campaign_name, ad_set_id, ad_set_name, ad_id, ad_name,
      ad_spend, impressions, clicks, match_status, review_reason, created_at
    )
    VALUES (
      ${input.ingestRunId}, '2100-02-01', 0, 1,
      'agent-health-campaign', 'Agent Health Campaign',
      'agent-health-ad-set', 'Agent Health Ad Set',
      ${input.adId}, 'Agent Health Ad',
      ${input.adSpend}, 10, 1, ${input.matchStatus}, 'db test row',
      ${input.createdAt}
    )
  `;
}

beforeEach(async () => {
  await deleteTestRows();
});

afterEach(async () => {
  await deleteTestRows();
});

describe("fetchIngestRunSummaries", () => {
  it("keeps a low-frequency source's latest run despite a busy source", async () => {
    await insertRun({
      source: QUIET_SOURCE,
      status: "succeeded",
      startedAtOffsetMinutes: 60 * 24 * 5,
      rowsWritten: 1,
    });
    for (let i = 0; i < 5; i += 1) {
      await insertRun({
        source: BUSY_SOURCE,
        status: i === 0 ? "succeeded" : "failed",
        startedAtOffsetMinutes: 10 + i,
        rowsWritten: 10 - i,
      });
    }

    const lookbackStart = new Date(Date.now() - 7 * 86_400_000);
    const summaries = await fetchIngestRunSummaries(lookbackStart);

    const testLatest = summaries.latestRunsBySource.filter((run) =>
      run.source.startsWith(SOURCE_PREFIX),
    );
    expect(testLatest).toHaveLength(2);
    const busy = testLatest.find((run) => run.source === BUSY_SOURCE);
    const quiet = testLatest.find((run) => run.source === QUIET_SOURCE);
    expect(busy).toMatchObject({ status: "succeeded", rowsWritten: 10 });
    expect(quiet).toMatchObject({ status: "succeeded", rowsWritten: 1 });

    const testProblems = summaries.problemRuns.filter((run) =>
      run.source.startsWith(SOURCE_PREFIX),
    );
    expect(testProblems).toHaveLength(4);
    expect(testProblems.every((run) => run.status === "failed")).toBe(true);
  });

  it("treats a partial spend-reconciliation run as expected, not a problem", async () => {
    // The reconciliation finishes `partial` whenever any day in its window is
    // uncovered, which is the normal outcome for a window with trailing dates.
    // A failed run is still a problem.
    await insertRun({
      source: SPEND_RECONCILIATION_SOURCE,
      status: "partial",
      startedAtOffsetMinutes: 30,
      rowsWritten: 31,
    });
    await insertRun({
      source: SPEND_RECONCILIATION_SOURCE,
      status: "failed",
      startedAtOffsetMinutes: 20,
      rowsWritten: 0,
    });

    const lookbackStart = new Date(Date.now() - 7 * 86_400_000);
    const summaries = await fetchIngestRunSummaries(lookbackStart);

    // Fence to this file's seeded window: real (or leftover) reconciliation
    // runs on the shared dev database may also fall inside the lookback.
    const reconciliationProblems = summaries.problemRuns.filter(
      (run) =>
        run.source === SPEND_RECONCILIATION_SOURCE &&
        run.windowStart === "2100-02-01",
    );
    expect(reconciliationProblems).toHaveLength(1);
    expect(reconciliationProblems[0]?.status).toBe("failed");
    // The latest run stays visible either way, so operators can still see it.
    expect(
      summaries.latestRunsBySource.some(
        (run) => run.source === SPEND_RECONCILIATION_SOURCE,
      ),
    ).toBe(true);
  });

  it("excludes runs older than the lookback window", async () => {
    await insertRun({
      source: QUIET_SOURCE,
      status: "failed",
      startedAtOffsetMinutes: 60 * 24 * 10,
      rowsWritten: 0,
    });

    const lookbackStart = new Date(Date.now() - 7 * 86_400_000);
    const summaries = await fetchIngestRunSummaries(lookbackStart);

    expect(
      summaries.latestRunsBySource.some((run) => run.source === QUIET_SOURCE),
    ).toBe(false);
    expect(
      summaries.problemRuns.some((run) => run.source === QUIET_SOURCE),
    ).toBe(false);
  });

  it("never returns stored source error text for a failed PRODUCTS run", async () => {
    const sensitiveText = "upstream payload contained a secret marker";
    await query`
      INSERT INTO ingest_runs (
        id, source, window_start, window_end, started_at, finished_at, status,
        rows_written, error_message
      )
      VALUES (
        ${PRODUCTS_FAILURE_RUN_ID}, 'amazon_attribution_products',
        '2100-02-01', '2100-02-07', NOW(), NOW(), 'failed', 0,
        ${sensitiveText}
      )
    `;

    const summaries = await fetchIngestRunSummaries(
      new Date(Date.now() - 7 * 86_400_000),
    );
    const serialized = JSON.stringify(summaries);

    expect(serialized).not.toContain(sensitiveText);
    expect(serialized).not.toContain("errorMessage");
  });
});

describe("fetchLatestCoverageDiagnostics", () => {
  it("summarizes only the newest diagnosed run and reports its asOf", async () => {
    const olderRunId = await insertRun({
      source: `${SOURCE_PREFIX}_meta_old`,
      status: "succeeded",
      startedAtOffsetMinutes: 120,
      rowsWritten: 5,
    });
    const newerRunId = await insertRun({
      source: `${SOURCE_PREFIX}_meta_new`,
      status: "succeeded",
      startedAtOffsetMinutes: 5,
      rowsWritten: 5,
    });
    await insertDiagnostic({
      ingestRunId: olderRunId,
      matchStatus: "unmapped",
      adSpend: "999.00",
      adId: "agent-health-ad-old",
      createdAt: "2100-02-01T00:00:00.000Z",
    });
    await insertDiagnostic({
      ingestRunId: newerRunId,
      matchStatus: "unmapped",
      adSpend: "25.00",
      adId: "agent-health-ad-new-1",
      createdAt: "2100-02-02T00:00:00.000Z",
    });
    await insertDiagnostic({
      ingestRunId: newerRunId,
      matchStatus: "matched",
      adSpend: "75.00",
      adId: "agent-health-ad-new-2",
      createdAt: "2100-02-02T00:00:00.000Z",
    });

    const coverage = await fetchLatestCoverageDiagnostics();

    expect(coverage.asOf).not.toBeNull();
    expect(coverage.byMatchStatus).toEqual([
      { matchStatus: "matched", rows: 1, adSpend: 75 },
      { matchStatus: "unmapped", rows: 1, adSpend: 25 },
    ]);
  });
});
