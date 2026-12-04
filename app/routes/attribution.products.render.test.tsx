// @vitest-environment jsdom

import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AttributionProductsReportView } from "~/components/AttributionProducts/AttributionProductsReport/AttributionProductsReport";
import {
  buildAttributionProductsCampaignOption,
  encodeAttributionProductsCampaignKey,
} from "~/lib/attribution-products/attribution-products-report";
import type {
  AttributionProductsCampaignIdentity,
  AttributionProductsProductRow,
  AttributionProductsReport,
} from "~/lib/attribution-products/attribution-products.types";
import { buildMonthDescriptor, MONTHS_2026 } from "~/lib/months/months";
import {
  AttributionProductsErrorState,
  AttributionProductsRouteView,
} from "./attribution.products";
import type { AttributionProductsLoaderData } from "./attribution.products.types";

vi.mock("~/lib/db", () => ({
  db: {},
}));

const CAMPAIGN: AttributionProductsCampaignIdentity = {
  advertiserName: "Beauty Co.",
  campaignId: "NECKCREAM_META_USA_20260203",
};
const JULY_AND_AUGUST_2026 = [
  buildMonthDescriptor(2026, 6),
  buildMonthDescriptor(2026, 7),
];

afterEach(() => {
  cleanup();
});

function productRow(
  overrides: Partial<AttributionProductsProductRow> = {},
): AttributionProductsProductRow {
  return {
    productAsin: "B000000001",
    productName: "Neck Firming Cream",
    productSlugs: ["neck_cream"],
    detailPageViews: 120,
    addToCarts: 30,
    purchases: 12,
    totalProductSales: 499.5,
    unitsSold: 14,
    ...overrides,
  };
}

function report(
  overrides: Partial<AttributionProductsReport> = {},
): AttributionProductsReport {
  return {
    query: {
      campaign: CAMPAIGN,
      since: "2026-07-22",
      until: "2026-07-24",
    },
    totals: {
      detailPageViews: 120,
      addToCarts: 30,
      purchases: 12,
      totalProductSales: 499.5,
      unitsSold: 14,
    },
    daily: [
      {
        date: "2026-07-22",
        detailPageViews: 60,
        addToCarts: 15,
        purchases: 6,
        totalProductSales: 249.75,
        unitsSold: 7,
      },
      {
        date: "2026-07-24",
        detailPageViews: 60,
        addToCarts: 15,
        purchases: 6,
        totalProductSales: 249.75,
        unitsSold: 7,
      },
    ],
    products: [
      productRow(),
      productRow({
        productAsin: "B000000002",
        productName: "Neck Cream Two Pack",
        detailPageViews: 20,
        addToCarts: 4,
        purchases: 2,
        totalProductSales: 120,
        unitsSold: 2,
      }),
      productRow({
        productAsin: "B000000003",
        productName:
          "A very long source-owned Amazon title for a hydrating body cream that remains readable across table layouts",
        productSlugs: [],
        detailPageViews: 0,
        addToCarts: 0,
        purchases: 0,
        totalProductSales: 0,
        unitsSold: 0,
      }),
    ],
    coverage: { isComplete: true, missingRanges: [] },
    freshness: {
      status: "current",
      lastSuccessfulAt: "2026-07-24T20:00:00.000Z",
    },
    sourceKind: "api",
    missingMetrics: [],
    currencyCode: "USD",
    marketplace: "AMAZON.COM",
    sourceTimezone: "America/Los_Angeles",
    ...overrides,
  };
}

function loaderData(
  overrides: Partial<AttributionProductsLoaderData> = {},
): AttributionProductsLoaderData {
  return {
    since: "2026-07-22",
    until: "2026-07-24",
    months: MONTHS_2026,
    selectedCampaign: CAMPAIGN,
    campaignOptions: [buildAttributionProductsCampaignOption(CAMPAIGN)],
    isCampaignListTruncated: false,
    report: report(),
    ...overrides,
  };
}

function LocationProbe() {
  const location = useLocation();
  return (
    <output aria-label="current location">
      {location.pathname}
      {location.search}
    </output>
  );
}

function renderRoute(data: AttributionProductsLoaderData): void {
  const router = createMemoryRouter(
    [
      {
        path: "/attribution/products",
        element: (
          <>
            <AttributionProductsRouteView loaderData={data} />
            <LocationProbe />
          </>
        ),
      },
      {
        path: "/attribution",
        element: <LocationProbe />,
      },
    ],
    { initialEntries: ["/attribution/products"] },
  );
  render(<RouterProvider router={router} />);
}

describe("Attribution Products report rendering", () => {
  it("renders all five measures, exact identities, long titles, and zero rows", () => {
    renderRoute(loaderData());

    const metricSummary = document.querySelector(
      '[data-metric-summary-count="5"]',
    );
    expect(metricSummary?.children).toHaveLength(5);

    expect(
      screen.getByRole("heading", { name: "Campaign product report" }),
    ).toBeTruthy();
    expect(screen.getAllByText("Detail-page views").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Add-to-carts").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Purchases").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Total product sales").length).toBeGreaterThan(
      0,
    );
    expect(screen.getAllByText("Units sold").length).toBeGreaterThan(0);
    expect(screen.getAllByText("$499.50").length).toBeGreaterThan(0);
    expect(screen.getByText("B000000001")).toBeTruthy();
    expect(screen.getByText("B000000002")).toBeTruthy();
    expect(
      screen.getByText(/A very long source-owned Amazon title/),
    ).toBeTruthy();
    expect(screen.getByText("Unmapped internal product")).toBeTruthy();
    expect(screen.getAllByText("$0.00").length).toBeGreaterThan(0);
  });

  it("searches and keyboard-sorts external product rows", async () => {
    const user = userEvent.setup();
    renderRoute(loaderData());

    const search = screen.getByRole("searchbox", {
      name: "Search attributed products",
    });
    await user.type(search, "B000000002");
    expect(screen.getByText("Neck Cream Two Pack")).toBeTruthy();
    expect(screen.queryByText("Neck Firming Cream")).toBeNull();

    await user.clear(search);
    const productSortButton = screen.getByRole("button", { name: "Product" });
    productSortButton.focus();
    await user.keyboard("{Enter}");
    const productHeader = productSortButton.closest("th");
    expect(productHeader?.getAttribute("aria-sort")).toBe("ascending");
    const rows = screen.getAllByRole("row");
    const firstProductRow: HTMLElement | undefined = rows[1];
    if (firstProductRow === undefined) {
      throw new Error("Expected a first attributed-product row.");
    }
    expect(within(firstProductRow).getByText(/A very long/)).toBeTruthy();
  });

  it("submits exact campaign identity and inclusive dates", () => {
    renderRoute(loaderData());

    const campaignSelect = screen.getByLabelText("Campaign");
    expect(campaignSelect).toHaveProperty(
      "value",
      encodeAttributionProductsCampaignKey(CAMPAIGN),
    );
    expect(screen.getByLabelText("From")).toHaveProperty("value", "2026-07-22");
    expect(screen.getByLabelText("To")).toHaveProperty("value", "2026-07-24");
  });

  it("predictively searches campaigns and auto-applies the selected result", async () => {
    const user = userEvent.setup();
    const secondCampaign: AttributionProductsCampaignIdentity = {
      advertiserName: "Second advertiser",
      campaignId: "BELLYCREAM_META_USA_20260601",
    };
    const secondKey = encodeAttributionProductsCampaignKey(secondCampaign);
    renderRoute(
      loaderData({
        campaignOptions: [
          buildAttributionProductsCampaignOption(CAMPAIGN),
          buildAttributionProductsCampaignOption(secondCampaign),
        ],
      }),
    );

    const search = screen.getByRole("combobox", {
      name: "Search campaigns",
    });
    await user.clear(screen.getByLabelText("To"));
    await user.type(screen.getByLabelText("To"), "2026-07-25");
    await user.type(search, "belly");
    await user.click(
      within(screen.getByRole("listbox")).getByRole("option", {
        name: /BELLYCREAM_META_USA_20260601.*Second advertiser/,
      }),
    );

    await waitFor(() => {
      const location: string =
        screen.getByLabelText("current location").textContent ?? "";
      expect(
        new URL(location, "https://example.test").searchParams.get("campaign"),
      ).toBe(secondKey);
      expect(
        new URL(location, "https://example.test").searchParams.get("to"),
      ).toBe("2026-07-24");
    });
  });

  it("auto-applies predetermined month changes", async () => {
    const user = userEvent.setup();
    renderRoute(
      loaderData({
        since: "2026-07-01",
        until: "2026-07-31",
        months: JULY_AND_AUGUST_2026,
        report: report({
          query: {
            campaign: CAMPAIGN,
            since: "2026-07-01",
            until: "2026-07-31",
          },
        }),
      }),
    );

    expect(screen.queryByRole("button", { name: "Apply" })).toBeNull();
    await user.selectOptions(screen.getByLabelText("Month"), "2026-08");

    await waitFor(() => {
      const location: string =
        screen.getByLabelText("current location").textContent ?? "";
      expect(location).toContain("range=month");
      expect(location).toContain("month=2026-08");
      expect(location).toContain("from=2026-08-01");
      expect(location).toContain("to=2026-08-31");
    });
  });

  it("auto-applies dropdown campaign and predetermined range changes", async () => {
    const user = userEvent.setup();
    const secondCampaign: AttributionProductsCampaignIdentity = {
      advertiserName: "Second advertiser",
      campaignId: "BELLYCREAM_META_USA_20260601",
    };
    const secondKey = encodeAttributionProductsCampaignKey(secondCampaign);
    renderRoute(
      loaderData({
        months: JULY_AND_AUGUST_2026,
        campaignOptions: [
          buildAttributionProductsCampaignOption(CAMPAIGN),
          buildAttributionProductsCampaignOption(secondCampaign),
        ],
      }),
    );

    await user.clear(screen.getByLabelText("To"));
    await user.type(screen.getByLabelText("To"), "2026-07-25");
    await user.selectOptions(screen.getByLabelText("Campaign"), secondKey);
    await waitFor(() => {
      const location: string =
        screen.getByLabelText("current location").textContent ?? "";
      expect(
        new URL(location, "https://example.test").searchParams.get("campaign"),
      ).toBe(secondKey);
      expect(
        new URL(location, "https://example.test").searchParams.get("to"),
      ).toBe("2026-07-24");
    });

    await user.selectOptions(screen.getByLabelText("Range"), "month");
    await waitFor(() => {
      const location: string =
        screen.getByLabelText("current location").textContent ?? "";
      expect(location).toContain("range=month");
      expect(location).toContain("month=2026-07");
      expect(location).toContain("from=2026-07-01");
      expect(location).toContain("to=2026-07-31");
    });
  });

  it("waits for an explicit apply when editing a custom range", async () => {
    const user = userEvent.setup();
    renderRoute(
      loaderData({
        since: "2026-07-01",
        until: "2026-07-31",
        months: JULY_AND_AUGUST_2026,
        report: report({
          query: {
            campaign: CAMPAIGN,
            since: "2026-07-01",
            until: "2026-07-31",
          },
        }),
      }),
    );

    await user.selectOptions(screen.getByLabelText("Range"), "custom");
    await user.clear(screen.getByLabelText("To"));
    await user.type(screen.getByLabelText("To"), "2026-07-24");

    expect(screen.getByLabelText("current location").textContent).toBe(
      "/attribution/products",
    );
    await user.click(screen.getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      expect(screen.getByLabelText("current location").textContent).toContain(
        "range=custom",
      );
      expect(screen.getByLabelText("current location").textContent).toContain(
        "to=2026-07-24",
      );
    });
  });

  it("keeps the selected campaign synchronized across advertiser collisions", async () => {
    const collidingCampaign: AttributionProductsCampaignIdentity = {
      advertiserName: "Second advertiser",
      campaignId: CAMPAIGN.campaignId,
    };
    const campaignOptions = [
      buildAttributionProductsCampaignOption(CAMPAIGN),
      buildAttributionProductsCampaignOption(collidingCampaign),
    ];
    const firstKey = encodeAttributionProductsCampaignKey(CAMPAIGN);
    const secondKey = encodeAttributionProductsCampaignKey(collidingCampaign);

    function CollisionHarness() {
      const location = useLocation();
      const selectedCampaign =
        new URLSearchParams(location.search).get("campaign") === secondKey
          ? collidingCampaign
          : CAMPAIGN;

      return (
        <AttributionProductsRouteView
          loaderData={loaderData({
            selectedCampaign,
            campaignOptions,
            report: report({
              query: {
                campaign: selectedCampaign,
                since: "2026-07-22",
                until: "2026-07-24",
              },
            }),
          })}
        />
      );
    }

    const router = createMemoryRouter(
      [
        {
          path: "/attribution/products",
          element: <CollisionHarness />,
        },
      ],
      {
        initialEntries: [
          `/attribution/products?campaign=${encodeURIComponent(firstKey)}`,
        ],
      },
    );
    render(<RouterProvider router={router} />);
    expect(screen.getByLabelText("Campaign")).toHaveProperty("value", firstKey);

    await router.navigate(
      `/attribution/products?campaign=${encodeURIComponent(secondKey)}`,
    );

    await waitFor(() => {
      expect(screen.getByLabelText("Campaign")).toHaveProperty(
        "value",
        secondKey,
      );
    });
  });

  it("renders incomplete, stale, loading, empty, and error states explicitly", () => {
    const incompleteReport = report({
      coverage: {
        isComplete: false,
        missingRanges: [{ since: "2026-07-23", until: "2026-07-24" }],
      },
      freshness: {
        status: "stale",
        lastSuccessfulAt: "2026-07-20T20:00:00.000Z",
      },
    });
    const { unmount } = render(
      <AttributionProductsReportView report={incompleteReport} isLoading />,
    );
    expect(
      screen.getByText(/Loading the selected Products report/),
    ).toBeTruthy();
    expect(screen.getByText(/Incomplete ingest coverage/)).toBeTruthy();
    expect(screen.getByText(/Source freshness needs attention/)).toBeTruthy();
    unmount();

    const emptyRender = render(
      <AttributionProductsReportView
        report={report({ products: [], daily: [] })}
        isLoading={false}
      />,
    );
    expect(screen.getByText("No product report data")).toBeTruthy();
    emptyRender.unmount();

    const router = createMemoryRouter(
      [
        {
          path: "/attribution/products",
          element: <AttributionProductsErrorState isBadRequest={false} />,
        },
      ],
      { initialEntries: ["/attribution/products"] },
    );
    render(<RouterProvider router={router} />);
    expect(
      screen.getByRole("alert", {
        name: "",
      }),
    ).toBeTruthy();
    expect(
      screen.getByText("The Products report could not be loaded"),
    ).toBeTruthy();
  });

  it("marks a manually imported campaign without raising a staleness warning", () => {
    const manualReport = report({
      sourceKind: "manual-csv",
      freshness: {
        status: "manual",
        lastSuccessfulAt: "2026-04-01T18:30:00.000Z",
      },
    });
    renderRoute(loaderData({ report: manualReport }));

    expect(screen.getByText("Manual import")).toBeTruthy();
    expect(
      screen.getByText(/Manually imported from an Amazon Campaign product/),
    ).toBeTruthy();
    expect(screen.queryByText(/Source freshness needs attention/)).toBeNull();
  });

  it("keeps the badge and the notice agreeing when a manual campaign has no recorded import", () => {
    renderRoute(
      loaderData({
        report: report({
          sourceKind: "manual-csv",
          freshness: { status: "missing", lastSuccessfulAt: null },
        }),
      }),
    );

    expect(screen.getByText("Manual import")).toBeTruthy();
    expect(
      screen.getByText(/Manually imported from an Amazon Campaign product/),
    ).toBeTruthy();
    expect(screen.queryByText(/Source freshness needs attention/)).toBeNull();
  });

  it("keeps the manual-import badge off an API campaign", () => {
    renderRoute(loaderData());

    expect(screen.queryByText("Manual import")).toBeNull();
  });

  it("shows unavailable units as a dash rather than a zero", () => {
    const unavailableReport = report({
      totals: {
        detailPageViews: 120,
        addToCarts: 30,
        purchases: 12,
        totalProductSales: 499.5,
        unitsSold: null,
      },
      daily: [
        {
          date: "2026-07-22",
          detailPageViews: 120,
          addToCarts: 30,
          purchases: 12,
          totalProductSales: 499.5,
          unitsSold: null,
        },
      ],
      products: [productRow({ unitsSold: null })],
      missingMetrics: ["unitsSold"],
    });
    render(
      <AttributionProductsReportView
        report={unavailableReport}
        isLoading={false}
      />,
    );

    expect(
      screen.getByText(/Units sold is unavailable for this report/),
    ).toBeTruthy();
    expect(screen.getAllByText("—").length).toBeGreaterThan(0);
  });

  it("keeps date selection available when the current window has no campaigns", () => {
    renderRoute(
      loaderData({
        selectedCampaign: null,
        campaignOptions: [],
        report: null,
      }),
    );

    expect(
      screen.getByText(/No Amazon Attribution PRODUCTS campaigns/),
    ).toBeTruthy();
    const applyButton = screen.getByRole("button", { name: "Apply" });
    if (!(applyButton instanceof HTMLButtonElement)) {
      throw new Error("Expected Apply to resolve to a button.");
    }
    expect(applyButton.disabled).toBe(false);
  });

  it("returns to the summary view with the selected date window", async () => {
    const user = userEvent.setup();
    renderRoute(loaderData());

    await user.click(screen.getByRole("tab", { name: "Summary" }));
    expect(screen.getByLabelText("current location").textContent).toContain(
      "/attribution?range=custom",
    );
    expect(screen.getByLabelText("current location").textContent).toContain(
      "from=2026-07-22",
    );
  });
});
