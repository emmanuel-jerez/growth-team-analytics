import { describe, expect, it, vi } from "vitest";
import {
  fetchAttributionAdvertisers,
  fetchAttributionReport,
  type ResolvedAttributionEnv,
} from "./attribution-client.server";
import type { AttributionReportRow } from "./attribution-client.types";
import {
  ATTRIBUTION_PRODUCTS_METRICS,
  computeDefaultAttributionProductsWindow,
  createDefaultFetchAttributionProductsReport,
  parseAttributionProductsCliWindow,
  runAttributionProductsIngest,
  runAttributionProductsIngestWithDefaults,
  validateAttributionProductsWindow,
} from "./attribution-products-ingest.server";
import {
  AttributionProductsIngestError,
  type AttributionProductsIngestDao,
  type CommitAttributionProductsSuccessInput,
  type FetchAttributionProductsReport,
} from "./attribution-products.types";
import type {
  CommitIngestRunFailureInput,
  IngestWindow,
  StartIngestRunInput,
} from "./ingest-lifecycle.types";

vi.mock("./attribution-client.server", async () => {
  const actual = await vi.importActual<
    typeof import("./attribution-client.server")
  >("./attribution-client.server");
  return {
    ...actual,
    fetchAttributionAccessToken: vi.fn(async () => "fake-token"),
    fetchAttributionAdvertisers: vi.fn(async () => [
      { advertiserId: "advertiser-1" },
    ]),
    fetchAttributionReport: vi.fn(async () => []),
  };
});

const SILENT_LOGGER: Pick<Console, "log" | "warn"> = {
  log: () => {},
  warn: () => {},
};
const RUN_ID = "00000000-0000-0000-0000-000000000077";
const WINDOW: IngestWindow = { since: "2026-07-13", until: "2026-07-28" };

interface RecordingDao extends AttributionProductsIngestDao {
  startCalls: StartIngestRunInput[];
  successCalls: CommitAttributionProductsSuccessInput[];
  failureCalls: CommitIngestRunFailureInput[];
}

function createRecordingDao(
  commitSuccess: (
    input: CommitAttributionProductsSuccessInput,
  ) => Promise<{ rowsWritten: number }> = async (input) => ({
    rowsWritten: input.rows.length,
  }),
): RecordingDao {
  const startCalls: StartIngestRunInput[] = [];
  const successCalls: CommitAttributionProductsSuccessInput[] = [];
  const failureCalls: CommitIngestRunFailureInput[] = [];
  return {
    startCalls,
    successCalls,
    failureCalls,
    async startRun(input) {
      startCalls.push(input);
      return { id: RUN_ID };
    },
    async commitSuccess(input) {
      successCalls.push(input);
      return commitSuccess(input);
    },
    async commitFailure(input) {
      failureCalls.push(input);
    },
  };
}

function makeApiRow(
  overrides: Partial<AttributionReportRow> = {},
): AttributionReportRow {
  return {
    date: "20260722",
    advertiserName: "Brand",
    campaignId: "NECKCREAM_META_USA_20260203",
    adGroupId: "TOF_ENGLISH",
    publisher: "Meta",
    marketplace: "AMAZON.COM",
    productAsin: "B0TEST0001",
    productConversionType: "Promoted",
    productName: "Synthetic Neck Cream",
    brandName: "Brand",
    productCategory: "Skin Care",
    productSubcategory: "Neck Creams",
    productGroup: "Beauty",
    attributedDetailPageViewsClicks14d: "12",
    attributedAddToCartClicks14d: "7",
    attributedPurchases14d: "3",
    unitsSold14d: "4",
    attributedSales14d: "39.99",
    brandHaloDetailPageViewsClicks14d: "0",
    brandHaloAttributedAddToCartClicks14d: "0",
    brandHaloAttributedPurchases14d: "0",
    brandHaloUnitsSold14d: "0",
    brandHaloAttributedSales14d: "0",
    ...overrides,
  };
}

function fakeEnv(): ResolvedAttributionEnv {
  return {
    baseUrl: "https://example.invalid",
    clientId: "client",
    clientSecret: "secret",
    refreshToken: "refresh",
    profileId: "2923890892108124",
  };
}

describe("runAttributionProductsIngest", () => {
  it("records an independent run and commits fully transformed rows", async () => {
    const dao = createRecordingDao();
    const fetchReport: FetchAttributionProductsReport = async () => [
      makeApiRow(),
      makeApiRow(),
    ];

    const result = await runAttributionProductsIngest({
      window: WINDOW,
      fetchReport,
      dao,
      logger: SILENT_LOGGER,
    });

    expect(result).toEqual({
      ingestRunId: RUN_ID,
      status: "succeeded",
      rowsWritten: 1,
      duplicatesCollapsed: 1,
      window: WINDOW,
    });
    expect(dao.startCalls).toEqual([
      {
        source: "amazon_attribution_products",
        windowStart: WINDOW.since,
        windowEnd: WINDOW.until,
      },
    ]);
    expect(dao.successCalls[0]).toMatchObject({
      runId: RUN_ID,
      window: WINDOW,
      sourceAsOf: undefined,
    });
    expect(dao.successCalls[0]?.rows).toHaveLength(1);
    expect(dao.failureCalls).toEqual([]);
  });

  it("treats an empty successful report as a bounded replacement", async () => {
    const dao = createRecordingDao();
    const result = await runAttributionProductsIngest({
      window: WINDOW,
      fetchReport: async () => [],
      dao,
      logger: SILENT_LOGGER,
    });
    expect(result.rowsWritten).toBe(0);
    expect(dao.successCalls[0]?.rows).toEqual([]);
    expect(dao.successCalls[0]?.window).toEqual(WINDOW);
  });

  it("records failure and never commits partially fetched pages", async () => {
    const dao = createRecordingDao();
    const fetchReport: FetchAttributionProductsReport = async () => {
      throw new Error("page 2 failed after page 1");
    };
    await expect(
      runAttributionProductsIngest({
        window: WINDOW,
        fetchReport,
        dao,
        logger: SILENT_LOGGER,
      }),
    ).rejects.toBeInstanceOf(AttributionProductsIngestError);
    expect(dao.successCalls).toEqual([]);
    expect(dao.failureCalls[0]?.errorMessage).toContain("page 2 failed");
  });

  it.each([
    ["before", "20260712"],
    ["after", "20260729"],
  ])(
    "rejects a response row %s the requested window without committing facts",
    async (_position, date) => {
      const dao = createRecordingDao();

      await expect(
        runAttributionProductsIngest({
          window: WINDOW,
          fetchReport: async () => [makeApiRow({ date })],
          dao,
          logger: SILENT_LOGGER,
        }),
      ).rejects.toBeInstanceOf(AttributionProductsIngestError);

      expect(dao.successCalls).toEqual([]);
      expect(dao.failureCalls[0]?.errorMessage).toContain(
        `row date ${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)} outside requested window ${WINDOW.since}..${WINDOW.until}`,
      );
    },
  );

  it("records failure when the atomic database replacement rejects", async () => {
    const dao = createRecordingDao(async () => {
      throw new Error("atomic batch rejected");
    });
    await expect(
      runAttributionProductsIngest({
        window: WINDOW,
        fetchReport: async () => [makeApiRow()],
        dao,
        logger: SILENT_LOGGER,
      }),
    ).rejects.toBeInstanceOf(AttributionProductsIngestError);
    expect(dao.failureCalls[0]?.errorMessage).toContain(
      "atomic batch rejected",
    );
  });
});

describe("PRODUCTS request and window contract", () => {
  it("requests PRODUCTS without groupBy and with all ten verified metrics", async () => {
    vi.mocked(fetchAttributionReport).mockResolvedValueOnce([]);
    vi.mocked(fetchAttributionAdvertisers).mockResolvedValueOnce([
      { advertiserId: "advertiser-1" },
      { advertiserId: "advertiser-2" },
    ]);
    const fetchReport = createDefaultFetchAttributionProductsReport(
      fakeEnv(),
      SILENT_LOGGER,
    );
    await fetchReport(WINDOW);
    expect(fetchAttributionReport).toHaveBeenLastCalledWith(
      fakeEnv(),
      {
        reportType: "PRODUCTS",
        startDate: "20260713",
        endDate: "20260728",
        metrics: ATTRIBUTION_PRODUCTS_METRICS,
        advertiserIds: "advertiser-1,advertiser-2",
      },
      { onRetry: expect.any(Function) },
    );
  });

  it("fails before report generation when the profile has no advertisers", async () => {
    vi.mocked(fetchAttributionAdvertisers).mockResolvedValueOnce([]);
    const fetchReport = createDefaultFetchAttributionProductsReport(
      fakeEnv(),
      SILENT_LOGGER,
    );
    await expect(fetchReport(WINDOW)).rejects.toThrow(/no advertisers/);
  });

  it("defaults to 16 complete America/Los_Angeles days", () => {
    expect(
      computeDefaultAttributionProductsWindow(
        new Date("2026-07-30T16:00:00.000Z"),
      ),
    ).toEqual({ since: "2026-07-14", until: "2026-07-29" });
  });

  it("parses bounded CLI dates and requires both flags", () => {
    expect(
      parseAttributionProductsCliWindow([
        "--since",
        "2026-07-01",
        "--until",
        "2026-07-10",
      ]),
    ).toEqual({ since: "2026-07-01", until: "2026-07-10" });
    expect(() =>
      parseAttributionProductsCliWindow(["--since", "2026-07-01"]),
    ).toThrow(/must be provided together/);
  });

  it("rejects future/incomplete days and dates outside 90-day history", () => {
    const now = new Date("2026-07-30T16:00:00.000Z");
    expect(() =>
      validateAttributionProductsWindow(
        { since: "2026-07-20", until: "2026-07-30" },
        now,
      ),
    ).toThrow(/last complete/);
    expect(() =>
      validateAttributionProductsWindow(
        { since: "2026-04-30", until: "2026-07-20" },
        now,
      ),
    ).toThrow(/90-day history/);
  });

  it("composes the dev-safe default runner with the validated window", async () => {
    const dao = createRecordingDao();
    const fetchReport: FetchAttributionProductsReport = vi.fn(async () => []);
    const result = await runAttributionProductsIngestWithDefaults({
      databaseUrl: "postgres://user:pass@dev.example.invalid/db",
      target: "dev",
      unattended: false,
      isTty: false,
      prompt: async () => {
        throw new Error("prompt should not be called for dev");
      },
      now: new Date("2026-07-30T16:00:00.000Z"),
      explicitWindow: WINDOW,
      logger: SILENT_LOGGER,
      resolveEnv: fakeEnv,
      createFetchReport: () => fetchReport,
      dao,
    });
    expect(result.status).toBe("succeeded");
    expect(fetchReport).toHaveBeenCalledWith(WINDOW);
  });
});
