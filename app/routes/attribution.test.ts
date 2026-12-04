import { describe, expect, it } from "vitest";
import {
  buildAsinPerformanceCells,
  buildGridRow,
  buildTotals,
  COLUMN_GROUPS,
  decodeSummaryGridLayout,
  encodeSummaryGridLayout,
  sumAsinProductRevenueByMonth,
} from "./attribution.grid";
import {
  buildAttributionMonthKpis,
  buildAttributionTrendPoints,
  resolveAttributionReportingScope,
} from "./attribution.model";
import type { DailySummaryGridRow } from "./attribution.types";
import type { ResolvedDailyMetrics } from "~/lib/attribution/daily-spend-reconciliation.types";
import type { CroSplitTestReport } from "~/lib/attribution/cro-split-test-reporting.types";

function buildSummaryRow(date: string): DailySummaryGridRow {
  return {
    date,
    dayOfWeek: "Monday",
    isWeekend: false,
    isPending: false,
    totalAdSpend: null,
    totalAmazonRevenue: null,
    asinDiffVsOverall: null,
    mer: null,
    contributionMargin: null,
    notes: null,
  };
}

const MONTHS = [
  {
    key: "2026-04",
    label: "April",
    since: "2026-04-01",
    until: "2026-04-30",
  },
  {
    key: "2026-05",
    label: "May",
    since: "2026-05-01",
    until: "2026-05-31",
  },
];

describe("buildAsinPerformanceCells", () => {
  it("renders missing product revenue as dashes and present revenue as currency", () => {
    const cells = buildAsinPerformanceCells({
      neck_cream: 1234.56,
      eye_gel: 78.9,
    });

    // sortValue keeps the unrounded figure so the split-view sort ranks by
    // magnitude rather than by the rounded currency string.
    expect(cells["asin-neck-cream"]).toEqual({
      display: "$1,235",
      sortValue: 1234.56,
    });
    expect(cells["asin-belly-cream"]).toEqual({
      display: "—",
      sortValue: null,
    });
    expect(cells["asin-eye-gel"]).toEqual({ display: "$79", sortValue: 78.9 });
    expect(cells["asin-total"]).toEqual({
      display: "$1,313",
      sortValue: 1313.46,
    });
  });

  it("keeps the full ASIN block empty when no product revenue exists", () => {
    const cells = buildAsinPerformanceCells(undefined);

    expect(cells["asin-neck-cream"]).toEqual({ display: "—", sortValue: null });
    expect(cells["asin-total"]).toEqual({ display: "—", sortValue: null });
  });
});

describe("numeric grid cells carry a sort value", () => {
  it("gives every right-aligned column a sortValue", () => {
    // Without one, the split-view sort silently falls back to comparing the
    // formatted display string and ranks "$1,000" below "$90". This guards a
    // future column that reaches for buildCell instead of buildValueCell.
    const row = buildGridRow(
      buildSummaryRow("2026-05-01"),
      {},
      { META: {}, TIKTOK: {} },
      undefined,
    );

    const missing: ReadonlyArray<string> = COLUMN_GROUPS.flatMap((group) =>
      group.columns
        .filter((column) => column.align === "right")
        .filter((column) => row.cells[column.key]?.sortValue === undefined)
        .map((column) => column.key),
    );

    expect(missing).toEqual([]);
  });
});

describe("summary grid layout URL state", () => {
  it("treats anything other than an explicit split as the combined default", () => {
    expect(decodeSummaryGridLayout(null)).toBe("combined");
    expect(decodeSummaryGridLayout("")).toBe("combined");
    expect(decodeSummaryGridLayout("combined")).toBe("combined");
    expect(decodeSummaryGridLayout("wide")).toBe("combined");
    expect(decodeSummaryGridLayout("split")).toBe("split");
  });

  it("drops the param for the default layout and keeps it otherwise", () => {
    expect(encodeSummaryGridLayout("combined")).toBeNull();
    expect(encodeSummaryGridLayout("split")).toBe("split");
  });
});

describe("sumAsinProductRevenueByMonth", () => {
  it("sums each product column across the active month rows", () => {
    expect(
      sumAsinProductRevenueByMonth(
        [buildSummaryRow("2026-04-01"), buildSummaryRow("2026-04-02")],
        {
          "2026-04-01": {
            neck_cream: 100,
            belly_cream: 50,
            butt_cream: 5,
          },
          "2026-04-02": {
            neck_cream: 25,
            eye_gel: 10,
          },
          "2026-05-01": {
            neck_cream: 999,
          },
        },
      ),
    ).toEqual({
      neck_cream: 125,
      belly_cream: 50,
      eye_gel: 10,
      butt_cream: 5,
    });
  });
});

describe("buildAttributionMonthKpis", () => {
  it("derives month KPIs from summary rows, funnel cells, and CRO reports", () => {
    const summaryRows = [
      {
        ...buildSummaryRow("2026-04-01"),
        totalAmazonRevenue: 300,
        totalAdSpend: 100,
      },
      {
        ...buildSummaryRow("2026-04-02"),
        totalAmazonRevenue: 200,
        totalAdSpend: 0,
      },
    ];

    expect(
      buildAttributionMonthKpis({
        summaryRows,
        summaryRowsWithResolvedSpend: summaryRows,
        funnelByPlatform: {
          META: {
            "2026-04-01": {
              neck_cream: {
                clickThroughs: 10,
                revenueWithBrb: 80,
                adSpend: 40,
                impressions: 1000,
                adClicks: 20,
              },
            },
          },
          TIKTOK: {
            "2026-04-02": {
              eye_gel: {
                clickThroughs: 5,
                revenueWithBrb: 30,
                adSpend: null,
                impressions: null,
                adClicks: null,
              },
            },
          },
        },
        resolvedTotalAdSpend: 100,
        croSplitTestReports: [
          buildCroReport("active"),
          buildCroReport("completed"),
        ],
      }),
    ).toEqual({
      totalAmazonRevenue: 500,
      totalAdSpend: 100,
      mer: 5,
      metaRevenueWithBrb: 80,
      tiktokRevenueWithBrb: 30,
      croTests: {
        active: 1,
        completed: 1,
        total: 2,
      },
    });
  });

  it("hides range ad spend and MER when resolved spend is null", () => {
    const summaryRows = [
      {
        ...buildSummaryRow("2026-04-01"),
        totalAmazonRevenue: 300,
      },
    ];
    const kpis = buildAttributionMonthKpis({
      summaryRows,
      summaryRowsWithResolvedSpend: [],
      resolvedTotalAdSpend: null,
      funnelByPlatform: { META: {}, TIKTOK: {} },
      croSplitTestReports: [],
    });

    expect(kpis.totalAmazonRevenue).toBe(300);
    expect(kpis.totalAdSpend).toBeNull();
    expect(kpis.mer).toBeNull();
  });
});

describe("buildAttributionTrendPoints", () => {
  it("reads resolved spend/MER, derives ROAS from resolved spend, and preserves gaps", () => {
    expect(
      buildAttributionTrendPoints({
        summaryRows: [
          {
            ...buildSummaryRow("2026-04-01"),
            isPending: true,
            totalAmazonRevenue: 300,
            totalAdSpend: 100,
          },
          buildSummaryRow("2026-04-02"),
        ],
        // Reconciliation resolved spend (100) and MER (300/100 = 3) for 04-01;
        // 04-02 had no covered facts (unknown → gap); 04-03 has no summary row.
        resolvedDailyMetricsByDate: new Map([
          [
            "2026-04-01",
            {
              date: "2026-04-01",
              totalAdSpend: 100,
              totalAdSpendAvailability: "reported" as const,
              mer: 3,
              merAvailability: "resolved" as const,
            },
          ],
          [
            "2026-04-02",
            {
              date: "2026-04-02",
              totalAdSpend: null,
              totalAdSpendAvailability: "unknown" as const,
              mer: null,
              merAvailability: "unknown" as const,
            },
          ],
        ]),
        // Meta/USA is the only in-scope spend pair, so ROAS divides Meta
        // Attribution revenue (80) — not the cross-channel total (110).
        spendScopePlatforms: ["META"],
        pendingSince: "2026-05-01",
        attributionRevenueByDate: { "2026-04-01": 110, "2026-04-03": 50 },
        attributionRevenueByPlatform: {
          META: { "2026-04-01": 80, "2026-04-03": 20 },
          TIKTOK: { "2026-04-01": 30, "2026-04-03": 30 },
        },
      }),
    ).toEqual([
      {
        date: "2026-04-01",
        isPending: true,
        totalAmazonRevenue: 300,
        totalAdSpend: 100,
        attributionRevenueWithBrb: 110,
        metaAttributionRevenueWithBrb: 80,
        tiktokAttributionRevenueWithBrb: 30,
        mer: 3,
        attributionRoas: 0.8,
      },
      {
        date: "2026-04-02",
        isPending: false,
        totalAmazonRevenue: null,
        totalAdSpend: null,
        attributionRevenueWithBrb: null,
        metaAttributionRevenueWithBrb: null,
        tiktokAttributionRevenueWithBrb: null,
        mer: null,
        attributionRoas: null,
      },
      {
        date: "2026-04-03",
        isPending: false,
        totalAmazonRevenue: null,
        totalAdSpend: null,
        attributionRevenueWithBrb: 50,
        metaAttributionRevenueWithBrb: 20,
        tiktokAttributionRevenueWithBrb: 30,
        mer: null,
        attributionRoas: null,
      },
    ]);
  });

  it("never divides TikTok Attribution revenue by a Meta-only spend scope", () => {
    const [point] = buildAttributionTrendPoints({
      summaryRows: [buildSummaryRow("2026-04-01")],
      resolvedDailyMetricsByDate: new Map([
        [
          "2026-04-01",
          {
            date: "2026-04-01",
            totalAdSpend: 100,
            totalAdSpendAvailability: "resolved" as const,
            mer: null,
            merAvailability: "unknown" as const,
          },
        ],
      ]),
      spendScopePlatforms: ["META"],
      pendingSince: "2026-05-01",
      attributionRevenueByDate: { "2026-04-01": 150 },
      attributionRevenueByPlatform: {
        META: { "2026-04-01": 90 },
        TIKTOK: { "2026-04-01": 60 },
      },
    });

    // 90 / 100, not 150 / 100: TikTok revenue has no spend in the denominator
    // until a TikTok spend ingest exists (GT-5).
    expect(point?.attributionRoas).toBe(0.9);
    expect(point?.attributionRevenueWithBrb).toBe(150);
  });

  it("hides ROAS when no in-scope platform reported the date", () => {
    const [point] = buildAttributionTrendPoints({
      summaryRows: [buildSummaryRow("2026-04-01")],
      resolvedDailyMetricsByDate: new Map([
        [
          "2026-04-01",
          {
            date: "2026-04-01",
            totalAdSpend: 100,
            totalAdSpendAvailability: "resolved" as const,
            mer: null,
            merAvailability: "unknown" as const,
          },
        ],
      ]),
      spendScopePlatforms: ["META"],
      pendingSince: "2026-05-01",
      attributionRevenueByDate: { "2026-04-01": 60 },
      attributionRevenueByPlatform: {
        META: {},
        TIKTOK: { "2026-04-01": 60 },
      },
    });

    expect(point?.attributionRoas).toBeNull();
  });

  it("flags a spend-only date inside the restatement window as pending", () => {
    // Spend facts land before Amazon revenue: the date has resolved spend but
    // no `daily_summary` row, so `isPending` must come from the boundary
    // instead of defaulting to settled.
    const points = buildAttributionTrendPoints({
      summaryRows: [buildSummaryRow("2026-04-01")],
      resolvedDailyMetricsByDate: new Map([
        [
          "2026-04-05",
          {
            date: "2026-04-05",
            totalAdSpend: 250,
            totalAdSpendAvailability: "resolved" as const,
            mer: null,
            merAvailability: "unknown" as const,
          },
        ],
      ]),
      spendScopePlatforms: ["META"],
      pendingSince: "2026-04-04",
      attributionRevenueByDate: {},
      attributionRevenueByPlatform: { META: {}, TIKTOK: {} },
    });

    expect(points).toHaveLength(2);
    expect(points[0]).toMatchObject({ date: "2026-04-01", isPending: false });
    expect(points[1]).toMatchObject({
      date: "2026-04-05",
      isPending: true,
      totalAdSpend: 250,
      totalAmazonRevenue: null,
      mer: null,
    });
  });
});

describe("summary grid resolved spend and MER", () => {
  const resolvedApril1 = {
    date: "2026-04-01",
    totalAdSpend: 100,
    totalAdSpendAvailability: "resolved" as const,
    mer: 3,
    merAvailability: "resolved" as const,
  };

  it("shows resolved spend and MER on a day whose recorded columns are null", () => {
    const row = buildGridRow(
      { ...buildSummaryRow("2026-04-01"), totalAmazonRevenue: 300 },
      {},
      { META: {}, TIKTOK: {} },
      resolvedApril1,
    );

    expect(row.cells["overall-spend"]?.display).toBe("$100");
    expect(row.cells["overall-mer"]?.display).toBe("3.00");
  });

  it("keeps the day hidden when nothing resolved", () => {
    const row = buildGridRow(
      buildSummaryRow("2026-04-01"),
      {},
      { META: {}, TIKTOK: {} },
      undefined,
    );

    expect(row.cells["overall-spend"]?.display).toBe("—");
    expect(row.cells["overall-mer"]?.display).toBe("—");
  });

  it("totals resolved spend so the totals line matches the day rows", () => {
    const totals = buildTotals(
      [
        { ...buildSummaryRow("2026-04-01"), totalAmazonRevenue: 300 },
        { ...buildSummaryRow("2026-04-02"), totalAmazonRevenue: 200 },
      ],
      {},
      { META: {}, TIKTOK: {} },
      new Map<string, ResolvedDailyMetrics>([
        ["2026-04-01", resolvedApril1],
        [
          "2026-04-02",
          {
            date: "2026-04-02",
            totalAdSpend: 150,
            totalAdSpendAvailability: "resolved",
            mer: null,
            merAvailability: "unknown",
          },
        ],
      ]),
    );

    expect(totals?.cells["overall-spend"]?.display).toBe("$250");
    // 500 / 250 — the range MER the KPI tile shows, not a "—" contradiction.
    expect(totals?.cells["overall-mer"]?.display).toBe("2.00");
  });

  it("excludes revenue from a day whose in-scope spend is unresolved", () => {
    const totals = buildTotals(
      [
        { ...buildSummaryRow("2026-04-01"), totalAmazonRevenue: 300 },
        { ...buildSummaryRow("2026-04-02"), totalAmazonRevenue: 200 },
      ],
      {},
      { META: {}, TIKTOK: {} },
      new Map<string, ResolvedDailyMetrics>([["2026-04-01", resolvedApril1]]),
    );

    expect(totals?.cells["overall-revenue"]?.display).toBe("$500");
    expect(totals?.cells["overall-spend"]?.display).toBe("$100");
    expect(totals?.cells["overall-mer"]?.display).toBe("3.00");
  });

  it("hides the spend total when no day in the window resolved", () => {
    const totals = buildTotals(
      [{ ...buildSummaryRow("2026-04-01"), totalAmazonRevenue: 300 }],
      {},
      { META: {}, TIKTOK: {} },
      new Map(),
    );

    expect(totals?.cells["overall-spend"]?.display).toBe("—");
    expect(totals?.cells["overall-mer"]?.display).toBe("—");
  });
});

describe("resolveAttributionReportingScope", () => {
  it("resolves month scope from the active month", () => {
    expect(
      resolveAttributionReportingScope(
        new URLSearchParams("month=2026-04"),
        MONTHS,
      ),
    ).toEqual({
      activeMonth: MONTHS[0],
      activeMonthYm: "2026-04",
      reportingScope: {
        range: "month",
        since: "2026-04-01",
        until: "2026-04-30",
      },
    });
  });

  it("resolves a valid custom scope without clamping to month boundaries", () => {
    expect(
      resolveAttributionReportingScope(
        new URLSearchParams(
          "range=custom&month=2026-05&from=2026-04-15&to=2026-05-05",
        ),
        MONTHS,
      ),
    ).toEqual({
      activeMonth: MONTHS[0],
      activeMonthYm: "2026-04",
      reportingScope: {
        range: "custom",
        since: "2026-04-15",
        until: "2026-05-05",
      },
    });
  });

  it("allows custom scope without a month display anchor", () => {
    expect(
      resolveAttributionReportingScope(
        new URLSearchParams("range=custom&from=2026-04-15&to=2026-05-05"),
        MONTHS,
      ),
    ).toEqual({
      activeMonth: MONTHS[0],
      activeMonthYm: "2026-04",
      reportingScope: {
        range: "custom",
        since: "2026-04-15",
        until: "2026-05-05",
      },
    });
  });

  it("falls back to month scope for incomplete or invalid custom ranges", () => {
    expect(
      resolveAttributionReportingScope(
        new URLSearchParams(
          "range=custom&month=2026-05&from=2026-05-10&to=2026-05-01",
        ),
        MONTHS,
      )?.reportingScope,
    ).toEqual({
      range: "month",
      since: "2026-05-01",
      until: "2026-05-31",
    });
  });

  it("accepts custom ranges spanning multiple months", () => {
    expect(
      resolveAttributionReportingScope(
        new URLSearchParams(
          "range=custom&month=2026-04&from=2026-04-01&to=2026-07-01",
        ),
        MONTHS,
      )?.reportingScope,
    ).toEqual({
      range: "custom",
      since: "2026-04-01",
      until: "2026-07-01",
    });
  });

  it("accepts a long hand-edited custom range", () => {
    expect(
      resolveAttributionReportingScope(
        new URLSearchParams(
          "range=custom&month=2026-05&from=2026-01-01&to=2026-07-10",
        ),
        MONTHS,
      )?.reportingScope,
    ).toEqual({
      range: "custom",
      since: "2026-01-01",
      until: "2026-07-10",
    });
  });
});

function buildCroReport(
  status: CroSplitTestReport["status"],
): CroSplitTestReport {
  return {
    id: `test-${status}`,
    name: `Test ${status}`,
    productSlug: "neck_cream",
    channelSlug: "meta",
    controlUrl: "https://example.com/control",
    startsOn: "2026-04-01",
    endsOn: "2026-04-30",
    splitNotes: null,
    notes: null,
    status,
    winnerMemberId: null,
    winnerEffectiveDate: null,
    winnerChosenAt: null,
    winnerChosenByClerkUserId: null,
    winnerChosenByEmail: null,
    members: [],
    dailyRows: [],
    totals: {
      adSpend: null,
      impressions: null,
      adClicks: null,
      revenueWithBrb: 0,
      roas: null,
    },
    coverage: {
      testWindowDays: 30,
      daysWithMatchedControlSpend: 0,
      daysWithMatchedAttributionRevenue: 0,
      datesMissingSpend: [],
      datesMissingRevenue: [],
    },
  };
}
