import * as readline from "node:readline/promises";
import { pathToFileURL } from "node:url";

import { and, asc, between, eq, or, sql } from "drizzle-orm";

import type { Database } from "~/lib/db";
import {
  dailyAdPerformance,
  dailySpendCoverage,
  dailySummary,
  ingestRuns,
} from "~/lib/db/schema";
import { parseNullableNumber } from "~/lib/formatting/metrics";
import { assertProdSafety } from "~/lib/ingest/prod-safety.server";
import {
  parseCliWindow,
  truncateBytes,
} from "~/lib/ingest/ingest-lifecycle.server";
import type { IngestWindow } from "~/lib/ingest/ingest-lifecycle.types";
import {
  reconcileDailySpend,
  SPEND_RECONCILIATION_SCOPE,
  SPEND_RECONCILIATION_SOURCE,
} from "./daily-spend-reconciliation";
import type {
  ChannelCountryScope,
  DailySpendCoverageRecord,
  DailySpendReconciliationSummaryRow,
  ReconciliationWindow,
  ScopeSpendFact,
} from "./daily-spend-reconciliation.types";

export { SPEND_RECONCILIATION_SOURCE };

const COVERAGE_INSERT_BATCH_SIZE = 500;
const ERROR_MESSAGE_MAX_BYTES = 1024;

interface ScopeSpendFactQueryRow {
  date: string;
  channelSlug: string;
  countryCode: string;
  spend: string | null;
  spendFactCount: string | null;
}

async function resolveDb(database?: Database): Promise<Database> {
  return database ?? (await import("~/lib/db")).db;
}

/**
 * Aggregate in-scope `daily_ad_performance` spend into per-date coverage facts.
 * `spend` sums non-null `ad_spend`; `spendFactCount` counts rows with a
 * non-null `ad_spend` so the reconciliation can treat row presence (not value)
 * as the coverage signal.
 */
export async function fetchDailySpendCoverageFacts(input: {
  since: string;
  until: string;
  scope?: ReadonlyArray<ChannelCountryScope>;
  database?: Database;
}): Promise<Map<string, ScopeSpendFact[]>> {
  const scope = input.scope ?? SPEND_RECONCILIATION_SCOPE;
  const byDate = new Map<string, ScopeSpendFact[]>();
  if (scope.length === 0) return byDate;

  const database = await resolveDb(input.database);
  const scopePredicate = or(
    ...scope.map((pair) =>
      and(
        eq(dailyAdPerformance.channelSlug, pair.channelSlug),
        eq(dailyAdPerformance.countryCode, pair.countryCode),
      ),
    ),
  );
  const rows: ScopeSpendFactQueryRow[] = await database
    .select({
      date: dailyAdPerformance.date,
      channelSlug: dailyAdPerformance.channelSlug,
      countryCode: dailyAdPerformance.countryCode,
      spend: sql<string | null>`sum(${dailyAdPerformance.adSpend})`,
      spendFactCount: sql<
        string | null
      >`count(*) filter (where ${dailyAdPerformance.adSpend} is not null)`,
    })
    .from(dailyAdPerformance)
    .where(
      and(
        between(dailyAdPerformance.date, input.since, input.until),
        scopePredicate,
      ),
    )
    .groupBy(
      dailyAdPerformance.date,
      dailyAdPerformance.channelSlug,
      dailyAdPerformance.countryCode,
    );

  for (const row of rows) {
    const fact: ScopeSpendFact = {
      channelSlug: row.channelSlug,
      countryCode: row.countryCode,
      spend: parseNullableNumber(row.spend),
      spendFactCount: parseNullableNumber(row.spendFactCount) ?? 0,
    };
    const existing = byDate.get(row.date);
    if (existing === undefined) {
      byDate.set(row.date, [fact]);
    } else {
      existing.push(fact);
    }
  }
  return byDate;
}

async function fetchReconciliationSummaryRows(
  database: Database,
  window: ReconciliationWindow,
): Promise<DailySpendReconciliationSummaryRow[]> {
  const rows = await database
    .select({
      date: dailySummary.date,
      totalAdSpend: dailySummary.totalAdSpend,
      totalAmazonRevenue: dailySummary.totalAmazonRevenue,
      mer: dailySummary.mer,
    })
    .from(dailySummary)
    .where(between(dailySummary.date, window.since, window.until))
    .orderBy(asc(dailySummary.date));

  return rows.map((row) => ({
    date: row.date,
    totalAdSpend: parseNullableNumber(row.totalAdSpend),
    totalAmazonRevenue: parseNullableNumber(row.totalAmazonRevenue),
    mer: parseNullableNumber(row.mer),
  }));
}

export interface DailySpendCoverageDao {
  startRun: (input: {
    windowStart: string;
    windowEnd: string;
  }) => Promise<{ id: string }>;
  commitCoverage: (input: {
    runId: string;
    coverage: ReadonlyArray<DailySpendCoverageRecord>;
    status: "succeeded" | "partial";
  }) => Promise<{ coverageRowsWritten: number }>;
  commitFailure: (input: {
    runId: string;
    errorMessage: string;
  }) => Promise<void>;
}

export function createDailySpendCoverageDao(
  database: Database,
): DailySpendCoverageDao {
  return {
    async startRun({ windowStart, windowEnd }) {
      const inserted = await database
        .insert(ingestRuns)
        .values({
          source: SPEND_RECONCILIATION_SOURCE,
          windowStart,
          windowEnd,
          status: "running",
        })
        .returning({ id: ingestRuns.id });
      const row = inserted[0];
      if (row === undefined) {
        throw new Error(
          "ingest_runs insert returned no rows; cannot record spend coverage.",
        );
      }
      return { id: row.id };
    },

    async commitCoverage({ runId, coverage, status }) {
      for (const batch of chunk(coverage, COVERAGE_INSERT_BATCH_SIZE)) {
        if (batch.length === 0) continue;
        await database.insert(dailySpendCoverage).values(
          batch.map((record) => ({
            reconciliationRunId: runId,
            date: record.date,
            channelSlug: record.channelSlug,
            countryCode: record.countryCode,
            covered: record.covered,
            spend: record.spend === null ? null : record.spend.toFixed(2),
            spendFactCount: record.spendFactCount,
          })),
        );
      }
      await database
        .update(ingestRuns)
        .set({
          status,
          rowsWritten: coverage.length,
          finishedAt: new Date(),
          errorMessage: null,
        })
        .where(eq(ingestRuns.id, runId));
      return { coverageRowsWritten: coverage.length };
    },

    async commitFailure({ runId, errorMessage }) {
      await database
        .delete(dailySpendCoverage)
        .where(eq(dailySpendCoverage.reconciliationRunId, runId));
      await database
        .update(ingestRuns)
        .set({ status: "failed", finishedAt: new Date(), errorMessage })
        .where(eq(ingestRuns.id, runId));
    },
  };
}

export interface RecordDailySpendCoverageResult {
  runId: string;
  status: "succeeded" | "partial";
  coverageRowsWritten: number;
  windowSpendComplete: boolean;
}

/**
 * Historical production coverage writes are intentionally deferred to the
 * operator-backfill MR. Keep the current CLI dev-only rather than suggesting a
 * production wrapper that does not exist.
 */
export function assertSpendCoverageBackfillTarget(target: string): void {
  if (target === "prod") {
    throw new Error(
      "spend-reconciliation backfill is development-database-only; a production backfill wrapper is not available yet.",
    );
  }
}

/**
 * Backfill: reconcile a window and persist its coverage evidence. Append-only
 * and idempotent by conclusion — each run inserts a fresh `ingest_runs` row
 * (source `spend_reconciliation`) plus its coverage rows; the latest succeeded
 * run for a window is authoritative, so a rerun neither double-counts nor
 * conflicts. A window with any `unknown` day finishes `partial`, never
 * `succeeded`, so a partial window can't read as complete downstream.
 */
export async function recordDailySpendCoverage(input: {
  window: ReconciliationWindow;
  scope?: ReadonlyArray<ChannelCountryScope>;
  database?: Database;
  dao?: DailySpendCoverageDao;
  logger?: Pick<Console, "log">;
}): Promise<RecordDailySpendCoverageResult> {
  const scope = input.scope ?? SPEND_RECONCILIATION_SCOPE;
  const logger = input.logger ?? console;
  const database = await resolveDb(input.database);
  const dao = input.dao ?? createDailySpendCoverageDao(database);

  const { id: runId } = await dao.startRun({
    windowStart: input.window.since,
    windowEnd: input.window.until,
  });
  logger.log(
    `[spend-reconciliation] started ingest_runs.id=${runId} window=${input.window.since}..${input.window.until} scope=${scope.map((s) => `${s.channelSlug}/${s.countryCode}`).join(",")}`,
  );

  try {
    const summaryRows = await fetchReconciliationSummaryRows(
      database,
      input.window,
    );
    const coverageFactsByDate = await fetchDailySpendCoverageFacts({
      since: input.window.since,
      until: input.window.until,
      scope,
      database,
    });
    const reconciliation = reconcileDailySpend({
      scope,
      window: input.window,
      summaryRows,
      coverageFactsByDate,
    });
    const status: "succeeded" | "partial" = reconciliation.windowSpendComplete
      ? "succeeded"
      : "partial";
    const { coverageRowsWritten } = await dao.commitCoverage({
      runId,
      coverage: reconciliation.coverage,
      status,
    });
    logger.log(
      `[spend-reconciliation] ingest_runs.id=${runId} ${status}; coverageRowsWritten=${coverageRowsWritten} windowSpendComplete=${reconciliation.windowSpendComplete}`,
    );
    return {
      runId,
      status,
      coverageRowsWritten,
      windowSpendComplete: reconciliation.windowSpendComplete,
    };
  } catch (error: unknown) {
    const errorMessage = truncateBytes(
      error instanceof Error ? error.message : String(error),
      ERROR_MESSAGE_MAX_BYTES,
    );
    await dao.commitFailure({ runId, errorMessage });
    logger.log(
      `[spend-reconciliation] ingest_runs.id=${runId} FAILED: ${errorMessage}`,
    );
    throw error instanceof Error ? error : new Error(errorMessage);
  }
}

function chunk<T>(rows: ReadonlyArray<T>, size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < rows.length; i += size) {
    chunks.push(rows.slice(i, i + size));
  }
  return chunks;
}

const entryArg: string | undefined = process.argv[1];
const isDirectInvocation =
  entryArg !== undefined && import.meta.url === pathToFileURL(entryArg).href;

if (isDirectInvocation) {
  void (async (): Promise<void> => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    try {
      const window: IngestWindow | null = parseCliWindow(process.argv.slice(2));
      if (window === null) {
        throw new Error(
          "spend-reconciliation backfill requires --since and --until (e.g. `--since 2026-01-01 --until 2026-01-31`).",
        );
      }
      const target = process.env["INGEST_TARGET"] ?? "dev";
      assertSpendCoverageBackfillTarget(target);
      await assertProdSafety({
        databaseUrl: process.env["DATABASE_URL"] ?? "",
        target,
        unattended: process.env["INGEST_PROD_UNATTENDED"] === "1",
        window,
        isTty: Boolean(process.stdin.isTTY),
        prompt: (question) => rl.question(question),
        prodCommand: null,
        logPrefix: "spend-reconciliation",
      });
      const result = await recordDailySpendCoverage({ window });
      console.log(
        `[spend-reconciliation] DONE. ingest_runs.id=${result.runId} status=${result.status} coverageRowsWritten=${result.coverageRowsWritten} windowSpendComplete=${result.windowSpendComplete}`,
      );
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[spend-reconciliation] failed: ${message}`);
      process.exit(1);
    } finally {
      rl.close();
    }
  })();
}
