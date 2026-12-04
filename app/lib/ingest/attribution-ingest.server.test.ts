/**
 * Unit tests for the Amazon Attribution → `daily_attribution_performance`
 * ingest orchestrator.
 *
 * Covers:
 *  - `runAttributionIngest` happy path: `ingest_runs` row shape,
 *    transform invocation, commit shape (rows + sourceAsOf=undefined),
 *    droppedUnstructured pass-through.
 *  - Fetch failure → run finalized as `failed`, no rows written.
 *  - Malformed API row → run finalized as `failed`.
 *  - Long error message truncation.
 *  - Upsert SQL shape: targets `(date, canonical_ad_group_key, publisher)`,
 *    overwrites all metric/name columns on conflict.
 *  - `computeDefaultWindow`, `parseCliWindow` helpers.
 *  - `runAttributionIngestWithDefaults` cron-path composition.
 */

import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema";
import {
  buildAttributionUpsert,
  computeDefaultWindow,
  parseCliWindow,
  PROD_DB_HOSTS,
  runAttributionIngest,
  runAttributionIngestWithDefaults,
} from "./attribution-ingest.server";
import { AttributionIngestError } from "./attribution-ingest.types";
import type {
  AttributionIngestDao,
  CommitAttributionSuccessInput,
  CommitIngestRunFailureInput,
  FetchAttributionReport,
  StartIngestRunInput,
} from "./attribution-ingest.types";
import type { AttributionReportRow } from "./attribution-client.types";
import type { ResolvedAttributionEnv } from "./attribution-client.types";
import type { AttributionPerformanceRow } from "./attribution-transform.types";
import type { IngestWindow } from "./amazon-ingest.types";

vi.mock("./attribution-client.server", async () => {
  const actual = await vi.importActual<
    typeof import("./attribution-client.server")
  >("./attribution-client.server");
  return {
    ...actual,
    fetchAttributionAccessToken: vi.fn(async () => "fake-attribution-token"),
  };
});

const SILENT_LOGGER: Pick<Console, "log" | "warn"> = {
  log: () => {},
  warn: () => {},
};

const FIXED_RUN_ID = "00000000-0000-0000-0000-000000000099";
const WINDOW: IngestWindow = { since: "2026-04-01", until: "2026-04-14" };

interface RecordingDao extends AttributionIngestDao {
  startCalls: StartIngestRunInput[];
  successCalls: CommitAttributionSuccessInput[];
  failureCalls: CommitIngestRunFailureInput[];
}

function createRecordingDao(
  overrides: Partial<{
    onStart: () => Promise<{ id: string }>;
    onSuccess: (
      input: CommitAttributionSuccessInput,
    ) => Promise<{ rowsWritten: number }>;
    onFailure: (input: CommitIngestRunFailureInput) => Promise<void>;
  }> = {},
): RecordingDao {
  const startCalls: StartIngestRunInput[] = [];
  const successCalls: CommitAttributionSuccessInput[] = [];
  const failureCalls: CommitIngestRunFailureInput[] = [];
  return {
    startCalls,
    successCalls,
    failureCalls,
    async startRun(input) {
      startCalls.push(input);
      if (overrides.onStart !== undefined) return overrides.onStart();
      return { id: FIXED_RUN_ID };
    },
    async commitSuccess(input) {
      successCalls.push(input);
      if (overrides.onSuccess !== undefined) return overrides.onSuccess(input);
      return { rowsWritten: input.rows.length };
    },
    async commitFailure(input) {
      failureCalls.push(input);
      if (overrides.onFailure !== undefined) await overrides.onFailure(input);
    },
  };
}

function makeApiRow(
  overrides: Partial<AttributionReportRow> = {},
): AttributionReportRow {
  return {
    date: "20260410",
    campaignId: "BELLYCREAM_META_USA_20260203",
    adGroupId: "BELLYCREAM_AG_1",
    publisher: "Meta",
    "Click-throughs": "12",
    attributedDetailPageViewsClicks14d: "8",
    attributedAddToCartClicks14d: "3",
    attributedPurchases14d: "2",
    unitsSold14d: "2",
    attributedSales14d: "39.99",
    totalAttributedSales14d: "42.50",
    brb_bonus_amount: "1.23",
    ...overrides,
  };
}

describe("runAttributionIngest", () => {
  it("starts a run, commits transformed rows, drops unstructured campaigns", async () => {
    const dao = createRecordingDao();
    const apiRows: AttributionReportRow[] = [
      makeApiRow(),
      makeApiRow({
        campaignId: "EYEGEL_PR_USA_20260324", // PR token → unstructured (Q2)
        adGroupId: "EYEGEL_AG_1",
      }),
      makeApiRow({
        campaignId: "Applovin", // unstructured (Q4)
        adGroupId: "Applovin_AG",
      }),
    ];
    const fetchReport: FetchAttributionReport = vi.fn(async () => apiRows);

    const result = await runAttributionIngest({
      window: WINDOW,
      fetchReport,
      dao,
      logger: SILENT_LOGGER,
    });

    expect(result.status).toBe("succeeded");
    expect(result.rowsWritten).toBe(1);
    expect(result.droppedUnstructured).toBe(2);
    expect(result.droppedNullPublisher).toBe(0);
    expect(result.window).toEqual(WINDOW);
    expect(dao.startCalls).toEqual([
      {
        source: "amazon_attribution",
        windowStart: WINDOW.since,
        windowEnd: WINDOW.until,
      },
    ]);
    expect(dao.failureCalls).toEqual([]);
    expect(dao.successCalls).toHaveLength(1);
    const commit = dao.successCalls[0];
    if (commit === undefined) throw new Error("expected one success call");
    expect(commit.runId).toBe(FIXED_RUN_ID);
    expect(commit.sourceAsOf).toBeUndefined();
    expect(commit.rows).toHaveLength(1);
    const row: AttributionPerformanceRow | undefined = commit.rows[0];
    if (row === undefined) throw new Error("expected one transformed row");
    expect(row.date).toBe("2026-04-10");
    expect(row.campaignId).toBe("BELLYCREAM_META_USA_20260203");
    expect(row.publisher).toBe("Meta");
    expect(row.clickThroughs).toBe(12);
    expect(row.attributedSales).toBe("39.99");
    expect(row.brbBonusAmount).toBe("1.23");
    expect(row.canonicalAdGroupKey).toBe(
      "BELLYCREAM_META_USA_20260203|BELLYCREAM_AG_1",
    );
    expect(row.channelSlug).toBe("meta");
    expect(fetchReport).toHaveBeenCalledTimes(1);
    expect(fetchReport).toHaveBeenCalledWith(WINDOW);
  });

  it("commits success with rowsWritten=0 when the report is empty", async () => {
    const dao = createRecordingDao();
    const fetchReport: FetchAttributionReport = async () => [];

    const result = await runAttributionIngest({
      window: WINDOW,
      fetchReport,
      dao,
      logger: SILENT_LOGGER,
    });

    expect(result.status).toBe("succeeded");
    expect(result.rowsWritten).toBe(0);
    expect(result.droppedUnstructured).toBe(0);
    expect(result.droppedNullPublisher).toBe(0);
    expect(dao.successCalls[0]?.rows).toEqual([]);
  });

  it("drops API rows whose publisher is null and counts them separately", async () => {
    const dao = createRecordingDao();
    const apiRows: AttributionReportRow[] = [
      makeApiRow(),
      makeApiRow({ publisher: null }),
      makeApiRow({ publisher: undefined }),
    ];
    const fetchReport: FetchAttributionReport = async () => apiRows;

    const result = await runAttributionIngest({
      window: WINDOW,
      fetchReport,
      dao,
      logger: SILENT_LOGGER,
    });

    expect(result.status).toBe("succeeded");
    expect(result.rowsWritten).toBe(1);
    expect(result.droppedUnstructured).toBe(0);
    expect(result.droppedNullPublisher).toBe(2);
  });

  it("finalizes the run as failed when the API fetch rejects", async () => {
    const dao = createRecordingDao();
    const fetchReport: FetchAttributionReport = async () => {
      throw new Error("Attribution API error: HTTP 500");
    };

    await expect(
      runAttributionIngest({
        window: WINDOW,
        fetchReport,
        dao,
        logger: SILENT_LOGGER,
      }),
    ).rejects.toBeInstanceOf(AttributionIngestError);

    expect(dao.startCalls).toHaveLength(1);
    expect(dao.successCalls).toEqual([]);
    expect(dao.failureCalls).toHaveLength(1);
    expect(dao.failureCalls[0]?.errorMessage).toContain("HTTP 500");
  });

  it("finalizes the run as failed when an API row fails validation", async () => {
    const dao = createRecordingDao();
    // Missing required `adGroupId` and metric strings. (`publisher`
    // is intentionally _not_ required — null publishers are dropped
    // with a counter rather than failing the run.)
    const fetchReport: FetchAttributionReport = async () => [
      { date: "20260410", campaignId: "BELLYCREAM_META_USA_20260203" },
    ];

    await expect(
      runAttributionIngest({
        window: WINDOW,
        fetchReport,
        dao,
        logger: SILENT_LOGGER,
      }),
    ).rejects.toBeInstanceOf(AttributionIngestError);

    expect(dao.successCalls).toEqual([]);
    expect(dao.failureCalls).toHaveLength(1);
    expect(dao.failureCalls[0]?.errorMessage).toContain("failed validation");
  });

  it("truncates a very long error message before recording it", async () => {
    const dao = createRecordingDao();
    const oversized = "x".repeat(5_000);
    const fetchReport: FetchAttributionReport = async () => {
      throw new Error(oversized);
    };

    await expect(
      runAttributionIngest({
        window: WINDOW,
        fetchReport,
        dao,
        logger: SILENT_LOGGER,
      }),
    ).rejects.toBeInstanceOf(AttributionIngestError);

    const failure = dao.failureCalls[0];
    if (failure === undefined) throw new Error("expected one failure call");
    expect(failure.errorMessage.length).toBeLessThanOrEqual(1024);
    expect(failure.errorMessage.startsWith("xxxx")).toBe(true);
  });
});

describe("buildAttributionUpsert", () => {
  const sqlOnlyDb = drizzle(neon("postgres://user:pass@localhost/db"), {
    schema,
  });

  const ROW: AttributionPerformanceRow = {
    date: "2026-04-10",
    campaignId: "BELLYCREAM_META_USA_20260203",
    adGroupId: "BELLYCREAM_AG_1",
    canonicalAdGroupKey: "BELLYCREAM_META_USA_20260203|BELLYCREAM_AG_1",
    publisher: "Meta",
    campaignName: "BELLYCREAM_META_USA_20260203",
    adGroupName: "BELLYCREAM_AG_1",
    canonicalAdGroupName: "BELLYCREAM_AG_1",
    clickThroughs: 12,
    detailPageViews: 8,
    addToCarts: 3,
    purchases: 2,
    unitsSold: 2,
    attributedSales: "39.99",
    totalAttributedSales: "42.50",
    brbBonusAmount: "1.23",
    productSlug: "belly_cream",
    channelSlug: "meta",
    platform: "META",
    country: "USA",
  };

  it("emits an INSERT ... ON CONFLICT (date, canonical_ad_group_key, publisher) DO UPDATE", () => {
    const { sql: sqlString } = buildAttributionUpsert(sqlOnlyDb, ROW).toSQL();
    expect(sqlString).toMatch(/insert into "daily_attribution_performance"/i);
    expect(sqlString.toLowerCase()).toContain("on conflict");
    expect(sqlString.toLowerCase()).toContain("do update");
    expect(sqlString.toLowerCase()).toContain("date");
    expect(sqlString.toLowerCase()).toContain("canonical_ad_group_key");
    expect(sqlString.toLowerCase()).toContain("publisher");
  });

  it("overwrites every metric and name column on conflict", () => {
    const { sql: sqlString } = buildAttributionUpsert(sqlOnlyDb, ROW).toSQL();
    const setClause = sqlString.toLowerCase().split("do update set")[1] ?? "";
    for (const col of [
      "campaign_id",
      "ad_group_id",
      "canonical_ad_group_key",
      "campaign_name",
      "ad_group_name",
      "channel_slug",
      "country_code",
      "product_slug",
      "click_throughs",
      "detail_page_views",
      "add_to_carts",
      "purchases",
      "units_sold",
      "attributed_sales",
      "total_attributed_sales",
      "brb_bonus_amount",
    ]) {
      expect(setClause).toContain(`excluded.${col}`);
    }
  });
});

describe("computeDefaultWindow", () => {
  it("returns trailing 7 days ending yesterday in America/Los_Angeles", () => {
    const now = new Date(Date.UTC(2026, 4, 2, 0, 30, 0));
    const window = computeDefaultWindow(now);
    expect(window.until).toBe("2026-04-30");
    expect(window.since).toBe("2026-04-24");
  });
});

describe("parseCliWindow", () => {
  it("returns null when neither flag is provided", () => {
    expect(parseCliWindow([])).toBeNull();
  });

  it("parses a valid --since/--until pair", () => {
    expect(
      parseCliWindow(["--since", "2026-01-01", "--until", "2026-01-31"]),
    ).toEqual({ since: "2026-01-01", until: "2026-01-31" });
  });

  it("requires both flags together", () => {
    expect(() => parseCliWindow(["--since", "2026-01-01"])).toThrow(
      /must be provided together/,
    );
  });

  it("rejects malformed dates", () => {
    expect(() =>
      parseCliWindow(["--since", "2026/01/01", "--until", "2026-01-31"]),
    ).toThrow(/YYYY-MM-DD/);
  });

  it("rejects --since after --until", () => {
    expect(() =>
      parseCliWindow(["--since", "2026-02-01", "--until", "2026-01-31"]),
    ).toThrow(/must be on or before/);
  });
});

describe("runAttributionIngestWithDefaults", () => {
  const PROD_HOST = PROD_DB_HOSTS[0];
  if (PROD_HOST === undefined) {
    throw new Error("PROD_DB_HOSTS unexpectedly empty");
  }
  const PROD_URL = `postgres://u:p@${PROD_HOST}/db?sslmode=require`;

  function fakeEnv(): ResolvedAttributionEnv {
    return {
      baseUrl: "https://example.invalid",
      clientId: "id",
      clientSecret: "secret",
      refreshToken: "refresh",
      profileId: "2923890892108124",
    };
  }

  function failingPrompt(): () => Promise<string> {
    return async () => {
      throw new Error("prompt should not be called in unattended mode");
    };
  }

  it("runs the cron path: prod-safety unattended, then ingest", async () => {
    const dao = createRecordingDao();
    const fetchReport: FetchAttributionReport = vi.fn(async () => [
      makeApiRow(),
    ]);

    const result = await runAttributionIngestWithDefaults({
      databaseUrl: PROD_URL,
      target: "prod",
      unattended: true,
      isTty: false,
      prompt: failingPrompt(),
      now: new Date(Date.UTC(2026, 4, 1, 13, 0, 0)),
      logger: SILENT_LOGGER,
      resolveEnv: fakeEnv,
      createFetchReport: () => fetchReport,
      dao,
    });

    expect(result.status).toBe("succeeded");
    expect(result.rowsWritten).toBe(1);
    expect(dao.startCalls).toHaveLength(1);
    expect(dao.successCalls).toHaveLength(1);
    expect(fetchReport).toHaveBeenCalledTimes(1);
  });

  it("falls back to computeDefaultWindow(now) when explicitWindow is omitted", async () => {
    const dao = createRecordingDao();
    const seenWindows: IngestWindow[] = [];
    const fetchReport: FetchAttributionReport = async (window) => {
      seenWindows.push(window);
      return [];
    };

    const now = new Date(Date.UTC(2026, 4, 2, 8, 0, 0));
    const expected = computeDefaultWindow(now);

    await runAttributionIngestWithDefaults({
      databaseUrl: "postgres://u:p@dev-host.example.invalid/db",
      target: "dev",
      unattended: false,
      isTty: false,
      prompt: failingPrompt(),
      now,
      logger: SILENT_LOGGER,
      resolveEnv: fakeEnv,
      createFetchReport: () => fetchReport,
      dao,
    });

    expect(seenWindows).toEqual([expected]);
  });

  it("rejects when the prod-safety gate fails (target=prod but host not in allowlist)", async () => {
    const dao = createRecordingDao();
    const fetchReport: FetchAttributionReport = vi.fn();

    await expect(
      runAttributionIngestWithDefaults({
        databaseUrl: "postgres://u:p@dev-host.example.invalid/db",
        target: "prod",
        unattended: true,
        isTty: false,
        prompt: failingPrompt(),
        explicitWindow: { since: "2026-01-01", until: "2026-01-14" },
        logger: SILENT_LOGGER,
        resolveEnv: fakeEnv,
        createFetchReport: () => fetchReport,
        dao,
      }),
    ).rejects.toThrow(/not in the prod allowlist/);

    expect(fetchReport).not.toHaveBeenCalled();
    expect(dao.startCalls).toEqual([]);
  });
});
