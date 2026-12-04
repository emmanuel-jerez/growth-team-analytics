/**
 * Unit tests for the Amazon Data Kiosk → `daily_summary` ingest
 * orchestrator.
 *
 * Covers:
 *  - `runAmazonIngest` happy path (`ingest_runs` row-shape + commit call
 *    shape) with a fully mocked DAO and Data Kiosk fetchers.
 *  - Data Kiosk fetch failure → run is finalized as `failed`, no rows are
 *    written, the original error propagates.
 *  - Upsert SQL shape: only `total_amazon_revenue` and `day_of_week`
 *    are touched on conflict; `notes`, `total_ad_spend`,
 *    `contribution_margin`, `mer`, `asin_diff_vs_overall` are never
 *    referenced. This is the static stand-in for the plan's
 *    "pre-seeded row" upsert correctness assertion (which needs a
 *    real DB and is verified by the manual smoke test).
 *  - `computeDefaultWindow`, `parseCliWindow`, `dayOfWeekForDate`
 *    helpers.
 *
 * No network. No DB. The "SQL-only" Drizzle client used for the
 * upsert SQL test is constructed against a dummy URL that
 * `@neondatabase/serverless` never actually dials — it is only used
 * to drive Drizzle's query builder + `.toSQL()`.
 */

import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema";
import {
  aggregateMappedAsinRows,
  aggregateMappedUnitSalesRows,
  assertProdSafety,
  buildAmazonIngestSuccessWritePlan,
  buildAmazonSalesChannelSeedUpsert,
  buildDailyProductRevenueUpsert,
  buildDailySummaryUpsert,
  buildDailyUnitSalesUpsert,
  computeDefaultWindow,
  createFetchAsinRowsFromDataKioskQuery,
  dayOfWeekForDate,
  enumerateInclusiveDates,
  extractTimedOutDataKioskQueryId,
  parseDataKioskQueryId,
  parseCliWindow,
  PROD_DB_HOSTS,
  runAmazonDailySummaryComparison,
  runAmazonIngest,
  runAmazonIngestWithDefaults,
  toDailySummaryRowsFromAsinRows,
} from "./amazon-ingest.server";
import { chunkAmazonIngestUpserts } from "./amazon-ingest-dao.server";
import type { ResolvedSpApiEnv } from "./amazon-spapi-client.server";

vi.mock("./amazon-spapi-client.server", async () => {
  const actual = await vi.importActual<
    typeof import("./amazon-spapi-client.server")
  >("./amazon-spapi-client.server");
  return {
    ...actual,
    fetchAccessToken: vi.fn(async () => "fake-access-token"),
  };
});
vi.mock("./amazon-data-kiosk-client.server", async () => {
  const actual = await vi.importActual<
    typeof import("./amazon-data-kiosk-client.server")
  >("./amazon-data-kiosk-client.server");
  return {
    ...actual,
    awaitDataKioskQuery: vi.fn(),
    fetchDataKioskDocumentJson: vi.fn(),
  };
});
import {
  awaitDataKioskQuery,
  fetchDataKioskDocumentJson,
} from "./amazon-data-kiosk-client.server";
import { AmazonIngestError } from "./amazon-ingest.types";
import type {
  AmazonIngestDao,
  CommitIngestRunFailureInput,
  CommitIngestRunSuccessInput,
  FetchUsDailyAsinRevenueRows,
  FetchUsDailySummaryRowsFromDataKiosk,
  FetchUsSalesAndTrafficReport,
  IngestWindow,
  StartIngestRunInput,
} from "./amazon-ingest.types";
import type {
  DailyAmazonAsinRevenueRow,
  DailyAmazonRevenueRow,
} from "./amazon-transform.types";

const SILENT_LOGGER: Pick<Console, "log" | "warn"> = {
  log: () => {},
  warn: () => {},
};

interface RecordingLogger extends Pick<Console, "log" | "warn"> {
  logs: string[];
  warnings: string[];
}

function createRecordingLogger(): RecordingLogger {
  const logs: string[] = [];
  const warnings: string[] = [];
  return {
    logs,
    warnings,
    log: (message?: unknown) => {
      logs.push(String(message));
    },
    warn: (message?: unknown) => {
      warnings.push(String(message));
    },
  };
}

const FIXED_RUN_ID = "00000000-0000-0000-0000-000000000001";
const WINDOW: IngestWindow = { since: "2026-01-01", until: "2026-01-03" };
const EMPTY_FETCH_ASIN_ROWS: FetchUsDailyAsinRevenueRows = async () => [];

function fakeEnvForFetcher(): ResolvedSpApiEnv {
  return {
    region: "na",
    baseUrl: "https://example.invalid",
    clientId: "id",
    clientSecret: "secret",
    refreshToken: "refresh",
    marketplaceIds: ["ATVPDKIKX0DER"],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

interface RecordingDao extends AmazonIngestDao {
  startCalls: StartIngestRunInput[];
  childAsinCalls: number;
  successCalls: CommitIngestRunSuccessInput[];
  failureCalls: CommitIngestRunFailureInput[];
  timedOutDataKioskQueryLookups: Array<{
    source: string;
    windowStart: string;
    windowEnd: string;
  }>;
}

function createRecordingDao(
  overrides: Partial<{
    onStart: () => Promise<{ id: string }>;
    onListMappedChildAsins: () => Promise<string[]>;
    onSuccess: (
      input: CommitIngestRunSuccessInput,
    ) => Promise<{ rowsWritten: number }>;
    onFailure: (input: CommitIngestRunFailureInput) => Promise<void>;
    onFindTimedOutDataKioskQuery: () => Promise<string | null>;
  }> = {},
): RecordingDao {
  const startCalls: StartIngestRunInput[] = [];
  let childAsinCalls = 0;
  const successCalls: CommitIngestRunSuccessInput[] = [];
  const failureCalls: CommitIngestRunFailureInput[] = [];
  const timedOutDataKioskQueryLookups: Array<{
    source: string;
    windowStart: string;
    windowEnd: string;
  }> = [];
  return {
    startCalls,
    get childAsinCalls() {
      return childAsinCalls;
    },
    successCalls,
    failureCalls,
    timedOutDataKioskQueryLookups,
    async startRun(input) {
      startCalls.push(input);
      if (overrides.onStart !== undefined) {
        return overrides.onStart();
      }
      return { id: FIXED_RUN_ID };
    },
    async listMappedChildAsins() {
      childAsinCalls += 1;
      if (overrides.onListMappedChildAsins !== undefined) {
        return overrides.onListMappedChildAsins();
      }
      return [];
    },
    async findLatestTimedOutDataKioskQuery(input) {
      timedOutDataKioskQueryLookups.push(input);
      if (overrides.onFindTimedOutDataKioskQuery !== undefined) {
        return overrides.onFindTimedOutDataKioskQuery();
      }
      return null;
    },
    async commitSuccess(input) {
      successCalls.push(input);
      if (overrides.onSuccess !== undefined) {
        return overrides.onSuccess(input);
      }
      return { rowsWritten: input.rows.length };
    },
    async commitFailure(input) {
      failureCalls.push(input);
      if (overrides.onFailure !== undefined) {
        await overrides.onFailure(input);
      }
    },
  };
}

describe("runAmazonIngest", () => {
  it("starts a run, commits the transformed rows, and returns succeeded", async () => {
    const dao = createRecordingDao({
      onListMappedChildAsins: async () => ["B012345678"],
    });
    const fetchDataKioskSummaryRows: FetchUsDailySummaryRowsFromDataKiosk =
      vi.fn(async (): Promise<DailyAmazonRevenueRow[]> => [
        {
          date: "2026-01-01",
          totalAmazonRevenue: "200.00",
          currencyCode: "USD",
        },
        {
          date: "2026-01-02",
          totalAmazonRevenue: "1100.50",
          currencyCode: "USD",
        },
        {
          date: "2026-01-03",
          totalAmazonRevenue: "50.26",
          currencyCode: "USD",
        },
      ]);

    const result = await runAmazonIngest({
      window: WINDOW,
      fetchAsinRows: EMPTY_FETCH_ASIN_ROWS,
      fetchDataKioskSummaryRows,
      dao,
      logger: SILENT_LOGGER,
    });

    expect(result).toEqual({
      ingestRunId: FIXED_RUN_ID,
      status: "succeeded",
      rowsWritten: 3,
      window: WINDOW,
    });

    expect(dao.startCalls).toEqual([
      {
        source: "amazon_spapi",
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
    expect(commit.rows).toEqual<DailyAmazonRevenueRow[]>([
      {
        date: "2026-01-01",
        totalAmazonRevenue: "200.00",
        currencyCode: "USD",
      },
      {
        date: "2026-01-02",
        totalAmazonRevenue: "1100.50",
        currencyCode: "USD",
      },
      {
        date: "2026-01-03",
        totalAmazonRevenue: "50.26",
        currencyCode: "USD",
      },
    ]);
    expect(commit.asinRows).toEqual([]);
    expect(fetchDataKioskSummaryRows).toHaveBeenCalledWith(WINDOW, [
      "B012345678",
    ]);
  });

  it("commits success with rowsWritten=0 when Data Kiosk returns no rows", async () => {
    const dao = createRecordingDao({
      onListMappedChildAsins: async () => ["B012345678"],
    });
    const fetchDataKioskSummaryRows: FetchUsDailySummaryRowsFromDataKiosk =
      async () => [];

    const result = await runAmazonIngest({
      window: WINDOW,
      fetchAsinRows: EMPTY_FETCH_ASIN_ROWS,
      fetchDataKioskSummaryRows,
      dao,
      logger: SILENT_LOGGER,
    });

    expect(result.status).toBe("succeeded");
    expect(result.rowsWritten).toBe(0);
    expect(dao.successCalls).toHaveLength(1);
    expect(dao.successCalls[0]?.rows).toEqual([]);
    expect(dao.successCalls[0]?.asinRows).toEqual([]);
    expect(dao.successCalls[0]?.sourceAsOf).toBeUndefined();
  });

  it("fetches Data Kiosk child-ASIN revenue rows for single-day windows", async () => {
    const dao = createRecordingDao({
      onListMappedChildAsins: async () => ["B0CGB215HR", "UNMAPPED"],
      onSuccess: async (input) => ({
        rowsWritten: input.rows.length + input.asinRows.length,
      }),
    });
    const singleDayWindow: IngestWindow = {
      since: "2026-01-02",
      until: "2026-01-02",
    };
    const fetchDataKioskSummaryRows: FetchUsDailySummaryRowsFromDataKiosk =
      async () => [
        {
          date: "2026-01-02",
          totalAmazonRevenue: "1000.00",
          currencyCode: "USD",
        },
      ];
    const fetchAsinRows: FetchUsDailyAsinRevenueRows = async () => [
      {
        date: "2026-01-02",
        childAsin: "B0CGB215HR",
        revenue: "112.34",
        unitsSold: 4,
        currencyCode: "USD",
      },
      {
        date: "2026-01-02",
        childAsin: "UNMAPPED",
        revenue: "999.00",
        unitsSold: 99,
        currencyCode: "USD",
      },
    ];

    const result = await runAmazonIngest({
      window: singleDayWindow,
      fetchAsinRows,
      fetchDataKioskSummaryRows,
      dao,
      logger: SILENT_LOGGER,
    });

    expect(result.rowsWritten).toBe(3);
    const commit = dao.successCalls[0];
    if (commit === undefined) throw new Error("expected one success call");
    expect(commit.asinRows).toEqual([
      {
        date: "2026-01-02",
        childAsin: "B0CGB215HR",
        revenue: "112.34",
        unitsSold: 4,
        currencyCode: "USD",
      },
      {
        date: "2026-01-02",
        childAsin: "UNMAPPED",
        revenue: "999.00",
        unitsSold: 99,
        currencyCode: "USD",
      },
    ]);
    expect(dao.childAsinCalls).toBe(1);
  });

  it("fetches Data Kiosk child-ASIN revenue rows for multi-day windows", async () => {
    const logger = createRecordingLogger();
    const dao = createRecordingDao({
      onListMappedChildAsins: async () => [
        "B0CGB215HR",
        "B0DJVYFDR2",
        "B0MISSING",
      ],
      onSuccess: async (input) => ({
        rowsWritten: input.rows.length + input.asinRows.length,
      }),
    });
    const fetchDataKioskSummaryRows: FetchUsDailySummaryRowsFromDataKiosk =
      async () => [
        {
          date: "2026-01-01",
          totalAmazonRevenue: "1000.00",
          currencyCode: "USD",
        },
        {
          date: "2026-01-02",
          totalAmazonRevenue: "2000.00",
          currencyCode: "USD",
        },
      ];
    const fetchAsinRows: FetchUsDailyAsinRevenueRows = vi.fn(
      async (window, childAsins): Promise<DailyAmazonAsinRevenueRow[]> => {
        expect(window).toEqual(WINDOW);
        expect(childAsins).toEqual(["B0CGB215HR", "B0DJVYFDR2", "B0MISSING"]);
        return [
          {
            date: "2026-01-01",
            childAsin: "B0CGB215HR",
            revenue: "10.00",
            unitsSold: 1,
            currencyCode: "USD",
          },
          {
            date: "2026-01-02",
            childAsin: "B0DJVYFDR2",
            revenue: "20.00",
            unitsSold: 2,
            currencyCode: "USD",
          },
        ];
      },
    );

    const result = await runAmazonIngest({
      window: WINDOW,
      fetchAsinRows,
      fetchDataKioskSummaryRows,
      dao,
      logger,
    });

    expect(result.rowsWritten).toBe(4);
    expect(dao.childAsinCalls).toBe(1);
    expect(fetchAsinRows).toHaveBeenCalledTimes(1);
    const commit = dao.successCalls[0];
    if (commit === undefined) throw new Error("expected one success call");
    expect(commit.asinRows).toEqual([
      {
        date: "2026-01-01",
        childAsin: "B0CGB215HR",
        revenue: "10.00",
        unitsSold: 1,
        currencyCode: "USD",
      },
      {
        date: "2026-01-02",
        childAsin: "B0DJVYFDR2",
        revenue: "20.00",
        unitsSold: 2,
        currencyCode: "USD",
      },
    ]);
    expect(logger.logs).toContain(
      "[amazon-ingest] Data Kiosk fetched 2/3 dates (2026-01-01..2026-01-02) and 2/3 mapped child ASINs (B0CGB215HR..B0DJVYFDR2)",
    );
    expect(logger.warnings).toContain(
      "[amazon-ingest] WARN Data Kiosk product revenue missing 1/3 dates: 2026-01-03",
    );
    expect(logger.warnings).toContain(
      "[amazon-ingest] WARN Data Kiosk product revenue missing 1/3 mapped child ASINs: B0MISSING",
    );
  });

  it("reuses a completed Data Kiosk query to fetch child-ASIN rows", async () => {
    vi.mocked(awaitDataKioskQuery).mockResolvedValue({
      queryId: "amzn1.datakiosk.query.resume",
      processingStatus: "DONE",
      dataDocumentId: "document-123",
    });
    vi.mocked(fetchDataKioskDocumentJson).mockResolvedValue({
      data: {
        analytics_salesAndTraffic_2024_04_24: {
          salesAndTrafficTrends: [
            {
              startDate: "2026-01-01",
              endDate: "2026-01-01",
              marketplaceId: "ATVPDKIKX0DER",
              childAsin: "B0FIRST",
              sales: {
                orderedProductSales: { amount: 10, currencyCode: "USD" },
                orderedProductSalesB2B: { amount: 2.5, currencyCode: "USD" },
                unitsOrdered: 3,
                unitsOrderedB2B: 1,
              },
            },
          ],
        },
      },
    });
    const env = fakeEnvForFetcher();

    const fetchRows = createFetchAsinRowsFromDataKioskQuery(
      env,
      SILENT_LOGGER,
      "amzn1.datakiosk.query.resume",
    );

    const rows = await fetchRows(WINDOW, ["B0FIRST"]);

    expect(awaitDataKioskQuery).toHaveBeenCalledTimes(1);
    expect(awaitDataKioskQuery).toHaveBeenCalledWith(
      env,
      "amzn1.datakiosk.query.resume",
      expect.objectContaining({
        onRetry: expect.any(Function),
        onPoll: expect.any(Function),
      }),
    );
    expect(fetchDataKioskDocumentJson).toHaveBeenCalledTimes(1);
    expect(fetchDataKioskDocumentJson).toHaveBeenCalledWith(
      env,
      "document-123",
      expect.objectContaining({
        onRetry: expect.any(Function),
      }),
    );
    expect(rows).toEqual<DailyAmazonAsinRevenueRow[]>([
      {
        date: "2026-01-01",
        childAsin: "B0FIRST",
        revenue: "12.50",
        unitsSold: 4,
        currencyCode: "USD",
      },
    ]);
  });

  it("rejects reused Data Kiosk queries that have no data document", async () => {
    vi.mocked(awaitDataKioskQuery).mockResolvedValue({
      queryId: "amzn1.datakiosk.query.empty",
      processingStatus: "DONE",
    });

    const fetchRows = createFetchAsinRowsFromDataKioskQuery(
      fakeEnvForFetcher(),
      SILENT_LOGGER,
      "amzn1.datakiosk.query.empty",
    );

    await expect(fetchRows(WINDOW, ["B0FIRST"])).rejects.toThrow(
      "had no dataDocumentId",
    );
    expect(fetchDataKioskDocumentJson).not.toHaveBeenCalled();
  });

  it("finalizes the run as failed when the Data Kiosk summary fetch rejects", async () => {
    const dao = createRecordingDao({
      onListMappedChildAsins: async () => ["B012345678"],
    });
    const fetchDataKioskSummaryRows: FetchUsDailySummaryRowsFromDataKiosk =
      async () => {
        throw new Error("Data Kiosk error: HTTP 503 Service Unavailable");
      };

    await expect(
      runAmazonIngest({
        window: WINDOW,
        fetchAsinRows: EMPTY_FETCH_ASIN_ROWS,
        fetchDataKioskSummaryRows,
        dao,
        logger: SILENT_LOGGER,
      }),
    ).rejects.toBeInstanceOf(AmazonIngestError);

    expect(dao.startCalls).toHaveLength(1);
    expect(dao.successCalls).toEqual([]);
    expect(dao.failureCalls).toHaveLength(1);
    const failure = dao.failureCalls[0];
    if (failure === undefined) throw new Error("expected one failure call");
    expect(failure.runId).toBe(FIXED_RUN_ID);
    expect(failure.errorMessage).toBe(
      "Data Kiosk error: HTTP 503 Service Unavailable",
    );
  });

  it("finalizes the run as failed when no mapped child ASINs are available", async () => {
    const dao = createRecordingDao();
    const fetchDataKioskSummaryRows: FetchUsDailySummaryRowsFromDataKiosk =
      vi.fn();

    await expect(
      runAmazonIngest({
        window: WINDOW,
        fetchAsinRows: EMPTY_FETCH_ASIN_ROWS,
        fetchDataKioskSummaryRows,
        dao,
        logger: SILENT_LOGGER,
      }),
    ).rejects.toBeInstanceOf(AmazonIngestError);

    expect(dao.successCalls).toEqual([]);
    expect(dao.failureCalls).toHaveLength(1);
    const failure = dao.failureCalls[0];
    if (failure === undefined) throw new Error("expected one failure call");
    expect(failure.errorMessage).toContain("mapped Amazon child ASIN");
    expect(fetchDataKioskSummaryRows).not.toHaveBeenCalled();
  });

  it("truncates a very long error message before recording it", async () => {
    const dao = createRecordingDao({
      onListMappedChildAsins: async () => ["B012345678"],
    });
    const oversized = "x".repeat(5_000);
    const fetchDataKioskSummaryRows: FetchUsDailySummaryRowsFromDataKiosk =
      async () => {
        throw new Error(oversized);
      };

    await expect(
      runAmazonIngest({
        window: WINDOW,
        fetchAsinRows: EMPTY_FETCH_ASIN_ROWS,
        fetchDataKioskSummaryRows,
        dao,
        logger: SILENT_LOGGER,
      }),
    ).rejects.toBeInstanceOf(AmazonIngestError);

    const failure = dao.failureCalls[0];
    if (failure === undefined) throw new Error("expected one failure call");
    expect(failure.errorMessage.length).toBeLessThanOrEqual(1024);
    expect(failure.errorMessage.startsWith("xxxx")).toBe(true);
  });
});

describe("toDailySummaryRowsFromAsinRows", () => {
  it("aggregates child-ASIN revenue into sorted daily summary rows", () => {
    const rows = toDailySummaryRowsFromAsinRows([
      {
        date: "2026-01-02",
        childAsin: "B0SECOND",
        revenue: "3.50",
        unitsSold: 1,
        currencyCode: "USD",
      },
      {
        date: "2026-01-01",
        childAsin: "B0FIRST",
        revenue: "10.00",
        unitsSold: 2,
        currencyCode: "USD",
      },
      {
        date: "2026-01-02",
        childAsin: "B0FIRST",
        revenue: "20.25",
        unitsSold: 3,
        currencyCode: "USD",
      },
    ]);

    expect(rows).toEqual<DailyAmazonRevenueRow[]>([
      {
        date: "2026-01-01",
        totalAmazonRevenue: "10.00",
        currencyCode: "USD",
      },
      {
        date: "2026-01-02",
        totalAmazonRevenue: "23.75",
        currencyCode: "USD",
      },
    ]);
  });
});

describe("runAmazonDailySummaryComparison", () => {
  it("compares Reports API and Data Kiosk rows without writing ingest runs", async () => {
    const logger = createRecordingLogger();
    const fetchReport: FetchUsSalesAndTrafficReport = vi.fn(async () => ({
      payload: {
        salesAndTrafficByDate: [
          {
            date: "2026-01-01",
            salesByDate: {
              orderedProductSales: { amount: 100, currencyCode: "USD" },
              orderedProductSalesB2B: { amount: 1, currencyCode: "USD" },
            },
          },
          {
            date: "2026-01-02",
            salesByDate: {
              orderedProductSales: { amount: 200, currencyCode: "USD" },
            },
          },
        ],
      },
      processingEndTime: "2026-01-03T00:00:00Z",
    }));
    const fetchDataKioskRows: FetchUsDailySummaryRowsFromDataKiosk = vi.fn(
      async (window, childAsins): Promise<DailyAmazonRevenueRow[]> => {
        expect(window).toEqual(WINDOW);
        expect(childAsins).toEqual(["B012345678", "B087654321"]);
        return [
          {
            date: "2026-01-01",
            totalAmazonRevenue: "101.00",
            currencyCode: "USD",
          },
          {
            date: "2026-01-02",
            totalAmazonRevenue: "199.99",
            currencyCode: "USD",
          },
          {
            date: "2026-01-03",
            totalAmazonRevenue: "10.00",
            currencyCode: "USD",
          },
        ];
      },
    );

    const result = await runAmazonDailySummaryComparison({
      window: WINDOW,
      fetchReport,
      fetchDataKioskRows,
      childAsins: ["B012345678", "B087654321"],
      logger,
    });

    expect(result).toEqual({
      status: "succeeded",
      window: WINDOW,
      rowsCompared: 3,
      mismatchCount: 2,
      dataKioskChildAsinCount: 2,
      rows: [
        {
          date: "2026-01-01",
          reportsApiRevenue: "101.00",
          dataKioskRevenue: "101.00",
          difference: "0.00",
          matches: true,
        },
        {
          date: "2026-01-02",
          reportsApiRevenue: "200.00",
          dataKioskRevenue: "199.99",
          difference: "-0.01",
          matches: false,
        },
        {
          date: "2026-01-03",
          reportsApiRevenue: null,
          dataKioskRevenue: "10.00",
          difference: null,
          matches: false,
        },
      ],
    });
    expect(fetchReport).toHaveBeenCalledWith(WINDOW);
    expect(fetchDataKioskRows).toHaveBeenCalledWith(WINDOW, [
      "B012345678",
      "B087654321",
    ]);
    expect(logger.warnings).toHaveLength(2);
  });

  it("throws clearly when no mapped child ASINs are available", async () => {
    const fetchReport: FetchUsSalesAndTrafficReport = async () => ({
      payload: { salesAndTrafficByDate: [] },
      processingEndTime: undefined,
    });
    const fetchDataKioskRows: FetchUsDailySummaryRowsFromDataKiosk = vi.fn();

    await expect(
      runAmazonDailySummaryComparison({
        window: WINDOW,
        fetchReport,
        fetchDataKioskRows,
        childAsins: [],
        logger: SILENT_LOGGER,
      }),
    ).rejects.toThrow(/requires at least one mapped Amazon child ASIN/);
    expect(fetchDataKioskRows).not.toHaveBeenCalled();
  });
});

describe("buildDailySummaryUpsert", () => {
  // SQL-only Drizzle client. `neon()` does not dial the database
  // until a query actually executes; `.toSQL()` only walks the
  // builder graph.
  const sqlOnlyDb = drizzle(neon("postgres://user:pass@localhost/db"), {
    schema,
  });

  const ROW: DailyAmazonRevenueRow = {
    date: "2026-01-15",
    totalAmazonRevenue: "12345.67",
    currencyCode: "USD",
  };

  it("emits an INSERT ... ON CONFLICT (date) DO UPDATE on daily_summary", () => {
    const { sql: sqlString } = buildDailySummaryUpsert(sqlOnlyDb, ROW).toSQL();
    expect(sqlString).toMatch(/insert into "daily_summary"/i);
    expect(sqlString).toMatch(/on conflict.*"date".*do update/is);
  });

  it("only sets total_amazon_revenue and day_of_week on conflict", () => {
    const { sql: sqlString } = buildDailySummaryUpsert(sqlOnlyDb, ROW).toSQL();
    const onConflictMatch = sqlString
      .toLowerCase()
      .match(/on conflict.*do update set (.+)$/s);
    expect(onConflictMatch).not.toBeNull();
    const setClause = onConflictMatch?.[1] ?? "";
    expect(setClause).toContain("total_amazon_revenue");
    expect(setClause).toContain("day_of_week");
    // The set-clause must NEVER reference any other writable column.
    for (const forbidden of [
      "notes",
      "total_ad_spend",
      "contribution_margin",
      "mer",
      "asin_diff_vs_overall",
    ]) {
      expect(setClause).not.toContain(forbidden);
    }
  });

  it("does not update protected daily_summary fields on conflict", () => {
    const { sql: sqlString } = buildDailySummaryUpsert(sqlOnlyDb, ROW).toSQL();
    const setClause =
      sqlString.toLowerCase().match(/do update set (.+)$/s)?.[1] ?? "";

    for (const forbidden of [
      "notes",
      "total_ad_spend",
      "contribution_margin",
      "mer",
      "asin_diff_vs_overall",
    ]) {
      expect(setClause).not.toContain(forbidden);
    }
  });

  it("uses excluded.total_amazon_revenue (overwrite) and COALESCE for day_of_week (preserve existing)", () => {
    const { sql: sqlString } = buildDailySummaryUpsert(sqlOnlyDb, ROW).toSQL();
    expect(sqlString.toLowerCase()).toContain("excluded.total_amazon_revenue");
    expect(sqlString.toLowerCase()).toMatch(
      /coalesce\(\s*"daily_summary"\."day_of_week",\s*excluded\.day_of_week\s*\)/,
    );
  });
});

describe("chunkAmazonIngestUpserts", () => {
  const sqlOnlyDb = drizzle(neon("postgres://user:pass@localhost/db"), {
    schema,
  });

  it("splits Amazon success upserts into 500-statement chunks", () => {
    const upserts = Array.from({ length: 1_001 }, (_, index) =>
      buildDailySummaryUpsert(sqlOnlyDb, {
        date: `2026-01-${String((index % 28) + 1).padStart(2, "0")}`,
        totalAmazonRevenue: "123.45",
        currencyCode: "USD",
      }),
    );

    expect(
      chunkAmazonIngestUpserts(upserts).map((chunk) => chunk.length),
    ).toEqual([500, 500, 1]);
  });
});

describe("buildDailyProductRevenueUpsert", () => {
  const sqlOnlyDb = drizzle(neon("postgres://user:pass@localhost/db"), {
    schema,
  });

  it("upserts revenue without touching notes", () => {
    const { sql: sqlString } = buildDailyProductRevenueUpsert(sqlOnlyDb, {
      date: "2026-01-15",
      productSlug: "neck_cream",
      revenue: "123.45",
    }).toSQL();

    expect(sqlString).toMatch(/insert into "daily_product_revenue"/i);
    expect(sqlString).toMatch(
      /on conflict.*"date".*"product_slug".*do update/is,
    );
    const setClause =
      sqlString.toLowerCase().match(/do update set (.+)$/s)?.[1] ?? "";
    expect(setClause).toContain("revenue");
    expect(setClause).not.toContain("notes");
  });
});

describe("buildDailyUnitSalesUpsert", () => {
  const sqlOnlyDb = drizzle(neon("postgres://user:pass@localhost/db"), {
    schema,
  });

  it("upserts Amazon units, source, and updated_at on conflict", () => {
    const { sql: sqlString } = buildDailyUnitSalesUpsert(sqlOnlyDb, {
      date: "2026-01-15",
      productSlug: "neck_cream",
      salesChannelSlug: "amazon",
      unitsSold: 12,
      source: "amazon_spapi",
    }).toSQL();

    expect(sqlString).toMatch(/insert into "daily_unit_sales"/i);
    expect(sqlString).toMatch(
      /on conflict.*"date".*"product_slug".*"sales_channel_slug".*do update/is,
    );
    const setClause =
      sqlString.toLowerCase().match(/do update set (.+)$/s)?.[1] ?? "";
    expect(setClause).toContain("units_sold");
    expect(setClause).toContain("source");
    expect(setClause).toContain("updated_at");
  });
});

describe("buildAmazonSalesChannelSeedUpsert", () => {
  const sqlOnlyDb = drizzle(neon("postgres://user:pass@localhost/db"), {
    schema,
  });

  it("idempotently ensures the Amazon sales channel before unit writes", () => {
    const { sql: sqlString, params } =
      buildAmazonSalesChannelSeedUpsert(sqlOnlyDb).toSQL();

    expect(sqlString).toMatch(/insert into "sales_channels"/i);
    expect(sqlString).toMatch(/on conflict do nothing/i);
    expect(params).toEqual(["amazon", "Amazon"]);
  });
});

describe("buildAmazonIngestSuccessWritePlan", () => {
  const sqlOnlyDb = drizzle(neon("postgres://user:pass@localhost/db"), {
    schema,
  });

  it("orders the sales-channel safeguard before unit writes without counting it", () => {
    const { upserts, rowsWritten } = buildAmazonIngestSuccessWritePlan(
      sqlOnlyDb,
      {
        rows: [
          {
            date: "2026-01-15",
            totalAmazonRevenue: "123.45",
            currencyCode: "USD",
          },
        ],
        productRows: [
          {
            date: "2026-01-15",
            productSlug: "neck_cream",
            revenue: "123.45",
          },
        ],
        unitRows: [
          {
            date: "2026-01-15",
            productSlug: "neck_cream",
            salesChannelSlug: "amazon",
            unitsSold: 12,
            source: "amazon_spapi",
          },
        ],
      },
    );
    const sqlStatements = upserts.map((upsert) => upsert.toSQL().sql);

    expect(rowsWritten).toBe(3);
    expect(sqlStatements).toHaveLength(4);
    expect(sqlStatements[0]).toMatch(/insert into "sales_channels"/i);
    expect(sqlStatements[1]).toMatch(/insert into "daily_summary"/i);
    expect(sqlStatements[2]).toMatch(/insert into "daily_product_revenue"/i);
    expect(sqlStatements[3]).toMatch(/insert into "daily_unit_sales"/i);
  });
});

describe("aggregateMappedAsinRows", () => {
  it("ignores unmapped ASINs and sums multiple ASINs for one product", () => {
    const rows = aggregateMappedAsinRows(
      [
        {
          date: "2026-01-15",
          childAsin: "ASIN-1",
          revenue: "100.00",
          unitsSold: 4,
          currencyCode: "USD",
        },
        {
          date: "2026-01-15",
          childAsin: "ASIN-2",
          revenue: "25.55",
          unitsSold: 1,
          currencyCode: "USD",
        },
        {
          date: "2026-01-15",
          childAsin: "UNMAPPED",
          revenue: "999.00",
          unitsSold: 99,
          currencyCode: "USD",
        },
      ],
      [
        { externalId: "ASIN-1", productSlug: "neck_cream" },
        { externalId: "ASIN-2", productSlug: "neck_cream" },
      ],
    );

    expect(rows).toEqual([
      {
        date: "2026-01-15",
        productSlug: "neck_cream",
        revenue: "125.55",
      },
    ]);
  });
});

describe("aggregateMappedUnitSalesRows", () => {
  it("ignores unmapped ASINs and sums multiple ASINs for one product", () => {
    const rows = aggregateMappedUnitSalesRows(
      [
        {
          date: "2026-01-15",
          childAsin: "ASIN-1",
          revenue: "100.00",
          unitsSold: 4,
          currencyCode: "USD",
        },
        {
          date: "2026-01-15",
          childAsin: "ASIN-2",
          revenue: "25.55",
          unitsSold: 1,
          currencyCode: "USD",
        },
        {
          date: "2026-01-15",
          childAsin: "UNMAPPED",
          revenue: "999.00",
          unitsSold: 99,
          currencyCode: "USD",
        },
      ],
      [
        { externalId: "ASIN-1", productSlug: "neck_cream" },
        { externalId: "ASIN-2", productSlug: "neck_cream" },
      ],
      { salesChannelSlug: "amazon", source: "amazon_spapi" },
    );

    expect(rows).toEqual([
      {
        date: "2026-01-15",
        productSlug: "neck_cream",
        salesChannelSlug: "amazon",
        unitsSold: 5,
        source: "amazon_spapi",
      },
    ]);
  });
});

describe("dayOfWeekForDate", () => {
  it.each([
    ["2026-01-01", 4], // Thursday
    ["2026-01-02", 5], // Friday
    ["2026-01-03", 6], // Saturday
    ["2026-01-04", 0], // Sunday
    ["2026-01-05", 1], // Monday
  ])("%s → %i (0=Sun..6=Sat)", (date, expected) => {
    expect(dayOfWeekForDate(date)).toBe(expected);
  });

  it("rejects malformed input", () => {
    expect(() => dayOfWeekForDate("2026-01")).toThrow();
    expect(() => dayOfWeekForDate("not-a-date")).toThrow();
  });
});

describe("enumerateInclusiveDates", () => {
  it("returns every date in the window, including both endpoints", () => {
    expect(
      enumerateInclusiveDates({ since: "2026-01-30", until: "2026-02-02" }),
    ).toEqual(["2026-01-30", "2026-01-31", "2026-02-01", "2026-02-02"]);
  });

  it("returns one date for a single-day window", () => {
    expect(
      enumerateInclusiveDates({ since: "2026-01-15", until: "2026-01-15" }),
    ).toEqual(["2026-01-15"]);
  });

  it("rejects malformed or reversed windows", () => {
    expect(() =>
      enumerateInclusiveDates({ since: "2026-02-30", until: "2026-03-01" }),
    ).toThrow(/invalid since date/);
    expect(() =>
      enumerateInclusiveDates({ since: "2026-02-02", until: "2026-02-01" }),
    ).toThrow(/since must be on or before until/);
  });
});

describe("computeDefaultWindow", () => {
  it("returns trailing 7 days ending yesterday in America/Los_Angeles", () => {
    // 2026-05-02 00:30 UTC == 2026-05-01 17:30 Pacific.
    // "Today" in Pacific is 2026-05-01; "yesterday" is 2026-04-30.
    // 7-day inclusive window therefore runs 2026-04-24 .. 2026-04-30.
    const now = new Date(Date.UTC(2026, 4, 2, 0, 30, 0));
    const window = computeDefaultWindow(now);
    expect(window.until).toBe("2026-04-30");
    expect(window.since).toBe("2026-04-24");
  });

  it("respects the Pacific day boundary even when UTC has already rolled", () => {
    // 2026-05-02 06:00 UTC == 2026-05-01 23:00 Pacific (still May 1).
    const now = new Date(Date.UTC(2026, 4, 2, 6, 0, 0));
    const window = computeDefaultWindow(now);
    expect(window.until).toBe("2026-04-30");
  });

  it("crosses to the next Pacific day after 07:00 UTC (post-DST midnight)", () => {
    // 2026-05-02 08:00 UTC == 2026-05-02 01:00 Pacific (DST → -7h),
    // so today=May 2 and yesterday=May 1.
    const now = new Date(Date.UTC(2026, 4, 2, 8, 0, 0));
    const window = computeDefaultWindow(now);
    expect(window.until).toBe("2026-05-01");
    expect(window.since).toBe("2026-04-25");
  });
});

describe("assertProdSafety", () => {
  const PROD_HOSTS: readonly string[] = ["prod-pooler.example.aws.neon.tech"];
  const PROD_URL = `postgres://u:p@${PROD_HOSTS[0]}/db?sslmode=require`;
  const DEV_URL =
    "postgres://u:p@br-foo-pooler.us-west-2.aws.neon.tech/db?sslmode=require";

  function silentLog(): (message: string) => void {
    return () => {};
  }

  function failingPrompt(): () => Promise<string> {
    return async () => {
      throw new Error("prompt should not be called in this scenario");
    };
  }

  it("resolves when prod host + target=prod + TTY + correct typed confirm", async () => {
    const prompts: string[] = [];
    await expect(
      assertProdSafety({
        databaseUrl: PROD_URL,
        target: "prod",
        unattended: false,
        window: WINDOW,
        isTty: true,
        prompt: async (question) => {
          prompts.push(question);
          return "WRITE PROD";
        },
        log: silentLog(),
        prodHosts: PROD_HOSTS,
      }),
    ).resolves.toBeUndefined();
    expect(prompts).toHaveLength(1);
  });

  it("trims whitespace around the typed confirmation", async () => {
    await expect(
      assertProdSafety({
        databaseUrl: PROD_URL,
        target: "prod",
        unattended: false,
        window: WINDOW,
        isTty: true,
        prompt: async () => "  WRITE PROD\n",
        log: silentLog(),
        prodHosts: PROD_HOSTS,
      }),
    ).resolves.toBeUndefined();
  });

  it("throws when prod host + target=prod + TTY + wrong typed confirm", async () => {
    await expect(
      assertProdSafety({
        databaseUrl: PROD_URL,
        target: "prod",
        unattended: false,
        window: WINDOW,
        isTty: true,
        prompt: async () => "yes",
        log: silentLog(),
        prodHosts: PROD_HOSTS,
      }),
    ).rejects.toThrow(/expected typed confirmation/);
  });

  it("resolves when prod host + target=prod + non-TTY + unattended=true (cron path)", async () => {
    await expect(
      assertProdSafety({
        databaseUrl: PROD_URL,
        target: "prod",
        unattended: true,
        window: WINDOW,
        isTty: false,
        prompt: failingPrompt(),
        log: silentLog(),
        prodHosts: PROD_HOSTS,
      }),
    ).resolves.toBeUndefined();
  });

  it("throws when prod host + target=prod + non-TTY + unattended=false", async () => {
    await expect(
      assertProdSafety({
        databaseUrl: PROD_URL,
        target: "prod",
        unattended: false,
        window: WINDOW,
        isTty: false,
        prompt: failingPrompt(),
        log: silentLog(),
        prodHosts: PROD_HOSTS,
      }),
    ).rejects.toThrow(/INGEST_PROD_UNATTENDED=1/);
  });

  it("throws when prod host + target=prod + TTY + unattended=true (cron flag in local shell)", async () => {
    await expect(
      assertProdSafety({
        databaseUrl: PROD_URL,
        target: "prod",
        unattended: true,
        window: WINDOW,
        isTty: true,
        prompt: failingPrompt(),
        log: silentLog(),
        prodHosts: PROD_HOSTS,
      }),
    ).rejects.toThrow(/unattended flag exists for the Vercel cron only/);
  });

  it("throws with a 'use the prod wrapper' hint when prod host + target=dev", async () => {
    await expect(
      assertProdSafety({
        databaseUrl: PROD_URL,
        target: "dev",
        unattended: false,
        window: WINDOW,
        isTty: true,
        prompt: failingPrompt(),
        log: silentLog(),
        prodHosts: PROD_HOSTS,
      }),
    ).rejects.toThrow(/pnpm amazon:ingest:prod/);
  });

  it("uses the caller-specific prod command in prod-host target mismatch errors", async () => {
    await expect(
      assertProdSafety({
        databaseUrl: PROD_URL,
        target: "dev",
        unattended: false,
        window: WINDOW,
        isTty: true,
        prompt: failingPrompt(),
        log: silentLog(),
        prodHosts: PROD_HOSTS,
        prodCommand: "pnpm intelligems:sync:prod",
      }),
    ).rejects.toThrow(/pnpm intelligems:sync:prod/);
  });

  it("uses the caller-specific log prefix in prod confirmation logs", async () => {
    const logs: string[] = [];
    await expect(
      assertProdSafety({
        databaseUrl: PROD_URL,
        target: "prod",
        unattended: true,
        window: WINDOW,
        isTty: false,
        prompt: failingPrompt(),
        log: (message: string): void => {
          logs.push(message);
        },
        prodHosts: PROD_HOSTS,
        logPrefix: "intelligems-sync",
      }),
    ).resolves.toBeUndefined();

    expect(logs).toEqual([
      `[intelligems-sync] PROD WRITE (unattended) host=${PROD_HOSTS[0]} window=${WINDOW.since}..${WINDOW.until}`,
    ]);
  });

  it("throws when target=prod but DATABASE_URL host is not in the allowlist", async () => {
    await expect(
      assertProdSafety({
        databaseUrl: DEV_URL,
        target: "prod",
        unattended: false,
        window: WINDOW,
        isTty: true,
        prompt: failingPrompt(),
        log: silentLog(),
        prodHosts: PROD_HOSTS,
      }),
    ).rejects.toThrow(/not in the prod allowlist/);
  });

  it("resolves silently when non-prod host + non-prod target", async () => {
    await expect(
      assertProdSafety({
        databaseUrl: DEV_URL,
        target: "dev",
        unattended: false,
        window: WINDOW,
        isTty: true,
        prompt: failingPrompt(),
        log: silentLog(),
        prodHosts: PROD_HOSTS,
      }),
    ).resolves.toBeUndefined();
  });

  it("throws clearly when DATABASE_URL is empty", async () => {
    await expect(
      assertProdSafety({
        databaseUrl: "",
        target: "prod",
        unattended: false,
        window: WINDOW,
        isTty: true,
        prompt: failingPrompt(),
        log: silentLog(),
        prodHosts: PROD_HOSTS,
      }),
    ).rejects.toThrow(/DATABASE_URL is empty/);
  });
});

describe("runAmazonIngestWithDefaults", () => {
  const PROD_HOST = PROD_DB_HOSTS[0];
  if (PROD_HOST === undefined) {
    throw new Error("PROD_DB_HOSTS unexpectedly empty");
  }
  const PROD_URL = `postgres://u:p@${PROD_HOST}/db?sslmode=require`;

  function fakeEnv(): ResolvedSpApiEnv {
    return {
      region: "na",
      baseUrl: "https://example.invalid",
      clientId: "id",
      clientSecret: "secret",
      refreshToken: "refresh",
      marketplaceIds: ["ATVPDKIKX0DER"],
    };
  }

  function failingPrompt(): () => Promise<string> {
    return async () => {
      throw new Error("prompt should not be called in unattended mode");
    };
  }

  it("runs the cron path: assertProdSafety with unattended=true + isTty=false, then ingest", async () => {
    const dao = createRecordingDao({
      onListMappedChildAsins: async () => ["B012345678"],
    });
    const fetchDataKioskRows: FetchUsDailySummaryRowsFromDataKiosk = vi.fn(
      async (): Promise<DailyAmazonRevenueRow[]> => [
        {
          date: "2026-04-30",
          totalAmazonRevenue: "250.00",
          currencyCode: "USD",
        },
      ],
    );

    const result = await runAmazonIngestWithDefaults({
      databaseUrl: PROD_URL,
      target: "prod",
      unattended: true,
      isTty: false,
      prompt: failingPrompt(),
      now: new Date(Date.UTC(2026, 4, 1, 13, 0, 0)),
      logger: SILENT_LOGGER,
      resolveEnv: fakeEnv,
      createFetchAsinRows: () => EMPTY_FETCH_ASIN_ROWS,
      createFetchDataKioskSummaryRows: () => fetchDataKioskRows,
      dao,
    });

    expect(result.status).toBe("succeeded");
    expect(result.rowsWritten).toBe(1);
    expect(dao.startCalls).toHaveLength(1);
    expect(dao.successCalls).toHaveLength(1);
    expect(dao.failureCalls).toEqual([]);
    expect(fetchDataKioskRows).toHaveBeenCalledTimes(1);
  });

  it("falls back to computeDefaultWindow(now) when explicitWindow is not provided", async () => {
    const dao = createRecordingDao({
      onListMappedChildAsins: async () => ["B012345678"],
    });
    const seenWindows: IngestWindow[] = [];
    const fetchDataKioskRows: FetchUsDailySummaryRowsFromDataKiosk = async (
      window,
    ) => {
      seenWindows.push(window);
      return [];
    };

    const now = new Date(Date.UTC(2026, 4, 2, 8, 0, 0));
    const expected = computeDefaultWindow(now);

    await runAmazonIngestWithDefaults({
      databaseUrl: "postgres://u:p@dev-host.example.invalid/db",
      target: "dev",
      unattended: false,
      isTty: false,
      prompt: failingPrompt(),
      now,
      logger: SILENT_LOGGER,
      resolveEnv: fakeEnv,
      createFetchAsinRows: () => EMPTY_FETCH_ASIN_ROWS,
      createFetchDataKioskSummaryRows: () => fetchDataKioskRows,
      dao,
    });

    expect(seenWindows).toEqual([expected]);
    expect(dao.startCalls).toEqual([
      {
        source: "amazon_spapi",
        windowStart: expected.since,
        windowEnd: expected.until,
      },
    ]);
  });

  it("uses an explicit window when provided", async () => {
    const dao = createRecordingDao({
      onListMappedChildAsins: async () => ["B012345678"],
    });
    const seenWindows: IngestWindow[] = [];
    const fetchDataKioskRows: FetchUsDailySummaryRowsFromDataKiosk = async (
      window,
    ) => {
      seenWindows.push(window);
      return [];
    };
    const explicit: IngestWindow = {
      since: "2025-12-01",
      until: "2025-12-14",
    };

    await runAmazonIngestWithDefaults({
      databaseUrl: "postgres://u:p@dev-host.example.invalid/db",
      target: "dev",
      unattended: false,
      isTty: false,
      prompt: failingPrompt(),
      explicitWindow: explicit,
      logger: SILENT_LOGGER,
      resolveEnv: fakeEnv,
      createFetchAsinRows: () => EMPTY_FETCH_ASIN_ROWS,
      createFetchDataKioskSummaryRows: () => fetchDataKioskRows,
      dao,
    });

    expect(seenWindows).toEqual([explicit]);
  });

  it("threads caller poll timeout into default Amazon fetch factories", async () => {
    const dao = createRecordingDao({
      onListMappedChildAsins: async () => ["B012345678"],
      onSuccess: async (input) => ({ rowsWritten: input.rows.length }),
    });
    const seenAsinPollTimeouts: Array<number | undefined> = [];
    const seenSummaryPollTimeouts: Array<number | undefined> = [];
    const fetchAsinRows: FetchUsDailyAsinRevenueRows = vi.fn(async () => []);
    const fetchDataKioskRows: FetchUsDailySummaryRowsFromDataKiosk = vi.fn(
      async (): Promise<DailyAmazonRevenueRow[]> => [
        {
          date: "2026-01-01",
          totalAmazonRevenue: "123.45",
          currencyCode: "USD",
        },
      ],
    );

    await runAmazonIngestWithDefaults({
      databaseUrl: "postgres://u:p@dev-host.example.invalid/db",
      target: "dev",
      unattended: false,
      isTty: false,
      prompt: failingPrompt(),
      explicitWindow: { since: "2026-01-01", until: "2026-01-01" },
      pollTimeoutMs: 800_000,
      logger: SILENT_LOGGER,
      resolveEnv: fakeEnv,
      createFetchAsinRows: (_env, _logger, options) => {
        seenAsinPollTimeouts.push(options?.pollTimeoutMs);
        return fetchAsinRows;
      },
      createFetchDataKioskSummaryRows: (_env, _logger, options) => {
        seenSummaryPollTimeouts.push(options?.pollTimeoutMs);
        return fetchDataKioskRows;
      },
      dao,
    });

    expect(seenAsinPollTimeouts).toEqual([800_000]);
    expect(seenSummaryPollTimeouts).toEqual([800_000]);
  });

  it("threads caller poll timeout into comparison-mode fetch factories", async () => {
    const dao = createRecordingDao();
    dao.listMappedChildAsins = vi.fn(async () => ["B012345678"]);
    const seenReportPollTimeouts: Array<number | undefined> = [];
    const seenDataKioskPollTimeouts: Array<number | undefined> = [];
    const fetchReport: FetchUsSalesAndTrafficReport = vi.fn(async () => ({
      payload: {
        salesAndTrafficByDate: [
          {
            date: "2026-01-01",
            salesByDate: {
              orderedProductSales: { amount: 123.45, currencyCode: "USD" },
            },
          },
        ],
      },
      processingEndTime: undefined,
    }));
    const fetchDataKioskRows: FetchUsDailySummaryRowsFromDataKiosk = vi.fn(
      async (): Promise<DailyAmazonRevenueRow[]> => [
        {
          date: "2026-01-01",
          totalAmazonRevenue: "123.45",
          currencyCode: "USD",
        },
      ],
    );

    await runAmazonIngestWithDefaults({
      databaseUrl: "postgres://u:p@dev-host.example.invalid/db",
      target: "dev",
      unattended: false,
      isTty: false,
      prompt: failingPrompt(),
      explicitWindow: { since: "2026-01-01", until: "2026-01-01" },
      pollTimeoutMs: 800_000,
      logger: SILENT_LOGGER,
      resolveEnv: fakeEnv,
      createFetchReport: (_env, _logger, options) => {
        seenReportPollTimeouts.push(options?.pollTimeoutMs);
        return fetchReport;
      },
      createFetchDataKioskSummaryRows: (_env, _logger, options) => {
        seenDataKioskPollTimeouts.push(options?.pollTimeoutMs);
        return fetchDataKioskRows;
      },
      compareDataKioskSummary: true,
      dao,
    });

    expect(seenReportPollTimeouts).toEqual([800_000]);
    expect(seenDataKioskPollTimeouts).toEqual([800_000]);
  });

  it("writes daily summary rows from Data Kiosk by default", async () => {
    const dao = createRecordingDao({
      onListMappedChildAsins: async () => ["B012345678"],
      onSuccess: async (input) => ({
        rowsWritten: input.rows.length + input.asinRows.length,
      }),
    });
    const fetchReport: FetchUsSalesAndTrafficReport = vi.fn(async () => ({
      payload: { salesAndTrafficByDate: [] },
      processingEndTime: "reports-api-should-not-be-used",
    }));
    const fetchDataKioskRows: FetchUsDailySummaryRowsFromDataKiosk = vi.fn(
      async (window, childAsins): Promise<DailyAmazonRevenueRow[]> => {
        expect(window).toEqual(WINDOW);
        expect(childAsins).toEqual(["B012345678"]);
        return [
          {
            date: "2026-01-01",
            totalAmazonRevenue: "123.45",
            currencyCode: "USD",
          },
        ];
      },
    );
    const fetchAsinRows: FetchUsDailyAsinRevenueRows = vi.fn(async () => []);

    const result = await runAmazonIngestWithDefaults({
      databaseUrl: "postgres://u:p@dev-host.example.invalid/db",
      target: "dev",
      unattended: false,
      isTty: false,
      prompt: failingPrompt(),
      explicitWindow: WINDOW,
      logger: SILENT_LOGGER,
      resolveEnv: fakeEnv,
      createFetchAsinRows: () => fetchAsinRows,
      createFetchDataKioskSummaryRows: () => fetchDataKioskRows,
      dao,
    });

    expect(result.rowsWritten).toBe(1);
    expect(fetchReport).not.toHaveBeenCalled();
    expect(fetchDataKioskRows).toHaveBeenCalledTimes(1);
    expect(fetchAsinRows).toHaveBeenCalledTimes(1);
    const commit = dao.successCalls[0];
    if (commit === undefined) throw new Error("expected one success call");
    expect(commit.rows).toEqual<DailyAmazonRevenueRow[]>([
      {
        date: "2026-01-01",
        totalAmazonRevenue: "123.45",
        currencyCode: "USD",
      },
    ]);
    expect(commit.sourceAsOf).toBeUndefined();
  });

  it("derives default daily summary rows from the shared child-ASIN Data Kiosk fetch", async () => {
    const dao = createRecordingDao({
      onListMappedChildAsins: async () => ["B0FIRST", "B0SECOND"],
      onSuccess: async (input) => ({
        rowsWritten: input.rows.length + input.asinRows.length,
      }),
    });
    const fetchAsinRows: FetchUsDailyAsinRevenueRows = vi.fn(
      async (window, childAsins): Promise<DailyAmazonAsinRevenueRow[]> => {
        expect(window).toEqual(WINDOW);
        expect(childAsins).toEqual(["B0FIRST", "B0SECOND"]);
        return [
          {
            date: "2026-01-01",
            childAsin: "B0FIRST",
            revenue: "10.00",
            unitsSold: 2,
            currencyCode: "USD",
          },
          {
            date: "2026-01-01",
            childAsin: "B0SECOND",
            revenue: "2.25",
            unitsSold: 1,
            currencyCode: "USD",
          },
          {
            date: "2026-01-02",
            childAsin: "B0FIRST",
            revenue: "20.00",
            unitsSold: 3,
            currencyCode: "USD",
          },
        ];
      },
    );

    const result = await runAmazonIngestWithDefaults({
      databaseUrl: "postgres://u:p@dev-host.example.invalid/db",
      target: "dev",
      unattended: false,
      isTty: false,
      prompt: failingPrompt(),
      explicitWindow: WINDOW,
      logger: SILENT_LOGGER,
      resolveEnv: fakeEnv,
      createFetchAsinRows: () => fetchAsinRows,
      dao,
    });

    expect(result.rowsWritten).toBe(5);
    expect(fetchAsinRows).toHaveBeenCalledTimes(1);
    expect(dao.childAsinCalls).toBe(1);
    const commit = dao.successCalls[0];
    if (commit === undefined) throw new Error("expected one success call");
    expect(commit.rows).toEqual<DailyAmazonRevenueRow[]>([
      {
        date: "2026-01-01",
        totalAmazonRevenue: "12.25",
        currencyCode: "USD",
      },
      {
        date: "2026-01-02",
        totalAmazonRevenue: "20.00",
        currencyCode: "USD",
      },
    ]);
    expect(commit.asinRows).toEqual<DailyAmazonAsinRevenueRow[]>([
      {
        date: "2026-01-01",
        childAsin: "B0FIRST",
        revenue: "10.00",
        unitsSold: 2,
        currencyCode: "USD",
      },
      {
        date: "2026-01-01",
        childAsin: "B0SECOND",
        revenue: "2.25",
        unitsSold: 1,
        currencyCode: "USD",
      },
      {
        date: "2026-01-02",
        childAsin: "B0FIRST",
        revenue: "20.00",
        unitsSold: 3,
        currencyCode: "USD",
      },
    ]);
  });

  it("uses a provided Data Kiosk query id for the write path", async () => {
    vi.mocked(awaitDataKioskQuery).mockResolvedValue({
      queryId: "amzn1.datakiosk.query.resume",
      processingStatus: "DONE",
      dataDocumentId: "document-123",
    });
    vi.mocked(fetchDataKioskDocumentJson).mockResolvedValue({
      data: {
        analytics_salesAndTraffic_2024_04_24: {
          salesAndTrafficTrends: [
            {
              startDate: "2026-01-01",
              endDate: "2026-01-01",
              marketplaceId: "ATVPDKIKX0DER",
              childAsin: "B0FIRST",
              sales: {
                orderedProductSales: { amount: 10, currencyCode: "USD" },
                unitsOrdered: 2,
              },
            },
            {
              startDate: "2026-01-02",
              endDate: "2026-01-02",
              marketplaceId: "ATVPDKIKX0DER",
              childAsin: "B0SECOND",
              sales: {
                orderedProductSales: { amount: 20, currencyCode: "USD" },
                unitsOrdered: 3,
              },
            },
          ],
        },
      },
    });
    const dao = createRecordingDao({
      onListMappedChildAsins: async () => ["B0FIRST", "B0SECOND"],
      onSuccess: async (input) => ({
        rowsWritten: input.rows.length + input.asinRows.length,
      }),
    });
    const createFetchAsinRows = vi.fn(() => EMPTY_FETCH_ASIN_ROWS);

    const result = await runAmazonIngestWithDefaults({
      databaseUrl: "postgres://u:p@dev-host.example.invalid/db",
      target: "dev",
      unattended: false,
      isTty: false,
      prompt: failingPrompt(),
      explicitWindow: WINDOW,
      logger: SILENT_LOGGER,
      resolveEnv: fakeEnv,
      createFetchAsinRows,
      dataKioskQueryId: "amzn1.datakiosk.query.resume",
      dao,
    });

    expect(result.rowsWritten).toBe(4);
    expect(createFetchAsinRows).not.toHaveBeenCalled();
    expect(awaitDataKioskQuery).toHaveBeenCalledTimes(1);
    const commit = dao.successCalls[0];
    if (commit === undefined) throw new Error("expected one success call");
    expect(commit.rows).toEqual<DailyAmazonRevenueRow[]>([
      {
        date: "2026-01-01",
        totalAmazonRevenue: "10.00",
        currencyCode: "USD",
      },
      {
        date: "2026-01-02",
        totalAmazonRevenue: "20.00",
        currencyCode: "USD",
      },
    ]);
    expect(commit.asinRows).toEqual<DailyAmazonAsinRevenueRow[]>([
      {
        date: "2026-01-01",
        childAsin: "B0FIRST",
        revenue: "10.00",
        unitsSold: 2,
        currencyCode: "USD",
      },
      {
        date: "2026-01-02",
        childAsin: "B0SECOND",
        revenue: "20.00",
        unitsSold: 3,
        currencyCode: "USD",
      },
    ]);
  });

  it("resumes the latest timed-out Data Kiosk query for the write path", async () => {
    vi.mocked(awaitDataKioskQuery).mockResolvedValue({
      queryId: "amzn1.datakiosk.query.timed-out",
      processingStatus: "DONE",
      dataDocumentId: "document-123",
    });
    vi.mocked(fetchDataKioskDocumentJson).mockResolvedValue({
      data: {
        analytics_salesAndTraffic_2024_04_24: {
          salesAndTrafficTrends: [
            {
              startDate: "2026-01-01",
              endDate: "2026-01-01",
              marketplaceId: "ATVPDKIKX0DER",
              childAsin: "B0FIRST",
              sales: {
                orderedProductSales: { amount: 10, currencyCode: "USD" },
                unitsOrdered: 2,
              },
            },
          ],
        },
      },
    });
    const logger = createRecordingLogger();
    const dao = createRecordingDao({
      onListMappedChildAsins: async () => ["B0FIRST"],
      onFindTimedOutDataKioskQuery: async () =>
        "amzn1.datakiosk.query.timed-out",
      onSuccess: async (input) => ({
        rowsWritten: input.rows.length + input.asinRows.length,
      }),
    });
    const createFetchAsinRows = vi.fn(() => EMPTY_FETCH_ASIN_ROWS);

    const result = await runAmazonIngestWithDefaults({
      databaseUrl: "postgres://u:p@dev-host.example.invalid/db",
      target: "dev",
      unattended: false,
      isTty: false,
      prompt: failingPrompt(),
      explicitWindow: WINDOW,
      logger,
      resolveEnv: fakeEnv,
      createFetchAsinRows,
      resumeTimedOutDataKioskQuery: true,
      dao,
    });

    expect(result.rowsWritten).toBe(2);
    expect(createFetchAsinRows).not.toHaveBeenCalled();
    expect(dao.timedOutDataKioskQueryLookups).toEqual([
      {
        source: "amazon_spapi",
        windowStart: WINDOW.since,
        windowEnd: WINDOW.until,
      },
    ]);
    expect(awaitDataKioskQuery).toHaveBeenCalledWith(
      expect.any(Object),
      "amzn1.datakiosk.query.timed-out",
      expect.objectContaining({
        onRetry: expect.any(Function),
        onPoll: expect.any(Function),
      }),
    );
    expect(logger.logs).toContain(
      `[amazon-ingest] resuming timed-out Data Kiosk query amzn1.datakiosk.query.timed-out for window=${WINDOW.since}..${WINDOW.until}`,
    );
    const commit = dao.successCalls[0];
    if (commit === undefined) throw new Error("expected one success call");
    expect(commit.rows).toEqual<DailyAmazonRevenueRow[]>([
      {
        date: "2026-01-01",
        totalAmazonRevenue: "10.00",
        currencyCode: "USD",
      },
    ]);
    expect(commit.asinRows).toEqual<DailyAmazonAsinRevenueRow[]>([
      {
        date: "2026-01-01",
        childAsin: "B0FIRST",
        revenue: "10.00",
        unitsSold: 2,
        currencyCode: "USD",
      },
    ]);
  });

  it("fails the ingest run when Data Kiosk daily summary rows fail", async () => {
    const dao = createRecordingDao({
      onListMappedChildAsins: async () => ["B012345678"],
    });
    const fetchReport: FetchUsSalesAndTrafficReport = vi.fn(async () => ({
      payload: {
        salesAndTrafficByDate: [
          {
            date: "2026-01-01",
            salesByDate: {
              orderedProductSales: { amount: 100, currencyCode: "USD" },
            },
          },
        ],
      },
      processingEndTime: "2026-01-03T00:00:00Z",
    }));
    const fetchDataKioskRows: FetchUsDailySummaryRowsFromDataKiosk = vi.fn(
      async (): Promise<DailyAmazonRevenueRow[]> => {
        throw new Error("Data Kiosk query failed");
      },
    );

    await expect(
      runAmazonIngestWithDefaults({
        databaseUrl: "postgres://u:p@dev-host.example.invalid/db",
        target: "dev",
        unattended: false,
        isTty: false,
        prompt: failingPrompt(),
        explicitWindow: { since: "2026-01-01", until: "2026-01-01" },
        logger: SILENT_LOGGER,
        resolveEnv: fakeEnv,
        createFetchReport: () => fetchReport,
        createFetchAsinRows: () => EMPTY_FETCH_ASIN_ROWS,
        createFetchDataKioskSummaryRows: () => fetchDataKioskRows,
        dao,
      }),
    ).rejects.toBeInstanceOf(AmazonIngestError);

    expect(fetchDataKioskRows).toHaveBeenCalledTimes(1);
    expect(fetchReport).not.toHaveBeenCalled();
    expect(dao.successCalls).toEqual([]);
    expect(dao.failureCalls).toHaveLength(1);
  });

  it("runs Data Kiosk summary comparison mode without creating an ingest run", async () => {
    const dao = createRecordingDao();
    dao.listMappedChildAsins = vi.fn(async () => ["B012345678"]);
    const fetchReport: FetchUsSalesAndTrafficReport = vi.fn(async () => ({
      payload: {
        salesAndTrafficByDate: [
          {
            date: "2026-01-01",
            salesByDate: {
              orderedProductSales: { amount: 100, currencyCode: "USD" },
            },
          },
        ],
      },
      processingEndTime: undefined,
    }));
    const fetchDataKioskRows: FetchUsDailySummaryRowsFromDataKiosk = vi.fn(
      async (_window, childAsins): Promise<DailyAmazonRevenueRow[]> => {
        expect(childAsins).toEqual(["B012345678"]);
        return [
          {
            date: "2026-01-01",
            totalAmazonRevenue: "100.00",
            currencyCode: "USD",
          },
        ];
      },
    );

    const result = await runAmazonIngestWithDefaults({
      databaseUrl: "postgres://u:p@dev-host.example.invalid/db",
      target: "dev",
      unattended: false,
      isTty: false,
      prompt: failingPrompt(),
      explicitWindow: { since: "2026-01-01", until: "2026-01-01" },
      logger: SILENT_LOGGER,
      resolveEnv: fakeEnv,
      createFetchReport: () => fetchReport,
      createFetchDataKioskSummaryRows: () => fetchDataKioskRows,
      compareDataKioskSummary: true,
      dao,
    });

    expect(result.status).toBe("succeeded");
    expect(result.rowsCompared).toBe(1);
    expect(result.mismatchCount).toBe(0);
    expect(result.dataKioskChildAsinCount).toBe(1);
    expect(dao.startCalls).toEqual([]);
    expect(dao.successCalls).toEqual([]);
    expect(dao.listMappedChildAsins).toHaveBeenCalledTimes(1);
    expect(fetchReport).toHaveBeenCalledTimes(1);
    expect(fetchDataKioskRows).toHaveBeenCalledTimes(1);
  });

  it("rejects Data Kiosk query id reuse in comparison mode", async () => {
    const dao = createRecordingDao();

    await expect(
      runAmazonIngestWithDefaults({
        databaseUrl: "postgres://u:p@dev-host.example.invalid/db",
        target: "dev",
        unattended: false,
        isTty: false,
        prompt: failingPrompt(),
        explicitWindow: { since: "2026-01-01", until: "2026-01-01" },
        logger: SILENT_LOGGER,
        resolveEnv: fakeEnv,
        compareDataKioskSummary: true,
        dataKioskQueryId: "amzn1.datakiosk.query.resume",
        dao,
      }),
    ).rejects.toThrow(/cannot be combined/);

    expect(dao.startCalls).toEqual([]);
    expect(dao.successCalls).toEqual([]);
  });

  it("rejects when the prod-safety gate fails (target=prod but host not in allowlist)", async () => {
    const dao = createRecordingDao();
    const fetchReport: FetchUsSalesAndTrafficReport = vi.fn();

    await expect(
      runAmazonIngestWithDefaults({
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

describe("parseCliWindow", () => {
  it("returns null when neither flag is provided", () => {
    expect(parseCliWindow([])).toBeNull();
    expect(parseCliWindow(["--something-else"])).toBeNull();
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
    expect(() => parseCliWindow(["--until", "2026-01-31"])).toThrow(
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

describe("parseDataKioskQueryId", () => {
  it("returns null when the resume flag is absent", () => {
    expect(parseDataKioskQueryId([])).toBeNull();
    expect(
      parseDataKioskQueryId(["--since", "2026-01-01", "--until", "2026-01-31"]),
    ).toBeNull();
  });

  it("parses a valid Data Kiosk query id", () => {
    expect(
      parseDataKioskQueryId([
        "--since",
        "2026-01-01",
        "--until",
        "2026-01-31",
        "--from-data-kiosk-query",
        "amzn1.datakiosk.query.resume",
      ]),
    ).toBe("amzn1.datakiosk.query.resume");
  });

  it("extracts a timed-out Data Kiosk query id from an ingest error message", () => {
    expect(
      extractTimedOutDataKioskQueryId(
        "Data Kiosk query 1611499020622 did not finish within 1500s.",
      ),
    ).toBe("1611499020622");
    expect(
      extractTimedOutDataKioskQueryId(
        "Amazon ingest run run-123 failed: Data Kiosk query amzn1.datakiosk.query.resume did not finish within 1500s.",
      ),
    ).toBe("amzn1.datakiosk.query.resume");
    expect(
      extractTimedOutDataKioskQueryId(
        "Data Kiosk query amzn1.datakiosk.query.resume ended in terminal status FATAL.",
      ),
    ).toBeNull();
  });

  it("rejects missing and empty Data Kiosk query ids", () => {
    expect(() => parseDataKioskQueryId(["--from-data-kiosk-query"])).toThrow(
      /requires a Data Kiosk query id value/,
    );
    expect(() =>
      parseDataKioskQueryId(["--from-data-kiosk-query", "--until"]),
    ).toThrow(/requires a Data Kiosk query id value/);
    expect(() =>
      parseDataKioskQueryId(["--from-data-kiosk-query", "   "]),
    ).toThrow(/requires a non-empty Data Kiosk query id value/);
  });

  it("rejects duplicate Data Kiosk query id flags", () => {
    expect(() =>
      parseDataKioskQueryId([
        "--from-data-kiosk-query",
        "first",
        "--from-data-kiosk-query",
        "second",
      ]),
    ).toThrow(/may only be provided once/);
  });
});
