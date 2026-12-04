import { beforeEach, describe, expect, it, vi } from "vitest";
import { RouterContextProvider } from "react-router";
import { FUNNEL_TABLES } from "~/lib/attribution/attribution-funnel";
import { fetchFunnelAdGroups } from "~/lib/attribution/attribution-funnel-adgroups.server";
import { fetchAttributionSummaryFunnelData } from "~/lib/attribution/attribution-summary-funnels.server";
import { fetchCroSplitTestReports } from "~/lib/attribution/cro-split-test-reporting.server";
import { MONTHS_2026 } from "~/lib/months/months";
import type { CroSplitTestReport } from "~/lib/attribution/cro-split-test-reporting.types";
import type { FunnelAdGroupRow } from "~/lib/attribution/attribution-funnel.types";
import { getLastSuccessfulIngestRun } from "~/lib/ingest/last-ingest-run.server";
import { fetchIntelligemsCroAdGroupAnnotations } from "~/lib/intelligems-url-testing/ad-group-annotations.server";
import { loader } from "./attribution";
import type { AttributionLoaderData } from "./attribution.types";

interface MockQueryBuilder {
  from(): MockQueryBuilder;
  where(): MockQueryBuilder;
  orderBy(): Promise<ReadonlyArray<unknown>>;
  groupBy(): Promise<ReadonlyArray<unknown>>;
}

const mocks = vi.hoisted(
  (): {
    select: ReturnType<typeof vi.fn>;
    selectRows: ReadonlyArray<unknown>[];
  } => ({
    select: vi.fn(),
    selectRows: [],
  }),
);

vi.mock("~/lib/db", () => ({
  db: {
    select: mocks.select,
  },
}));

vi.mock("~/lib/attribution/attribution-summary-funnels.server", () => ({
  fetchAttributionSummaryFunnelData: vi.fn(),
}));

vi.mock("~/lib/attribution/attribution-funnel-adgroups.server", () => ({
  fetchFunnelAdGroups: vi.fn(),
}));

vi.mock("~/lib/attribution/cro-split-test-reporting.server", () => ({
  fetchCroSplitTestReports: vi.fn(),
}));

vi.mock("~/lib/intelligems-url-testing/ad-group-annotations.server", () => ({
  fetchIntelligemsCroAdGroupAnnotations: vi.fn(),
}));

vi.mock("~/lib/ingest/last-ingest-run.server", () => ({
  formatLastUpdatedLabel: () => null,
  getLastSuccessfulIngestRun: vi.fn(),
}));

vi.mock("~/lib/months/months.server", () => ({
  loadAmazonRevenueMonthDescriptors: vi.fn(async () => MONTHS_2026),
}));

const fetchAttributionSummaryFunnelDataMock = vi.mocked(
  fetchAttributionSummaryFunnelData,
);
const fetchFunnelAdGroupsMock = vi.mocked(fetchFunnelAdGroups);
const fetchIntelligemsCroAdGroupAnnotationsMock = vi.mocked(
  fetchIntelligemsCroAdGroupAnnotations,
);
const fetchCroSplitTestReportsMock = vi.mocked(fetchCroSplitTestReports);
const getLastSuccessfulIngestRunMock = vi.mocked(getLastSuccessfulIngestRun);
const META_TEMPERATURE_FUNNEL_TABLES = FUNNEL_TABLES.filter(
  (table) => table.platform === "META",
);

function createDbQuery(rows: ReadonlyArray<unknown>): MockQueryBuilder {
  const builder: MockQueryBuilder = {
    from: () => builder,
    where: () => builder,
    orderBy: async () => rows,
    groupBy: async () => rows,
  };
  return builder;
}

function queueDbRows(rows: ReadonlyArray<unknown>): void {
  mocks.selectRows.push(rows);
}

function makeArgs(url: string): Parameters<typeof loader>[0] {
  const request: Request = new Request(url);
  return {
    request,
    url: new URL(url),
    params: {},
    pattern: "/attribution",
    context: new RouterContextProvider(),
  };
}

function croReport(): CroSplitTestReport {
  return {
    id: "test-1",
    name: "NC-10 LP Test",
    productSlug: "neck_cream",
    channelSlug: "meta",
    controlUrl: "https://amazon.beautyco.example/nc10",
    startsOn: "2026-05-01",
    endsOn: "2026-05-31",
    splitNotes: "50/50",
    notes: null,
    status: "active",
    winnerMemberId: null,
    winnerEffectiveDate: null,
    winnerChosenAt: null,
    winnerChosenByClerkUserId: null,
    winnerChosenByEmail: null,
    members: [],
    dailyRows: [],
    totals: {
      adSpend: 100,
      impressions: 1000,
      adClicks: 50,
      revenueWithBrb: 250,
      roas: 2.5,
    },
    coverage: {
      testWindowDays: 31,
      daysWithMatchedControlSpend: 1,
      daysWithMatchedAttributionRevenue: 1,
      datesMissingSpend: [],
      datesMissingRevenue: [],
    },
  };
}

function adGroupRow(): FunnelAdGroupRow {
  return {
    date: "2026-05-01",
    canonicalAdGroupKey: "NECKCREAM_META_USA_20260203|BOF ENGLISH",
    adGroupName: "BOF ENGLISH",
    rawAdGroupNames: ["BOF English"],
    clickThroughs: 5,
    detailPageViews: 4,
    addToCarts: 2,
    purchases: 1,
    unitsSold: 1,
    revenueWithBrb: 125,
    adSpend: 50,
    impressions: 1000,
    adClicks: 20,
    epv: 25,
    roas: 2.5,
  };
}

async function callLoader(url: string): Promise<AttributionLoaderData> {
  const result = await loader(makeArgs(url));
  if (result instanceof Response) {
    throw new Error(
      `Expected loader data, received ${result.status} response.`,
    );
  }
  return result.data;
}

describe("attribution loader view-aware fetching", () => {
  beforeEach(() => {
    mocks.select.mockReset();
    mocks.selectRows = [];
    mocks.select.mockImplementation(() => {
      const rows: ReadonlyArray<unknown> | undefined = mocks.selectRows.shift();
      if (rows === undefined) {
        throw new Error("No queued DB rows for attribution loader test");
      }
      return createDbQuery(rows);
    });
    fetchAttributionSummaryFunnelDataMock.mockReset();
    fetchFunnelAdGroupsMock.mockReset();
    fetchIntelligemsCroAdGroupAnnotationsMock.mockReset();
    fetchCroSplitTestReportsMock.mockReset();
    getLastSuccessfulIngestRunMock.mockReset();
    fetchAttributionSummaryFunnelDataMock.mockResolvedValue({
      funnelByPlatform: { META: new Map(), TIKTOK: new Map() },
      metaAdPerformance: new Map(),
      attributionRevenueByDate: {},
      attributionRevenueByPlatform: { META: {}, TIKTOK: {} },
      temperatureAdGroups: new Map(),
    });
    fetchFunnelAdGroupsMock.mockResolvedValue(new Map());
    fetchIntelligemsCroAdGroupAnnotationsMock.mockResolvedValue({});
    fetchCroSplitTestReportsMock.mockResolvedValue([]);
    getLastSuccessfulIngestRunMock.mockResolvedValue(null);
  });

  it("loads summary grid inputs and skips ad-group rows in summary view", async () => {
    queueDbRows([
      {
        date: "2026-05-01",
        dayOfWeek: 5,
        totalAdSpend: "100.00",
        totalAmazonRevenue: "250.00",
        asinDiffVsOverall: "10.50",
        mer: "2.50",
        contributionMargin: "75.00",
        notes: "baseline",
      },
    ]);
    queueDbRows([
      {
        date: "2026-05-01",
        productSlug: "neck_cream",
        revenue: "125.00",
      },
    ]);
    // In-scope mapped spend coverage facts (Meta/USA). Spend is recorded for this day,
    // so the reconciliation keeps the reported value regardless of facts.
    queueDbRows([]);
    const report = croReport();
    const temperatureRow = adGroupRow();
    fetchAttributionSummaryFunnelDataMock.mockResolvedValue({
      funnelByPlatform: { META: new Map(), TIKTOK: new Map() },
      metaAdPerformance: new Map(),
      attributionRevenueByDate: { "2026-05-01": 130 },
      attributionRevenueByPlatform: {
        META: { "2026-05-01": 130 },
        TIKTOK: {},
      },
      temperatureAdGroups: new Map([["meta-usa-neck", [temperatureRow]]]),
    });
    fetchCroSplitTestReportsMock.mockResolvedValue([report]);

    const data = await callLoader(
      "https://example.invalid/attribution?month=2026-05",
    );

    expect(data.level).toBe("summary");
    expect(data.reportingScope).toEqual({
      range: "month",
      since: "2026-05-01",
      until: "2026-05-31",
    });
    expect(data.summaryGrid.dayCount).toBe(1);
    expect(data.summaryGrid.pendingDayCount).toBe(0);
    expect(data.summaryGrid.noteDayCount).toBe(1);
    expect(data.summaryGrid.rows).toHaveLength(1);
    expect(data.summaryGrid.rows[0]?.cells["overall-revenue"]).toEqual({
      display: "$250",
      sortValue: 250,
    });
    expect(data.summaryGrid.rows[0]?.cells["asin-neck-cream"]).toEqual({
      display: "$125",
      sortValue: 125,
    });
    expect(data.summaryGrid.totals?.cells["overall-spend"]).toEqual({
      display: "$100",
      sortValue: 100,
    });
    expect(data.monthKpis).toEqual({
      totalAmazonRevenue: 250,
      totalAdSpend: 100,
      mer: 2.5,
      metaRevenueWithBrb: 0,
      tiktokRevenueWithBrb: 0,
      croTests: {
        active: 1,
        completed: 0,
        total: 1,
      },
    });
    expect(data.trendPoints).toEqual([
      {
        date: "2026-05-01",
        isPending: false,
        totalAmazonRevenue: 250,
        totalAdSpend: 100,
        attributionRevenueWithBrb: 130,
        metaAttributionRevenueWithBrb: 130,
        tiktokAttributionRevenueWithBrb: null,
        mer: 2.5,
        attributionRoas: 1.3,
      },
    ]);
    expect(data.temperatureBreakdown).toEqual([
      {
        id: "top",
        label: "Top Funnel",
        clickThroughs: 0,
        detailPageViews: 0,
        addToCarts: 0,
        purchases: 0,
        unitsSold: 0,
        revenueWithBrb: 0,
        adSpend: null,
        impressions: null,
        adClicks: null,
        epv: null,
        roas: null,
      },
      {
        id: "bottom",
        label: "Bottom Funnel",
        clickThroughs: 5,
        detailPageViews: 4,
        addToCarts: 2,
        purchases: 1,
        unitsSold: 1,
        revenueWithBrb: 125,
        adSpend: 50,
        impressions: 1000,
        adClicks: 20,
        epv: 25,
        roas: 2.5,
      },
      {
        id: "influencer",
        label: "Influencer",
        clickThroughs: 0,
        detailPageViews: 0,
        addToCarts: 0,
        purchases: 0,
        unitsSold: 0,
        revenueWithBrb: 0,
        adSpend: null,
        impressions: null,
        adClicks: null,
        epv: null,
        roas: null,
      },
    ]);
    expect("productRevenueByDate" in data).toBe(false);
    expect("funnelByPlatform" in data).toBe(false);
    expect(data.croSplitTestReports).toEqual([report]);
    expect(data.croAdGroupAnnotations).toEqual({});
    expect(mocks.select).toHaveBeenCalledTimes(3);
    expect(fetchAttributionSummaryFunnelDataMock).toHaveBeenCalledWith({
      since: "2026-05-01",
      until: "2026-05-31",
      productSlugsByPlatform: {
        META: [
          "neck_cream",
          "belly_cream",
          "arm_cream",
          "eye_gel",
          "neck_2_pack",
          "sculpting_duo",
          "repeat_customers",
        ],
        TIKTOK: [],
      },
      temperatureTables: META_TEMPERATURE_FUNNEL_TABLES,
    });
    expect(fetchCroSplitTestReportsMock).toHaveBeenCalledWith({
      since: "2026-05-01",
      until: "2026-05-31",
    });
  });

  it("keeps reconciled KPI and grid totals paired to summary-row dates", async () => {
    queueDbRows([
      {
        date: "2026-05-01",
        dayOfWeek: 5,
        totalAdSpend: null,
        totalAmazonRevenue: "300.00",
        asinDiffVsOverall: null,
        mer: null,
        contributionMargin: null,
        notes: null,
      },
      {
        date: "2026-05-02",
        dayOfWeek: 6,
        totalAdSpend: null,
        totalAmazonRevenue: "200.00",
        asinDiffVsOverall: null,
        mer: null,
        contributionMargin: null,
        notes: null,
      },
    ]);
    queueDbRows([]);
    // The May 3 spend fact has no daily-summary row. It belongs in the trend,
    // but not in range totals whose Amazon-revenue numerator stops on May 2.
    queueDbRows([
      {
        date: "2026-05-01",
        channelSlug: "meta",
        countryCode: "USA",
        spend: "100.00",
        spendFactCount: "1",
      },
      {
        date: "2026-05-02",
        channelSlug: "meta",
        countryCode: "USA",
        spend: "150.00",
        spendFactCount: "1",
      },
      {
        date: "2026-05-03",
        channelSlug: "meta",
        countryCode: "USA",
        spend: "50.00",
        spendFactCount: "1",
      },
    ]);

    const data = await callLoader(
      "https://example.invalid/attribution?month=2026-05",
    );
    const monthKpis = data.monthKpis;
    const gridTotals = data.summaryGrid.totals;
    if (monthKpis === null || gridTotals === null) {
      throw new Error("Expected populated summary KPI and grid totals.");
    }

    expect(monthKpis).toMatchObject({
      totalAmazonRevenue: 500,
      totalAdSpend: 250,
      mer: 2,
    });
    expect(gridTotals.cells["overall-spend"]).toMatchObject({
      display: "$250",
    });
    expect(gridTotals.cells["overall-mer"]).toMatchObject({
      display: "2.00",
    });
    expect(data.trendPoints).toContainEqual(
      expect.objectContaining({
        date: "2026-05-03",
        totalAmazonRevenue: null,
        totalAdSpend: 50,
      }),
    );
  });

  it("uses the same resolved-date set for range efficiency revenue and spend", async () => {
    queueDbRows([
      {
        date: "2026-05-01",
        dayOfWeek: 5,
        totalAdSpend: null,
        totalAmazonRevenue: "300.00",
        asinDiffVsOverall: null,
        mer: null,
        contributionMargin: null,
        notes: null,
      },
      {
        date: "2026-05-02",
        dayOfWeek: 6,
        totalAdSpend: null,
        totalAmazonRevenue: "200.00",
        asinDiffVsOverall: null,
        mer: null,
        contributionMargin: null,
        notes: null,
      },
    ]);
    queueDbRows([]);
    // May 2 revenue has landed, but its mapped Meta/USA spend has not. The raw revenue
    // total remains visible, while the scoped efficiency excludes that date.
    queueDbRows([
      {
        date: "2026-05-01",
        channelSlug: "meta",
        countryCode: "USA",
        spend: "100.00",
        spendFactCount: "1",
      },
    ]);

    const data = await callLoader(
      "https://example.invalid/attribution?month=2026-05",
    );
    const monthKpis = data.monthKpis;
    const gridTotals = data.summaryGrid.totals;
    if (monthKpis === null || gridTotals === null) {
      throw new Error("Expected populated summary KPI and grid totals.");
    }

    expect(monthKpis).toMatchObject({
      totalAmazonRevenue: 500,
      totalAdSpend: 100,
      mer: 3,
    });
    expect(gridTotals.cells["overall-revenue"]).toMatchObject({
      display: "$500",
    });
    expect(gridTotals.cells["overall-spend"]).toMatchObject({
      display: "$100",
    });
    expect(gridTotals.cells["overall-mer"]).toMatchObject({
      display: "3.00",
    });
    expect(data.summaryGrid.rows[1]?.cells["overall-spend"]).toMatchObject({
      display: "—",
    });
    expect(data.summaryGrid.rows[1]?.cells["overall-mer"]).toMatchObject({
      display: "—",
    });
  });

  it("loads summary inputs from a valid custom reporting scope", async () => {
    queueDbRows([]);
    queueDbRows([]);
    queueDbRows([]);

    const data = await callLoader(
      "https://example.invalid/attribution?range=custom&month=2026-05&from=2026-04-15&to=2026-05-05",
    );

    expect(data.activeMonthYm).toBe("2026-04");
    expect(data.reportingScope).toEqual({
      range: "custom",
      since: "2026-04-15",
      until: "2026-05-05",
    });
    expect(fetchAttributionSummaryFunnelDataMock).toHaveBeenCalledWith(
      expect.objectContaining({
        since: "2026-04-15",
        until: "2026-05-05",
      }),
    );
    expect(fetchCroSplitTestReportsMock).toHaveBeenCalledWith({
      since: "2026-04-15",
      until: "2026-05-05",
    });
  });

  it("loads custom summary scope without requiring a month param", async () => {
    queueDbRows([]);
    queueDbRows([]);
    queueDbRows([]);

    const data = await callLoader(
      "https://example.invalid/attribution?range=custom&from=2026-04-15&to=2026-05-05",
    );

    expect(data.activeMonthYm).toBe("2026-04");
    expect(data.reportingScope).toEqual({
      range: "custom",
      since: "2026-04-15",
      until: "2026-05-05",
    });
    expect(fetchCroSplitTestReportsMock).toHaveBeenCalledWith({
      since: "2026-04-15",
      until: "2026-05-05",
    });
    expect(fetchAttributionSummaryFunnelDataMock).toHaveBeenCalledWith(
      expect.objectContaining({
        since: "2026-04-15",
        until: "2026-05-05",
      }),
    );
  });

  it("does not materialize audit coverage for a far-future custom range", async () => {
    queueDbRows([]);
    queueDbRows([]);
    queueDbRows([]);

    const data = await callLoader(
      "https://example.invalid/attribution?range=custom&month=2026-05&from=2099-01-01&to=9999-12-31",
    );

    expect(data.reportingScope).toEqual({
      range: "custom",
      since: "2099-01-01",
      until: "9999-12-31",
    });
    expect(data.summaryGrid.rows).toEqual([]);
    expect(data.trendPoints).toEqual([]);
  });

  it("redirects a malformed custom range using the normalized url, not the raw .data request", async () => {
    // Under future.v8_passThroughRequests, request.url keeps the `.data`
    // suffix and React-Router-internal params (`_routes`) on client data
    // requests, while the `url` loader arg is normalized. The repair redirect
    // must build its target from `url`, never `new URL(request.url)`, or it
    // sends clients to a non-existent `/attribution.data?...` route.
    const dataRequestUrl =
      "https://example.invalid/attribution.data?range=custom&month=2026-05&_routes=routes%2Fattribution";
    const normalizedUrl =
      "https://example.invalid/attribution?range=custom&month=2026-05";

    const result = await loader({
      request: new Request(dataRequestUrl),
      url: new URL(normalizedUrl),
      params: {},
      pattern: "/attribution",
      context: new RouterContextProvider(),
    });

    if (!(result instanceof Response)) {
      throw new Error("Expected a redirect Response from the loader.");
    }
    expect(result.status).toBe(302);
    const location = result.headers.get("Location") ?? "";
    expect(location).toBe("/attribution?range=month&month=2026-05");
    expect(location).not.toContain(".data");
    expect(location).not.toContain("_routes");
  });

  it("still redirects a malformed custom range when the last-run read fails", async () => {
    // The last-run read starts before the redirect exit and is never awaited on
    // that path, so its rejection needs somewhere to land. Without the
    // `void lastRunPromise.catch(...)` in the loader this is an unhandled
    // rejection rather than a redirect, and nothing else in the suite notices.
    getLastSuccessfulIngestRunMock.mockRejectedValue(
      new Error("last successful ingest read failed"),
    );
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);

    try {
      const result = await loader({
        request: new Request(
          "https://example.invalid/attribution?range=custom&month=2026-05",
        ),
        url: new URL(
          "https://example.invalid/attribution?range=custom&month=2026-05",
        ),
        params: {},
        pattern: "/attribution",
        context: new RouterContextProvider(),
      });

      if (!(result instanceof Response)) {
        throw new Error("Expected a redirect Response from the loader.");
      }
      expect(result.status).toBe(302);
      expect(result.headers.get("Location")).toBe(
        "/attribution?range=month&month=2026-05",
      );

      // Rejections are reported on a later turn than the one that settles them.
      await new Promise((resolve) => setImmediate(resolve));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it("loads only ad-group detail and shared metadata in ad-group view", async () => {
    const adGroupRow: FunnelAdGroupRow = {
      date: "2026-05-01",
      canonicalAdGroupKey: "tof",
      adGroupName: "TOF",
      rawAdGroupNames: ["TOF"],
      clickThroughs: 10,
      detailPageViews: 8,
      addToCarts: 4,
      purchases: 2,
      unitsSold: 2,
      revenueWithBrb: 50,
      adSpend: 25,
      impressions: 1000,
      adClicks: 20,
      epv: 5,
      roas: 2,
    };
    const rowsByTable: Map<string, ReadonlyArray<FunnelAdGroupRow>> = new Map([
      ["meta-usa-neck", [adGroupRow]],
    ]);
    fetchFunnelAdGroupsMock.mockResolvedValue(rowsByTable);

    const data = await callLoader(
      "https://example.invalid/attribution?month=2026-05&level=adgroups&table=tiktok-usa-eye-gel",
    );

    const activeTable = FUNNEL_TABLES.find(
      (table) => table.id === "meta-usa-neck",
    );

    expect(data.level).toBe("adgroups");
    expect(data.activeAdGroupTableId).toBe("meta-usa-neck");
    expect(data.summaryGrid).toEqual({
      rows: [],
      totals: null,
      dayCount: 0,
      pendingDayCount: 0,
      noteDayCount: 0,
    });
    expect(data.temperatureBreakdown).toEqual([
      {
        id: "top",
        label: "Top Funnel",
        clickThroughs: 0,
        detailPageViews: 0,
        addToCarts: 0,
        purchases: 0,
        unitsSold: 0,
        revenueWithBrb: 0,
        adSpend: null,
        impressions: null,
        adClicks: null,
        epv: null,
        roas: null,
      },
      {
        id: "bottom",
        label: "Bottom Funnel",
        clickThroughs: 0,
        detailPageViews: 0,
        addToCarts: 0,
        purchases: 0,
        unitsSold: 0,
        revenueWithBrb: 0,
        adSpend: null,
        impressions: null,
        adClicks: null,
        epv: null,
        roas: null,
      },
      {
        id: "influencer",
        label: "Influencer",
        clickThroughs: 0,
        detailPageViews: 0,
        addToCarts: 0,
        purchases: 0,
        unitsSold: 0,
        revenueWithBrb: 0,
        adSpend: null,
        impressions: null,
        adClicks: null,
        epv: null,
        roas: null,
      },
    ]);
    expect(data.monthKpis).toBeNull();
    expect(data.croSplitTestReports).toEqual([]);
    expect(data.croAdGroupAnnotations).toEqual({});
    expect(data.funnelAdGroupsByTable["meta-usa-neck"]).toEqual([adGroupRow]);
    expect(mocks.select).not.toHaveBeenCalled();
    expect(fetchAttributionSummaryFunnelDataMock).not.toHaveBeenCalled();
    expect(fetchCroSplitTestReportsMock).not.toHaveBeenCalled();
    expect(fetchIntelligemsCroAdGroupAnnotationsMock).toHaveBeenCalledWith(
      expect.anything(),
      {
        since: "2026-05-01",
        until: "2026-05-31",
      },
    );
    expect(fetchFunnelAdGroupsMock).toHaveBeenCalledWith(
      "2026-05-01",
      "2026-05-31",
      activeTable === undefined ? [] : [activeTable],
    );
  });

  it("loads ad-group detail from a valid custom reporting scope", async () => {
    const activeTable = FUNNEL_TABLES.find(
      (table) => table.id === "meta-usa-neck",
    );
    if (activeTable === undefined) {
      throw new Error("Expected meta neck table fixture.");
    }

    const data = await callLoader(
      "https://example.invalid/attribution?range=custom&month=2026-05&from=2026-04-15&to=2026-05-05&level=adgroups&table=meta-usa-neck",
    );

    expect(data.activeMonthYm).toBe("2026-04");
    expect(fetchFunnelAdGroupsMock).toHaveBeenCalledTimes(1);
    expect(fetchFunnelAdGroupsMock).toHaveBeenCalledWith(
      "2026-04-15",
      "2026-05-05",
      [activeTable],
    );
    expect(fetchIntelligemsCroAdGroupAnnotationsMock).toHaveBeenCalledWith(
      expect.anything(),
      {
        since: "2026-04-15",
        until: "2026-05-05",
      },
    );
  });

  it("keeps ad-group detail available when Intelligems annotations fail", async () => {
    const activeTable = FUNNEL_TABLES.find(
      (table) => table.id === "meta-usa-neck",
    );
    if (activeTable === undefined) {
      throw new Error("Expected meta neck table fixture.");
    }
    const rowsByTable = new Map<string, ReadonlyArray<FunnelAdGroupRow>>();
    const row = adGroupRow();
    rowsByTable.set(activeTable.id, [row]);
    fetchFunnelAdGroupsMock.mockResolvedValue(rowsByTable);
    fetchIntelligemsCroAdGroupAnnotationsMock.mockRejectedValue(
      new Error("Intelligems annotations unavailable"),
    );
    const warnSpy = vi
      .spyOn(console, "warn")
      .mockImplementation((): void => undefined);

    try {
      const data = await callLoader(
        "https://example.invalid/attribution?month=2026-05&level=adgroups&table=meta-usa-neck",
      );

      expect(data.funnelAdGroupsByTable["meta-usa-neck"]).toEqual([row]);
      expect(data.croAdGroupAnnotations).toEqual({});
      expect(warnSpy).toHaveBeenCalledWith(
        "[attribution] Intelligems ad-group annotations unavailable: Intelligems annotations unavailable",
      );
    } finally {
      warnSpy.mockRestore();
    }
  });
});
