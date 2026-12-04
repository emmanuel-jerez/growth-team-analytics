// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FunnelAdGroupRow } from "~/lib/attribution/attribution-funnel.types";
import type { CroSplitTestReport } from "~/lib/attribution/cro-split-test-reporting.types";
import { MONTHS_2026 } from "~/lib/months/months";
import { AttributionDashboardView } from "./attribution";
import { availableAttributionTrendMetrics } from "./attribution/components/AttributionTrendChart/AttributionTrendChart.metrics";
import type { AttributionLoaderData } from "./attribution.types";

vi.mock("~/lib/db", () => ({
  db: {},
}));

vi.mock("~/lib/attribution/attribution-funnel.server", () => ({
  fetchAdPerformanceByProduct: vi.fn(),
  fetchFunnelByProduct: vi.fn(),
}));

vi.mock("~/lib/attribution/attribution-funnel-adgroups.server", () => ({
  fetchFunnelAdGroups: vi.fn(),
}));

vi.mock("~/lib/attribution/cro-split-test-reporting.server", () => ({
  fetchCroSplitTestAdGroupAnnotations: vi.fn(),
  fetchCroSplitTestReports: vi.fn(),
}));

vi.mock("~/lib/intelligems-url-testing/ad-group-annotations.server", () => ({
  fetchIntelligemsCroAdGroupAnnotations: vi.fn(),
}));

vi.mock("~/lib/ingest/last-ingest-run.server", () => ({
  formatLastUpdatedLabel: vi.fn(),
  getLastSuccessfulIngestRun: vi.fn(),
}));

function LocationProbe() {
  const location = useLocation();
  return (
    <output aria-label="current location">
      {location.pathname}
      {location.search}
    </output>
  );
}

function renderDashboard(
  loaderData: AttributionLoaderData,
  initialEntry: string,
): void {
  const router = createMemoryRouter(
    [
      {
        path: "/attribution",
        element: (
          <>
            <AttributionDashboardView loaderData={loaderData} />
            <LocationProbe />
          </>
        ),
      },
    ],
    { initialEntries: [initialEntry] },
  );

  render(<RouterProvider router={router} />);
}

function expectControlValue(label: string, expectedValue: string): void {
  const control = screen.getByLabelText(label);
  if (
    !(control instanceof HTMLInputElement) &&
    !(control instanceof HTMLSelectElement)
  ) {
    throw new Error(`Expected ${label} to resolve to a form control.`);
  }
  expect(control.value).toBe(expectedValue);
}

function summaryLoaderData(): AttributionLoaderData {
  const activeMonth = MONTHS_2026[4];
  if (activeMonth === undefined) {
    throw new Error("Expected May 2026 fixture month to exist.");
  }

  return {
    months: MONTHS_2026,
    activeMonth,
    activeMonthYm: "2026-05",
    reportingScope: {
      range: "month",
      since: "2026-05-01",
      until: "2026-05-31",
    },
    level: "summary",
    activeAdGroupTableId: "meta-usa-neck",
    monthKpis: {
      totalAmazonRevenue: 300,
      totalAdSpend: 100,
      mer: 3,
      metaRevenueWithBrb: 90,
      tiktokRevenueWithBrb: 0,
      croTests: {
        active: 0,
        completed: 0,
        total: 0,
      },
    },
    trendPoints: [
      {
        date: "2026-05-01",
        isPending: false,
        totalAmazonRevenue: 300,
        totalAdSpend: 100,
        attributionRevenueWithBrb: 90,
        metaAttributionRevenueWithBrb: 90,
        tiktokAttributionRevenueWithBrb: null,
        mer: 3,
        attributionRoas: 0.9,
      },
    ],
    summaryGrid: {
      rows: [
        {
          date: "5/1",
          dayOfWeek: "Friday",
          isWeekend: false,
          isPending: false,
          cells: {
            "overall-spend": { display: "$100" },
            "overall-revenue": { display: "$300" },
            "overall-asin-diff": { display: "$10.00" },
            "overall-mer": { display: "3.00" },
            "overall-margin": { display: "$120" },
            "overall-notes": { display: "Launch day" },
            "asin-neck-cream": { display: "$250" },
            "asin-total": { display: "$250" },
            "meta-usa-neck__spend": { display: "$45" },
            "meta-usa-neck__cpm": { display: "$45.00" },
            "meta-usa-neck__cpc": { display: "$0.90" },
            "meta-usa-neck__clicks": { display: "50" },
            "meta-usa-neck__revenue": { display: "$90" },
            "meta-usa-neck__roas": { display: "2.00" },
          },
        },
      ],
      totals: {
        date: "",
        dayOfWeek: "",
        isWeekend: false,
        isPending: false,
        cells: {
          "overall-spend": { display: "$100" },
          "overall-revenue": { display: "$300" },
          "overall-asin-diff": { display: "$10.00" },
          "overall-mer": { display: "3.00" },
          "overall-margin": { display: "$120" },
          "overall-notes": { display: "" },
          "asin-neck-cream": { display: "$250" },
          "asin-total": { display: "$250" },
          "meta-usa-neck__spend": { display: "$45" },
          "meta-usa-neck__cpm": { display: "$45.00" },
          "meta-usa-neck__cpc": { display: "$0.90" },
          "meta-usa-neck__clicks": { display: "50" },
          "meta-usa-neck__revenue": { display: "$90" },
          "meta-usa-neck__roas": { display: "2.00" },
        },
      },
      dayCount: 1,
      pendingDayCount: 0,
      noteDayCount: 1,
    },
    temperatureBreakdown: [
      {
        id: "top",
        label: "Top Funnel",
        clickThroughs: 10,
        detailPageViews: 8,
        addToCarts: 3,
        purchases: 1,
        unitsSold: 1,
        revenueWithBrb: 90,
        adSpend: 45,
        impressions: 1000,
        adClicks: 50,
        epv: 9,
        roas: 2,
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
        clickThroughs: 5,
        detailPageViews: 4,
        addToCarts: 2,
        purchases: 1,
        unitsSold: 1,
        revenueWithBrb: 30,
        adSpend: 15,
        impressions: 500,
        adClicks: 25,
        epv: 6,
        roas: 2,
      },
    ],
    funnelAdGroupsByTable: {},
    croSplitTestReports: [],
    croAdGroupAnnotations: {},
    lastUpdatedLabel: "2 hours ago",
  };
}

function summaryLoaderDataWithRevenueOnlyDate(): AttributionLoaderData {
  const loaderData = summaryLoaderData();
  const firstRow = loaderData.summaryGrid.rows[0];
  const totals = loaderData.summaryGrid.totals;
  const monthKpis = loaderData.monthKpis;
  if (firstRow === undefined || totals === null || monthKpis === null) {
    throw new Error("Expected populated summary fixture data.");
  }

  return {
    ...loaderData,
    monthKpis: {
      ...monthKpis,
      totalAmazonRevenue: 500,
      totalAdSpend: 100,
      mer: 3,
    },
    trendPoints: [
      ...loaderData.trendPoints,
      {
        date: "2026-05-02",
        isPending: true,
        totalAmazonRevenue: 200,
        totalAdSpend: null,
        attributionRevenueWithBrb: null,
        metaAttributionRevenueWithBrb: null,
        tiktokAttributionRevenueWithBrb: null,
        mer: null,
        attributionRoas: null,
      },
    ],
    summaryGrid: {
      ...loaderData.summaryGrid,
      rows: [
        ...loaderData.summaryGrid.rows,
        {
          ...firstRow,
          date: "5/2",
          dayOfWeek: "Saturday",
          isWeekend: true,
          isPending: true,
          cells: {
            ...firstRow.cells,
            "overall-spend": { display: "—" },
            "overall-revenue": { display: "$200" },
            "overall-mer": { display: "—" },
          },
        },
      ],
      totals: {
        ...totals,
        cells: {
          ...totals.cells,
          "overall-revenue": { display: "$500" },
          "overall-mer": { display: "3.00" },
        },
      },
      dayCount: 2,
      pendingDayCount: 1,
    },
  };
}

/**
 * Three days whose Amazon revenue and Meta neck-cream spend rank differently,
 * so a sort applied to one split-layout table has a visibly distinct row order
 * from both the loader order and the other table's sort.
 */
function splitLayoutLoaderData(): AttributionLoaderData {
  const loaderData = summaryLoaderData();
  const firstRow = loaderData.summaryGrid.rows[0];
  if (firstRow === undefined) {
    throw new Error("Expected a populated summary fixture row.");
  }

  const days = [
    { date: "5/1", dayOfWeek: "Friday", revenue: 100, neckSpend: 45 },
    { date: "5/2", dayOfWeek: "Saturday", revenue: 300, neckSpend: 10 },
    { date: "5/3", dayOfWeek: "Sunday", revenue: 200, neckSpend: 90 },
  ];

  return {
    ...loaderData,
    summaryGrid: {
      ...loaderData.summaryGrid,
      rows: days.map((day) => ({
        ...firstRow,
        date: day.date,
        dayOfWeek: day.dayOfWeek,
        cells: {
          ...firstRow.cells,
          "overall-revenue": {
            display: `$${day.revenue}`,
            sortValue: day.revenue,
          },
          "meta-usa-neck__spend": {
            display: `$${day.neckSpend}`,
            sortValue: day.neckSpend,
          },
        },
      })),
      dayCount: days.length,
    },
  };
}

function panelRowDates(panelName: string): ReadonlyArray<string> {
  const panel = screen.getByRole("region", { name: panelName });
  return Array.from(panel.querySelectorAll("tbody tr")).map(
    (row: Element) => row.querySelector("td")?.textContent ?? "",
  );
}

function panelHeaderButton(
  panelName: string,
  columnLabel: string,
): HTMLElement {
  const panel = screen.getByRole("region", { name: panelName });
  return within(panel).getByRole("button", { name: columnLabel });
}

function customSummaryLoaderData(): AttributionLoaderData {
  const activeMonth = MONTHS_2026[3];
  if (activeMonth === undefined) {
    throw new Error("Expected April 2026 fixture month to exist.");
  }

  return {
    ...summaryLoaderData(),
    activeMonth,
    activeMonthYm: "2026-04",
    reportingScope: {
      range: "custom",
      since: "2026-04-15",
      until: "2026-05-05",
    },
  };
}

function croReport(): CroSplitTestReport {
  return {
    id: "test-1",
    name: "NC-10 Landing Page Test",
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
    members: [
      {
        id: "member-1",
        testId: "test-1",
        role: "control",
        destinationUrl: "https://amazon.beautyco.example/nc10",
        amazonAttributionCampaignName: "NECKCREAM_META_USA_20260501",
        amazonAttributionAdGroupName: "NC-10 Control",
        amazonAttributionKey: "NECKCREAM_META_USA_20260501::NC-10 Control",
        canonicalAdGroupKey: "nc-10-control",
        splitPercentage: "50.00",
        notes: null,
        isWinner: false,
        revenueWithBrb: 120,
        clickThroughs: 12,
        detailPageViews: 8,
        addToCarts: 4,
        purchases: 2,
        unitsSold: 2,
        dailyRows: [],
      },
      {
        id: "member-2",
        testId: "test-1",
        role: "variant",
        destinationUrl: "https://amazon.beautyco.example/nc10-v2",
        amazonAttributionCampaignName: "NECKCREAM_META_USA_20260501",
        amazonAttributionAdGroupName: "NC-10 Variant",
        amazonAttributionKey: "NECKCREAM_META_USA_20260501::NC-10 Variant",
        canonicalAdGroupKey: "nc-10-variant",
        splitPercentage: "50.00",
        notes: null,
        isWinner: false,
        revenueWithBrb: 180,
        clickThroughs: 18,
        detailPageViews: 12,
        addToCarts: 6,
        purchases: 3,
        unitsSold: 3,
        dailyRows: [],
      },
    ],
    dailyRows: [
      {
        date: "2026-05-01",
        adSpend: 100,
        impressions: 1000,
        adClicks: 50,
        revenueWithBrb: 300,
        roas: 3,
      },
    ],
    totals: {
      adSpend: 100,
      impressions: 1000,
      adClicks: 50,
      revenueWithBrb: 300,
      roas: 3,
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

function completedWinnerCroReport(): CroSplitTestReport {
  const baseReport: CroSplitTestReport = croReport();

  return {
    ...baseReport,
    status: "completed",
    winnerMemberId: "member-2",
    winnerEffectiveDate: "2026-05-31",
    winnerChosenAt: "2026-05-30T12:00:00Z",
    members: baseReport.members.map(
      (member): CroSplitTestReport["members"][number] => ({
        ...member,
        isWinner: member.id === "member-2",
      }),
    ),
  };
}

function missingCoverageCroReport(): CroSplitTestReport {
  const baseReport: CroSplitTestReport = croReport();

  return {
    ...baseReport,
    coverage: {
      testWindowDays: 31,
      daysWithMatchedControlSpend: 1,
      daysWithMatchedAttributionRevenue: 1,
      datesMissingSpend: ["2026-05-01"],
      datesMissingRevenue: ["2026-05-02"],
    },
    dailyRows: [
      {
        date: "2026-05-01",
        adSpend: null,
        impressions: null,
        adClicks: null,
        revenueWithBrb: 150,
        roas: null,
      },
      {
        date: "2026-05-02",
        adSpend: 80,
        impressions: 800,
        adClicks: 40,
        revenueWithBrb: 0,
        roas: 0,
      },
    ],
    totals: {
      adSpend: 80,
      impressions: 800,
      adClicks: 40,
      revenueWithBrb: 150,
      roas: 1.875,
    },
  };
}

function emptyDailyRowsCroReport(): CroSplitTestReport {
  const baseReport: CroSplitTestReport = croReport();

  return {
    ...baseReport,
    dailyRows: [],
  };
}

function adGroupRow(): FunnelAdGroupRow {
  return {
    date: "2026-05-01",
    canonicalAdGroupKey: "tof",
    adGroupName: "TOF Prospecting",
    rawAdGroupNames: ["TOF Prospecting"],
    clickThroughs: 12,
    detailPageViews: 9,
    addToCarts: 4,
    purchases: 2,
    unitsSold: 2,
    revenueWithBrb: 96,
    adSpend: 48,
    impressions: 1_000,
    adClicks: 40,
    epv: 8,
    roas: 2,
  };
}

function adGroupsLoaderData(
  rows: ReadonlyArray<FunnelAdGroupRow> = [adGroupRow()],
): AttributionLoaderData {
  return {
    ...summaryLoaderData(),
    level: "adgroups",
    activeAdGroupTableId: "meta-usa-neck",
    monthKpis: null,
    summaryGrid: {
      rows: [],
      totals: null,
      dayCount: 0,
      pendingDayCount: 0,
      noteDayCount: 0,
    },
    temperatureBreakdown: [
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
    ],
    funnelAdGroupsByTable: {
      "meta-usa-neck": rows,
    },
    croAdGroupAnnotations: {},
  };
}

afterEach(() => cleanup());

describe("AttributionDashboard rendered URL state", () => {
  it("renders an empty CRO split-test state in the summary view", () => {
    renderDashboard(summaryLoaderData(), "/attribution?month=2026-05");

    const selectedTable = screen.getByRole("button", {
      name: "USA Overall Performance",
    });
    expect(selectedTable.getAttribute("aria-pressed")).toBe("true");
    expect(selectedTable.className).toContain("bg-primary/10");
    expect(selectedTable.className).not.toContain("bg-primary ");
    expect(screen.getByRole("button", { name: "All" }).className).toContain(
      "rounded-md",
    );
    expect(screen.getByRole("button", { name: "None" }).className).toContain(
      "rounded-md",
    );
    const metricSummary = document.querySelector(
      '[data-metric-summary-count="5"]',
    );
    expect(metricSummary?.tagName).toBe("DL");
    expect(metricSummary?.children).toHaveLength(5);

    expect(screen.getAllByText("Amazon revenue").length).toBeGreaterThan(0);
    expect(
      screen.getAllByText("Mapped Meta/USA ad spend").length,
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByText("Amazon revenue ÷ mapped Meta/USA spend").length,
    ).toBeGreaterThan(0);
    expect(
      screen.getByText(
        "Spend figures currently cover mapped Meta/USA only and can be a floor while facts remain unmapped or are still landing. Amazon revenue covers the full selected range; efficiency pairs whole-account USA Amazon revenue with mapped Meta/USA spend only on dates with resolved spend, so it is not cross-channel MER until TikTok spend coverage is available.",
      ),
    ).not.toBeNull();
    expect(
      screen.getByText(
        "Toggle summary dimensions to compare lines. Revenue and spend share a chart; Amazon revenue ÷ mapped Meta/USA spend and Attribution ROAS keep their own scale.",
      ),
    ).not.toBeNull();
    expect(screen.getAllByText("$300").length).toBeGreaterThan(0);
    expect(screen.getByText("Meta revenue with BRB")).not.toBeNull();
    expect(screen.getAllByText("$90").length).toBeGreaterThan(0);
    expect(
      screen.getByRole("img", {
        name: "Daily revenue, spend, and Attribution trend",
      }),
    ).not.toBeNull();
    expect(
      screen.getByRole("img", {
        name: "Daily scoped efficiency and Attribution ROAS trend",
      }),
    ).not.toBeNull();
    expect(
      screen.getByRole("heading", { name: "Daily Performance" }),
    ).not.toBeNull();
    expect(
      screen.getByRole("heading", { name: "Funnel Temperature" }),
    ).not.toBeNull();
    expect(screen.getByText("Top Funnel")).not.toBeNull();
    expect(screen.getByText("Bottom Funnel")).not.toBeNull();
    expect(screen.getByText("Influencer")).not.toBeNull();
    expect(
      screen.getByRole("row", {
        name: /Top Funnel\s+\$45\s+10\s+\$90\s+2\.00\s+\$9\.00/u,
      }),
    ).not.toBeNull();
    expect(
      screen.getByRole("row", {
        name: /Bottom Funnel\s+—\s+0\s+\$0\s+—\s+—/u,
      }),
    ).not.toBeNull();
    expect(
      screen.getByRole("row", {
        name: /Influencer\s+\$15\s+5\s+\$30\s+2\.00\s+\$6\.00/u,
      }),
    ).not.toBeNull();
    expect(
      screen.getByText(
        "Meta ad-group performance by BOF, non-BOF, and Influencer labels for May 2026.",
      ),
    ).not.toBeNull();
    expect(screen.queryByText(/^CRO split-test caveat:/u)).toBeNull();
    expect(
      screen.getByRole("heading", { name: "CRO Split Tests" }),
    ).not.toBeNull();
    expect(
      screen.getByText("No CRO split tests overlap May 2026."),
    ).not.toBeNull();
  });

  it("discloses matched-date efficiency when a revenue-only day remains visible", () => {
    renderDashboard(
      summaryLoaderDataWithRevenueOnlyDate(),
      "/attribution?month=2026-05",
    );

    expect(screen.getAllByText("$500").length).toBeGreaterThan(0);
    expect(screen.getAllByText("$200").length).toBeGreaterThan(0);
    expect(
      screen.getByText(
        "Amazon revenue covers the full selected range; efficiency pairs whole-account USA Amazon revenue with mapped Meta/USA spend only on dates with resolved spend",
        { exact: false },
      ),
    ).not.toBeNull();
  });

  it("lets users toggle summary metrics and platform revenue dimensions", async () => {
    const user = userEvent.setup();
    renderDashboard(summaryLoaderData(), "/attribution?month=2026-05");

    const metaRevenueToggle = screen.getByRole("button", {
      name: "Meta Attribution revenue (BRB)",
    });
    expect(metaRevenueToggle.getAttribute("aria-pressed")).toBe("true");
    expect(
      screen
        .getByRole("button", {
          name: "Amazon revenue ÷ mapped Meta/USA spend",
        })
        .getAttribute("aria-pressed"),
    ).toBe("true");

    await user.click(metaRevenueToggle);

    expect(metaRevenueToggle.getAttribute("aria-pressed")).toBe("false");
    expect(
      screen.getByRole("img", {
        name: "Daily revenue, spend, and Attribution trend",
      }),
    ).not.toBeNull();

    await user.click(
      screen.getByRole("button", {
        name: "Amazon revenue ÷ mapped Meta/USA spend",
      }),
    );

    expect(
      screen
        .getByRole("button", {
          name: "Amazon revenue ÷ mapped Meta/USA spend",
        })
        .getAttribute("aria-pressed"),
    ).toBe("false");
  });

  it("renders summary trend gaps for non-consecutive reporting dates", () => {
    const firstPoint = summaryLoaderData().trendPoints[0];
    if (firstPoint === undefined) {
      throw new Error("Expected a summary trend fixture point.");
    }
    renderDashboard(
      {
        ...summaryLoaderData(),
        trendPoints: [
          firstPoint,
          {
            ...firstPoint,
            date: "2026-05-31",
            totalAmazonRevenue: null,
            totalAdSpend: null,
            attributionRevenueWithBrb: 50,
            metaAttributionRevenueWithBrb: 20,
            tiktokAttributionRevenueWithBrb: 30,
            mer: null,
            attributionRoas: null,
          },
        ],
      },
      "/attribution?month=2026-05",
    );

    const chart = screen.getByRole("img", {
      name: "Daily revenue, spend, and Attribution trend",
    });
    const amazonRevenueLine: SVGPathElement | null = chart.querySelector(
      'path[stroke="#0f766e"]',
    );
    if (amazonRevenueLine === null) {
      throw new Error("Expected the Amazon revenue series path to render.");
    }

    expect(amazonRevenueLine.getAttribute("d")).not.toContain("L");

    const attributionRevenueLine: SVGPathElement | null = chart.querySelector(
      'path[stroke="#c2410c"]',
    );
    if (attributionRevenueLine === null) {
      throw new Error(
        "Expected the Attribution revenue series path to render.",
      );
    }

    expect(attributionRevenueLine.getAttribute("d")).not.toContain("L");
  });

  it("omits summary metrics without data while preserving reported zeroes", () => {
    const firstPoint = summaryLoaderData().trendPoints[0];
    if (firstPoint === undefined) {
      throw new Error("Expected a summary trend fixture point.");
    }

    renderDashboard(
      {
        ...summaryLoaderData(),
        trendPoints: [
          {
            ...firstPoint,
            totalAdSpend: null,
            tiktokAttributionRevenueWithBrb: 0,
            mer: null,
            attributionRoas: null,
          },
        ],
      },
      "/attribution?month=2026-05",
    );

    expect(
      screen.queryByRole("button", { name: "Mapped Meta/USA ad spend" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", {
        name: "Amazon revenue ÷ mapped Meta/USA spend",
      }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Meta Attribution ROAS (BRB)" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", {
        name: "TikTok Attribution revenue (BRB)",
      }),
    ).toBeNull();
    expect(
      screen.getByRole("img", {
        name: "Daily revenue, spend, and Attribution trend",
      }),
    ).not.toBeNull();
    expect(
      screen.queryByRole("img", {
        name: "Daily scoped efficiency and Attribution ROAS trend",
      }),
    ).toBeNull();
    const revenueChart = screen.getByRole("img", {
      name: "Daily revenue, spend, and Attribution trend",
    });
    const chartGrid = revenueChart.closest("section")?.parentElement;
    expect(chartGrid?.getAttribute("class")).toBe("mt-4");
  });

  it("restores the TikTok trend metric when the platform is activated", () => {
    const firstPoint = summaryLoaderData().trendPoints[0];
    if (firstPoint === undefined) {
      throw new Error("Expected a summary trend fixture point.");
    }

    const metrics = availableAttributionTrendMetrics(
      [
        {
          ...firstPoint,
          tiktokAttributionRevenueWithBrb: 10,
        },
      ],
      ["META", "TIKTOK"],
    );

    expect(metrics.map((metric) => metric.id)).toContain(
      "tiktokAttributionRevenue",
    );
  });

  it("keeps total Attribution revenue for a TikTok-only window", () => {
    const firstPoint = summaryLoaderData().trendPoints[0];
    if (firstPoint === undefined) {
      throw new Error("Expected a summary trend fixture point.");
    }

    const metrics = availableAttributionTrendMetrics([
      {
        ...firstPoint,
        attributionRevenueWithBrb: 10,
        metaAttributionRevenueWithBrb: null,
        tiktokAttributionRevenueWithBrb: 10,
      },
    ]);
    const metricIds = metrics.map((metric) => metric.id);

    expect(metricIds).toContain("attributionRevenue");
    expect(metricIds).not.toContain("tiktokAttributionRevenue");
  });

  it("omits the aggregate Attribution line when it exactly matches Meta", () => {
    renderDashboard(summaryLoaderData(), "/attribution?month=2026-05");

    expect(
      screen.queryByRole("button", { name: "Attribution revenue (BRB)" }),
    ).toBeNull();
    expect(
      screen.getByRole("button", {
        name: "Meta Attribution revenue (BRB)",
      }),
    ).not.toBeNull();
    const chart = screen.getByRole("img", {
      name: "Daily revenue, spend, and Attribution trend",
    });
    expect(chart.querySelector('path[stroke="#c2410c"]')).toBeNull();
    expect(chart.querySelector('path[stroke="#2563eb"]')).not.toBeNull();
  });

  it("renders CRO split-test summaries in the summary view", () => {
    renderDashboard(
      {
        ...summaryLoaderData(),
        croSplitTestReports: [croReport()],
      },
      "/attribution?month=2026-05",
    );

    expect(
      screen.getByRole("heading", { name: "Attribution · May 2026" }),
    ).not.toBeNull();
    expectControlValue("Month", "2026-05");
    expect(
      screen.getByRole("heading", { name: "CRO Split Tests" }),
    ).not.toBeNull();
    expect(screen.getByText("NC-10 Landing Page Test")).not.toBeNull();
    expect(screen.getByText("NC-10 Control")).not.toBeNull();
    expect(screen.getByText("NC-10 Variant")).not.toBeNull();
    expect(screen.getByText("Winner pending")).not.toBeNull();
    expect(
      screen.getByText("Spend source: control URL mapping"),
    ).not.toBeNull();
    expect(screen.getByText(/^CRO split-test caveat:/u)).not.toBeNull();
    expect(
      screen.getByText(
        "Control URL owns spend; members show BRB-inclusive Attribution revenue.",
      ),
    ).not.toBeNull();
    expect(screen.getByText("Control spend")).not.toBeNull();
    expect(screen.getAllByText("Revenue with BRB").length).toBeGreaterThan(0);
    expect(screen.getByText("Coverage complete")).not.toBeNull();
    expect(screen.getByText("Matched")).not.toBeNull();
  });

  it("renders custom date range context across the summary view", () => {
    renderDashboard(
      customSummaryLoaderData(),
      "/attribution?range=custom&month=2026-05&from=2026-04-15&to=2026-05-05",
    );

    expect(
      screen.getByRole("heading", {
        name: "Attribution · Apr 15, 2026 - May 5, 2026",
      }),
    ).not.toBeNull();
    expect(
      screen.getByText("Apr 15, 2026 - May 5, 2026 · 1 day"),
    ).not.toBeNull();
    expectControlValue("Range", "custom");
    expect(screen.queryByLabelText("Month")).toBeNull();
    expectControlValue("From", "2026-04-15");
    expectControlValue("To", "2026-05-05");
  });

  it("renders completed CRO winner state", () => {
    renderDashboard(
      {
        ...summaryLoaderData(),
        croSplitTestReports: [completedWinnerCroReport()],
      },
      "/attribution?month=2026-05",
    );

    expect(screen.getByText("Completed")).not.toBeNull();
    expect(screen.getByText("Variant winner")).not.toBeNull();
    expect(screen.getByText("Effective 5/31")).not.toBeNull();
    expect(screen.getByText("Winner")).not.toBeNull();
  });

  it("renders CRO partial-data coverage notes", () => {
    renderDashboard(
      {
        ...summaryLoaderData(),
        croSplitTestReports: [missingCoverageCroReport()],
      },
      "/attribution?month=2026-05",
    );

    expect(screen.getByText("Partial coverage")).not.toBeNull();
    expect(screen.getByText(/Missing spend days:\s*5\/1/u)).not.toBeNull();
    expect(screen.getByText(/Missing revenue days:\s*5\/2/u)).not.toBeNull();
    expect(screen.getByText("Spend not matched")).not.toBeNull();
    expect(screen.getByText("Revenue not matched")).not.toBeNull();
  });

  it("uses range-neutral copy for empty CRO daily rows in custom windows", () => {
    renderDashboard(
      {
        ...customSummaryLoaderData(),
        croSplitTestReports: [emptyDailyRowsCroReport()],
      },
      "/attribution?range=custom&month=2026-05&from=2026-04-15&to=2026-05-05",
    );

    expect(
      screen.getByText(
        "No matched control spend or BRB-inclusive Attribution revenue rows in this selected window.",
      ),
    ).not.toBeNull();
  });

  it("updates summary table visibility in the URL without leaving the page", async () => {
    const user = userEvent.setup();
    renderDashboard(summaryLoaderData(), "/attribution?month=2026-05");

    expect(
      screen.queryByRole("button", { name: "TikTok USA · Neck Cream" }),
    ).toBeNull();
    expect(screen.queryByText("TikTok revenue with BRB")).toBeNull();

    await user.click(
      screen.getByRole("button", { name: "USA Overall Performance" }),
    );

    expect(screen.getByLabelText("current location").textContent).toContain(
      "/attribution?month=2026-05&tables=asin-performance%2Cmeta-usa-neck%2Cmeta-usa-belly%2Cmeta-usa-arm%2Cmeta-usa-eye-gel%2Cmeta-usa-bundles%2Cmeta-usa-repeat-customers%2Cbody-care",
    );
  });

  it("splits the daily performance grid into individually sortable tables", async () => {
    const user = userEvent.setup();
    renderDashboard(
      splitLayoutLoaderData(),
      "/attribution?month=2026-05&tables=usa-overall%2Cmeta-usa-neck",
    );

    // The combined layout keeps every table inside one grid with inert
    // headers, so neither the per-table regions nor the sort controls exist
    // until the split layout is selected.
    expect(
      screen.queryByRole("region", { name: "USA Overall Performance" }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "Amazon Revenue" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Individual" }));

    expect(screen.getByLabelText("current location").textContent).toBe(
      "/attribution?month=2026-05&tables=usa-overall%2Cmeta-usa-neck&layout=split",
    );
    expect(
      screen
        .getByRole("button", { name: "Individual" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(panelRowDates("USA Overall Performance")).toEqual([
      "5/1",
      "5/2",
      "5/3",
    ]);
    expect(panelRowDates("Meta USA · Neck Cream")).toEqual([
      "5/1",
      "5/2",
      "5/3",
    ]);

    await user.click(
      panelHeaderButton("USA Overall Performance", "Amazon Revenue"),
    );

    expect(panelRowDates("USA Overall Performance")).toEqual([
      "5/2",
      "5/3",
      "5/1",
    ]);
    expect(panelRowDates("Meta USA · Neck Cream")).toEqual([
      "5/1",
      "5/2",
      "5/3",
    ]);

    await user.click(panelHeaderButton("Meta USA · Neck Cream", "Spend"));

    // Each table keeps its own sort: the neck-cream table reorders and the
    // overall table stays on the sort applied to it.
    expect(panelRowDates("Meta USA · Neck Cream")).toEqual([
      "5/3",
      "5/1",
      "5/2",
    ]);
    expect(panelRowDates("USA Overall Performance")).toEqual([
      "5/2",
      "5/3",
      "5/1",
    ]);
  });

  it("cycles a split table column through both directions and back to date order", async () => {
    const user = userEvent.setup();
    renderDashboard(
      splitLayoutLoaderData(),
      "/attribution?month=2026-05&tables=usa-overall&layout=split",
    );

    const columnHeader = (): Element | null =>
      screen
        .getByRole("region", { name: "USA Overall Performance" })
        .querySelector('th[aria-sort="descending"], th[aria-sort="ascending"]');

    expect(columnHeader()).toBeNull();

    await user.click(
      panelHeaderButton("USA Overall Performance", "Amazon Revenue"),
    );
    expect(panelRowDates("USA Overall Performance")).toEqual([
      "5/2",
      "5/3",
      "5/1",
    ]);
    expect(columnHeader()?.getAttribute("aria-sort")).toBe("descending");

    await user.click(
      panelHeaderButton("USA Overall Performance", "Amazon Revenue"),
    );
    expect(panelRowDates("USA Overall Performance")).toEqual([
      "5/1",
      "5/3",
      "5/2",
    ]);
    expect(columnHeader()?.getAttribute("aria-sort")).toBe("ascending");

    await user.click(
      panelHeaderButton("USA Overall Performance", "Amazon Revenue"),
    );
    expect(panelRowDates("USA Overall Performance")).toEqual([
      "5/1",
      "5/2",
      "5/3",
    ]);
    expect(columnHeader()).toBeNull();
  });

  it("applies a custom date range while preserving summary URL state", async () => {
    const user = userEvent.setup();
    renderDashboard(
      summaryLoaderData(),
      "/attribution?range=month&month=2026-05&tables=usa-overall",
    );

    await user.selectOptions(screen.getByLabelText("Range"), "custom");
    fireEvent.change(screen.getByLabelText("From"), {
      target: { value: "2026-04-15" },
    });
    fireEvent.change(screen.getByLabelText("To"), {
      target: { value: "2026-05-05" },
    });
    await user.click(screen.getByRole("button", { name: "Apply" }));

    expect(screen.getByLabelText("current location").textContent).toBe(
      "/attribution?range=custom&month=2026-04&tables=usa-overall&from=2026-04-15&to=2026-05-05",
    );
  });

  it("applies a custom date range while preserving ad-group URL state", async () => {
    const user = userEvent.setup();
    renderDashboard(
      adGroupsLoaderData(),
      "/attribution?range=month&month=2026-05&level=adgroups&table=meta-usa-neck&adgroup=tof",
    );

    await user.selectOptions(screen.getByLabelText("Range"), "custom");
    fireEvent.change(screen.getByLabelText("From"), {
      target: { value: "2026-04-15" },
    });
    fireEvent.change(screen.getByLabelText("To"), {
      target: { value: "2026-05-05" },
    });
    await user.click(screen.getByRole("button", { name: "Apply" }));

    expect(screen.getByLabelText("current location").textContent).toBe(
      "/attribution?range=custom&month=2026-04&level=adgroups&table=meta-usa-neck&adgroup=tof&from=2026-04-15&to=2026-05-05",
    );
  });

  it("keeps invalid custom range submissions on the current URL", async () => {
    const user = userEvent.setup();
    renderDashboard(
      summaryLoaderData(),
      "/attribution?range=month&month=2026-05&tables=usa-overall",
    );

    await user.selectOptions(screen.getByLabelText("Range"), "custom");
    fireEvent.change(screen.getByLabelText("From"), {
      target: { value: "2026-05-06" },
    });
    fireEvent.change(screen.getByLabelText("To"), {
      target: { value: "2026-05-05" },
    });
    await user.click(screen.getByRole("button", { name: "Apply" }));

    expect(
      screen.getByText("Choose a valid custom date range."),
    ).not.toBeNull();
    expect(screen.getByLabelText("current location").textContent).toBe(
      "/attribution?range=month&month=2026-05&tables=usa-overall",
    );
  });

  it("applies a long custom range without limit messaging", async () => {
    const user = userEvent.setup();
    renderDashboard(
      summaryLoaderData(),
      "/attribution?range=month&month=2026-05&tables=usa-overall",
    );

    await user.selectOptions(screen.getByLabelText("Range"), "custom");
    expect(screen.queryByLabelText("Month")).toBeNull();

    fireEvent.change(screen.getByLabelText("From"), {
      target: { value: "2026-01-01" },
    });
    fireEvent.change(screen.getByLabelText("To"), {
      target: { value: "2026-05-05" },
    });
    await user.click(screen.getByRole("button", { name: "Apply" }));

    expect(screen.getByLabelText("current location").textContent).toBe(
      "/attribution?range=custom&month=2026-01&tables=usa-overall&from=2026-01-01&to=2026-05-05",
    );
  });

  it("seeds custom date inputs from the currently selected month", async () => {
    const user = userEvent.setup();
    renderDashboard(
      summaryLoaderData(),
      "/attribution?range=month&month=2026-05",
    );

    await user.selectOptions(screen.getByLabelText("Month"), "2026-04");
    await user.selectOptions(screen.getByLabelText("Range"), "custom");

    expectControlValue("From", "2026-04-01");
    expectControlValue("To", "2026-04-30");
  });

  it("shows date controls instead of a month control in custom mode", async () => {
    const user = userEvent.setup();
    renderDashboard(
      summaryLoaderData(),
      "/attribution?range=month&month=2026-05",
    );

    await user.selectOptions(screen.getByLabelText("Range"), "custom");
    expect(screen.queryByLabelText("Month")).toBeNull();
    expect(screen.getByLabelText("From")).not.toBeNull();
    expect(screen.getByLabelText("To")).not.toBeNull();
  });

  it("does not render duplicate month tabs beside the date controls", () => {
    renderDashboard(
      customSummaryLoaderData(),
      "/attribution?range=custom&month=2026-05&from=2026-04-15&to=2026-05-05&tables=usa-overall",
    );

    expect(screen.queryByRole("tab", { name: "April" })).toBeNull();
    expect(screen.queryByLabelText("Month")).toBeNull();
  });

  it("switches from summary to ad-group view and clears summary-only table state", async () => {
    const user = userEvent.setup();
    renderDashboard(
      summaryLoaderData(),
      "/attribution?month=2026-05&tables=usa-overall&layout=split",
    );

    await user.click(screen.getByRole("tab", { name: "Ad groups" }));

    expect(screen.getByLabelText("current location").textContent).toBe(
      "/attribution?month=2026-05&level=adgroups&table=meta-usa-neck",
    );
  });

  it("updates campaign selection in ad-group URL state", async () => {
    const user = userEvent.setup();
    renderDashboard(
      adGroupsLoaderData([]),
      "/attribution?month=2026-05&level=adgroups&table=meta-usa-neck",
    );

    await user.click(
      screen.getByRole("button", { name: "Meta USA · Eye Gel" }),
    );

    expect(screen.getByLabelText("current location").textContent).toBe(
      "/attribution?month=2026-05&level=adgroups&table=meta-usa-eye-gel",
    );
  });

  it("writes the default selected ad group into ad-group URL state", async () => {
    renderDashboard(
      adGroupsLoaderData(),
      "/attribution?month=2026-05&level=adgroups&table=meta-usa-neck",
    );

    await waitFor(() => {
      expect(screen.getByLabelText("current location").textContent).toBe(
        "/attribution?month=2026-05&level=adgroups&table=meta-usa-neck&adgroup=tof",
      );
    });
  });

  it("renders CRO membership context in the ad-group drilldown", async () => {
    const user = userEvent.setup();
    renderDashboard(
      {
        ...adGroupsLoaderData(),
        croAdGroupAnnotations: {
          tof: [
            {
              testId: "test-1",
              testName: "NC-10 Landing Page Test",
              testStatus: "active",
              memberId: "member-1",
              memberRole: "variant",
              isWinner: true,
              winnerMemberId: "member-1",
              winnerEffectiveDate: "2026-05-15",
              winnerChosenAt: "2026-05-14T12:00:00Z",
            },
          ],
        },
      },
      "/attribution?month=2026-05&level=adgroups&table=meta-usa-neck&adgroup=tof",
    );

    expect(screen.getAllByText("CRO · Variant")).toHaveLength(1);
    expect(screen.getByText("CRO context")).not.toBeNull();
    expect(screen.getByText("NC-10 Landing Page Test")).not.toBeNull();
    expect(screen.getByText("Variant · Active")).not.toBeNull();
    expect(screen.getByText("Winner effective 5/15")).not.toBeNull();
    expect(
      screen.getByText(
        "Variant revenue includes BRB from Amazon Attribution; spend stays on the control URL mapping.",
      ),
    ).not.toBeNull();

    await user.click(screen.getByRole("button", { name: "CRO summary" }));

    await waitFor(() => {
      expect(screen.getByLabelText("current location").textContent).toBe(
        "/attribution?month=2026-05",
      );
    });
  });

  it("renders a daily spend and Attribution revenue chart in the ad-group drilldown", () => {
    renderDashboard(
      adGroupsLoaderData(),
      "/attribution?month=2026-05&level=adgroups&table=meta-usa-neck&adgroup=tof",
    );

    expect(
      screen.getByRole("img", {
        name: "Daily ad group spend and Attribution revenue trend",
      }),
    ).not.toBeNull();
  });

  it("lets users toggle ad-group chart metrics and compare funnel dimensions", async () => {
    const user = userEvent.setup();
    renderDashboard(
      adGroupsLoaderData(),
      "/attribution?month=2026-05&level=adgroups&table=meta-usa-neck&adgroup=tof",
    );

    expect(
      screen
        .getByRole("button", { name: "Ad spend" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      screen.getByRole("button", { name: "ROAS" }).getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      screen.getByRole("img", { name: "Daily ad group ROAS trend" }),
    ).not.toBeNull();

    await user.click(
      screen.getByRole("button", { name: "Attribution clicks" }),
    );

    expect(
      screen.getByRole("img", {
        name: "Daily ad group Attribution funnel trend",
      }),
    ).not.toBeNull();
    expect(
      screen
        .getByRole("button", { name: "Attribution clicks" })
        .getAttribute("aria-pressed"),
    ).toBe("true");

    await user.click(screen.getByRole("button", { name: "Ad spend" }));

    expect(
      screen
        .getByRole("button", { name: "Ad spend" })
        .getAttribute("aria-pressed"),
    ).toBe("false");
  });

  it("lets a single selected ad-group chart use the available width", async () => {
    const user = userEvent.setup();
    renderDashboard(
      adGroupsLoaderData(),
      "/attribution?month=2026-05&level=adgroups&table=meta-usa-neck&adgroup=tof",
    );

    const moneyChart = screen.getByRole("img", {
      name: "Daily ad group spend and Attribution revenue trend",
    });
    const chartSection: HTMLElement | null = moneyChart.closest("section");
    const chartContainer: HTMLElement | null =
      chartSection?.parentElement ?? null;
    if (chartContainer === null) {
      throw new Error("Expected the chart layout container to render.");
    }
    expect(chartContainer.className).toContain("grid");

    await user.click(screen.getByRole("button", { name: "ROAS" }));

    expect(
      screen.queryByRole("img", { name: "Daily ad group ROAS trend" }),
    ).toBeNull();
    expect(chartContainer.className).not.toContain("grid");
  });

  it("omits unavailable ad-group metrics while preserving reported zeroes", () => {
    const sparseRow: FunnelAdGroupRow = {
      ...adGroupRow(),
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
      hasAttributionData: true,
    };
    renderDashboard(
      adGroupsLoaderData([sparseRow]),
      "/attribution?month=2026-05&level=adgroups&table=meta-usa-neck&adgroup=tof",
    );

    expect(screen.queryByRole("button", { name: "Ad spend" })).toBeNull();
    expect(screen.queryByRole("button", { name: "ROAS" })).toBeNull();
    expect(screen.queryByRole("button", { name: "EPV" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Impressions" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Platform ad clicks" }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Attribution clicks" }),
    ).not.toBeNull();
    expect(
      screen.getByRole("img", {
        name: "Daily ad group spend and Attribution revenue trend",
      }),
    ).not.toBeNull();
    expect(
      screen.queryByRole("img", { name: "Daily ad group ROAS trend" }),
    ).toBeNull();
  });

  it("hides Attribution dimensions for spend-only ad-group rows", () => {
    const spendOnlyRow: FunnelAdGroupRow = {
      ...adGroupRow(),
      clickThroughs: 0,
      detailPageViews: 0,
      addToCarts: 0,
      purchases: 0,
      unitsSold: 0,
      revenueWithBrb: 0,
      adSpend: 48,
      impressions: 1_000,
      adClicks: 40,
      epv: null,
      roas: 0,
      hasAttributionData: false,
    };
    renderDashboard(
      adGroupsLoaderData([spendOnlyRow]),
      "/attribution?month=2026-05&level=adgroups&table=meta-usa-neck&adgroup=tof",
    );

    expect(
      screen.queryByRole("button", { name: "Attribution revenue (BRB)" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Attribution clicks" }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "ROAS" })).toBeNull();
    expect(screen.getByRole("button", { name: "Ad spend" })).not.toBeNull();
    expect(screen.getByRole("button", { name: "Impressions" })).not.toBeNull();
    expect(
      screen.getByRole("img", {
        name: "Daily ad group spend and Attribution revenue trend",
      }),
    ).not.toBeNull();
  });

  it("renders ad-group chart gaps for dates without a reported row", () => {
    const firstRow: FunnelAdGroupRow = adGroupRow();
    const lastRow: FunnelAdGroupRow = {
      ...adGroupRow(),
      date: "2026-05-31",
    };
    renderDashboard(
      adGroupsLoaderData([firstRow, lastRow]),
      "/attribution?month=2026-05&level=adgroups&table=meta-usa-neck&adgroup=tof",
    );

    const chart = screen.getByRole("img", {
      name: "Daily ad group spend and Attribution revenue trend",
    });
    const spendLine: SVGPathElement | null = chart.querySelector(
      'path[stroke="#7c3aed"]',
    );
    if (spendLine === null) {
      throw new Error("Expected the ad spend series path to render.");
    }

    expect(spendLine.getAttribute("d")).not.toContain("L");
  });
});
