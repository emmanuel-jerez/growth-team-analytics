import { describe, expect, it } from "vitest";

import {
  AttributionProductsQueryError,
  buildAttributionProductsCoverage,
  buildAttributionProductsFreshness,
  buildAttributionProductsReport,
  decodeAttributionProductsCampaignKey,
  encodeAttributionProductsCampaignKey,
  validateAttributionProductsDateRange,
} from "./attribution-products-report";
import type {
  AttributionProductsDailyAggregateRow,
  AttributionProductsProductAggregateRow,
  AttributionProductsReportQuery,
} from "./attribution-products.types";

const QUERY: AttributionProductsReportQuery = {
  campaign: {
    advertiserName: "Beauty Co.",
    campaignId: "NECKCREAM_META_USA_20260203",
  },
  since: "2026-07-22",
  until: "2026-07-24",
};

function dailyRow(
  overrides: Partial<AttributionProductsDailyAggregateRow> = {},
): AttributionProductsDailyAggregateRow {
  return {
    date: "2026-07-22",
    detailPageViews: "10",
    addToCarts: "4",
    purchases: "2",
    totalProductSales: "19.99",
    unitsSold: "2",
    ...overrides,
  };
}

function productRow(
  overrides: Partial<AttributionProductsProductAggregateRow> = {},
): AttributionProductsProductAggregateRow {
  return {
    productAsin: "B000000001",
    productName: "Neck Firming Cream",
    productSlug: "neck_cream",
    latestDate: "2026-07-22",
    detailPageViews: "10",
    addToCarts: "4",
    purchases: "2",
    totalProductSales: "19.99",
    unitsSold: "2",
    ...overrides,
  };
}

describe("buildAttributionProductsReport", () => {
  it("derives totals, daily points, and external-product rows from both aggregate grains", () => {
    const longTitle: string = `Unmapped ${"hydrating ".repeat(18)}cream`;
    const report = buildAttributionProductsReport({
      query: QUERY,
      daily: [
        dailyRow(),
        dailyRow({
          date: "2026-07-23",
          detailPageViews: "6",
          addToCarts: "2",
          purchases: "1",
          totalProductSales: "30.01",
          unitsSold: "1",
        }),
        dailyRow({
          date: "2026-07-24",
          detailPageViews: "0",
          addToCarts: "0",
          purchases: "0",
          totalProductSales: "0.00",
          unitsSold: "0",
        }),
      ],
      products: [
        productRow({
          latestDate: "2026-07-23",
          detailPageViews: "11",
          addToCarts: "4",
          purchases: "2",
          totalProductSales: "20.00",
          unitsSold: "2",
        }),
        productRow({
          productAsin: "B000000002",
          productName: "Neck Cream Two Pack",
          productSlug: "neck_cream",
          latestDate: "2026-07-23",
          detailPageViews: "5",
          addToCarts: "2",
          purchases: "1",
          totalProductSales: "30.00",
          unitsSold: "1",
        }),
        productRow({
          productAsin: "B000000003",
          productName: longTitle,
          productSlug: null,
          latestDate: "2026-07-24",
          detailPageViews: "0",
          addToCarts: "0",
          purchases: "0",
          totalProductSales: "0.00",
          unitsSold: "0",
        }),
      ],
      ingestWindows: [{ windowStart: "2026-07-22", windowEnd: "2026-07-24" }],
      lastSuccessfulAt: new Date("2026-07-24T20:00:00.000Z"),
      now: new Date("2026-07-25T20:00:00.000Z"),
      sourceKind: "api",
    });

    expect(report.totals).toEqual({
      detailPageViews: 16,
      addToCarts: 6,
      purchases: 3,
      totalProductSales: 50,
      unitsSold: 3,
    });
    expect(report.daily).toEqual([
      {
        date: "2026-07-22",
        detailPageViews: 10,
        addToCarts: 4,
        purchases: 2,
        totalProductSales: 19.99,
        unitsSold: 2,
      },
      {
        date: "2026-07-23",
        detailPageViews: 6,
        addToCarts: 2,
        purchases: 1,
        totalProductSales: 30.01,
        unitsSold: 1,
      },
      {
        date: "2026-07-24",
        detailPageViews: 0,
        addToCarts: 0,
        purchases: 0,
        totalProductSales: 0,
        unitsSold: 0,
      },
    ]);
    expect(report.products).toHaveLength(3);
    expect(
      report.products.find((row) => row.productAsin === "B000000001"),
    ).toMatchObject({
      productAsin: "B000000001",
      productSlugs: ["neck_cream"],
      totalProductSales: 20,
    });
    expect(
      report.products.find((row) => row.productAsin === "B000000002"),
    ).toMatchObject({
      productAsin: "B000000002",
      productSlugs: ["neck_cream"],
    });
    expect(
      report.products.find((row) => row.productAsin === "B000000003"),
    ).toMatchObject({
      productAsin: "B000000003",
      productName: longTitle,
      productSlugs: [],
      totalProductSales: 0,
    });
    expect(report.coverage).toEqual({
      isComplete: true,
      missingRanges: [],
    });
    expect(report.freshness.status).toBe("current");
  });

  it("merges the same date and the same ASIN across both source tables", () => {
    const report = buildAttributionProductsReport({
      query: QUERY,
      daily: [
        dailyRow({ totalProductSales: "0.10", detailPageViews: "1" }),
        dailyRow({ totalProductSales: "0.20", detailPageViews: "2" }),
      ],
      products: [
        productRow({
          productSlug: "neck_cream",
          totalProductSales: "0.10",
          detailPageViews: "1",
        }),
        productRow({
          productSlug: "neck_cream_refill",
          totalProductSales: "0.20",
          detailPageViews: "2",
        }),
      ],
      ingestWindows: [],
      lastSuccessfulAt: null,
      now: new Date("2026-07-25T20:00:00.000Z"),
      sourceKind: "api",
    });

    // One daily point and one product row, and cents stay exact through the sum.
    expect(report.daily).toHaveLength(1);
    expect(report.totals.totalProductSales).toBe(0.3);
    expect(report.products).toHaveLength(1);
    expect(report.products[0]?.productSlugs).toEqual([
      "neck_cream",
      "neck_cream_refill",
    ]);
    expect(report.products[0]?.detailPageViews).toBe(3);
  });

  it("keeps units sold unavailable when a source report does not supply it", () => {
    const report = buildAttributionProductsReport({
      query: QUERY,
      daily: [dailyRow({ unitsSold: null })],
      products: [productRow({ unitsSold: null })],
      ingestWindows: [{ windowStart: "2026-07-22", windowEnd: "2026-07-24" }],
      lastSuccessfulAt: new Date("2026-07-24T20:00:00.000Z"),
      now: new Date("2026-07-25T20:00:00.000Z"),
      sourceKind: "api",
    });

    expect(report.totals.unitsSold).toBeNull();
    expect(report.daily[0]?.unitsSold).toBeNull();
    expect(report.products[0]?.unitsSold).toBeNull();
    expect(report.missingMetrics).toEqual(["unitsSold"]);
  });

  it("uses the latest source title without collapsing ASIN identity", () => {
    const report = buildAttributionProductsReport({
      query: QUERY,
      daily: [
        dailyRow({ date: "2026-07-22" }),
        dailyRow({ date: "2026-07-24" }),
      ],
      products: [
        productRow({ latestDate: "2026-07-22", productName: "Original title" }),
        productRow({
          latestDate: "2026-07-24",
          productName: "Updated source title",
        }),
      ],
      ingestWindows: [],
      lastSuccessfulAt: null,
      now: new Date("2026-07-25T20:00:00.000Z"),
      sourceKind: "api",
    });

    expect(report.products).toHaveLength(1);
    expect(report.products[0]?.productName).toBe("Updated source title");
  });

  it("breaks a same-day title tie the way the fact-row fold did", () => {
    const report = buildAttributionProductsReport({
      query: QUERY,
      daily: [
        dailyRow({
          detailPageViews: "20",
          addToCarts: "8",
          purchases: "4",
          totalProductSales: "39.98",
          unitsSold: "4",
        }),
      ],
      // Two groups the regrouping can now produce for one ASIN on one date:
      // the source renamed the product without changing the day, so neither
      // `latestDate` wins and the greater title decides.
      products: [
        productRow({ productName: "Neck Firming Cream" }),
        productRow({ productName: "Neck Firming Cream Plus" }),
      ],
      ingestWindows: [],
      lastSuccessfulAt: null,
      now: new Date("2026-07-25T20:00:00.000Z"),
      sourceKind: "api",
    });

    expect(report.products).toHaveLength(1);
    expect(report.products[0]?.productName).toBe("Neck Firming Cream Plus");
  });

  it("picks the same title whichever order the tied groups arrive in", () => {
    const titleFor = (
      products: ReadonlyArray<AttributionProductsProductAggregateRow>,
    ): string | undefined =>
      buildAttributionProductsReport({
        query: QUERY,
        daily: [
          dailyRow({
            detailPageViews: "20",
            addToCarts: "8",
            purchases: "4",
            totalProductSales: "39.98",
            unitsSold: "4",
          }),
        ],
        products,
        ingestWindows: [],
        lastSuccessfulAt: null,
        now: new Date("2026-07-25T20:00:00.000Z"),
        sourceKind: "api",
      }).products[0]?.productName;

    const ascending = [
      productRow({ productName: "Neck Firming Cream" }),
      productRow({ productName: "Neck Firming Cream Plus" }),
    ];

    // Aggregate queries carry no ORDER BY, so the merge must not depend on one.
    expect(titleFor(ascending)).toBe("Neck Firming Cream Plus");
    expect(titleFor([...ascending].reverse())).toBe("Neck Firming Cream Plus");
  });

  it("fails closed when a query result escapes the requested bounds", () => {
    expect(() =>
      buildAttributionProductsReport({
        query: QUERY,
        daily: [dailyRow({ date: "2026-07-25" })],
        products: [productRow({ latestDate: "2026-07-25" })],
        ingestWindows: [],
        lastSuccessfulAt: null,
        now: new Date("2026-07-25T20:00:00.000Z"),
        sourceKind: "api",
      }),
    ).toThrow(/outside the requested report window/);
  });

  it("fails closed when the two aggregate grains do not add up", () => {
    expect(() =>
      buildAttributionProductsReport({
        query: QUERY,
        daily: [dailyRow({ purchases: "2" })],
        products: [productRow({ purchases: "3" })],
        ingestWindows: [],
        lastSuccessfulAt: null,
        now: new Date("2026-07-25T20:00:00.000Z"),
        sourceKind: "api",
      }),
    ).toThrow(/daily and per-product totals disagree/);
  });

  it("rejects an aggregate sum that is not an exact non-negative integer", () => {
    expect(() =>
      buildAttributionProductsReport({
        query: QUERY,
        daily: [dailyRow({ purchases: "2.5" })],
        products: [productRow()],
        ingestWindows: [],
        lastSuccessfulAt: null,
        now: new Date("2026-07-25T20:00:00.000Z"),
        sourceKind: "api",
      }),
    ).toThrow(/Invalid aggregated Attribution PRODUCTS purchases/);
  });
});

describe("report query and state helpers", () => {
  it("round-trips exact advertiser and campaign identity", () => {
    const campaign = {
      advertiserName: "Beauty Co. US",
      campaignId: "NECKCREAM_META_USA_20260203",
    };
    expect(
      decodeAttributionProductsCampaignKey(
        encodeAttributionProductsCampaignKey(campaign),
      ),
    ).toEqual(campaign);
  });

  it("rejects malformed campaign state and report windows over one year", () => {
    expect(() =>
      decodeAttributionProductsCampaignKey('{"campaign":"wrong shape"}'),
    ).toThrow(AttributionProductsQueryError);
    expect(() =>
      validateAttributionProductsDateRange("2025-01-01", "2026-01-02"),
    ).toThrow(/366 days or fewer/);
  });

  it("merges ingest windows and reports bounded gaps", () => {
    expect(
      buildAttributionProductsCoverage("2026-07-01", "2026-07-07", [
        { windowStart: "2026-06-28", windowEnd: "2026-07-02" },
        { windowStart: "2026-07-05", windowEnd: "2026-07-06" },
      ]),
    ).toEqual({
      isComplete: false,
      missingRanges: [
        { since: "2026-07-03", until: "2026-07-04" },
        { since: "2026-07-07", until: "2026-07-07" },
      ],
    });
  });

  it("classifies stale and missing source runs explicitly", () => {
    expect(
      buildAttributionProductsFreshness(
        new Date("2026-07-20T00:00:00.000Z"),
        new Date("2026-07-23T00:00:00.001Z"),
        "api",
      ).status,
    ).toBe("stale");
    expect(
      buildAttributionProductsFreshness(
        null,
        new Date("2026-07-23T00:00:00.000Z"),
        "api",
      ),
    ).toEqual({ status: "missing", lastSuccessfulAt: null });
  });

  it("never ages a manual import into a staleness warning", () => {
    expect(
      buildAttributionProductsFreshness(
        new Date("2026-01-01T00:00:00.000Z"),
        new Date("2027-01-01T00:00:00.000Z"),
        "manual-csv",
      ),
    ).toEqual({
      status: "manual",
      lastSuccessfulAt: "2026-01-01T00:00:00.000Z",
    });
  });

  it("still reports a manual campaign with no recorded import as missing", () => {
    expect(
      buildAttributionProductsFreshness(
        null,
        new Date("2026-07-23T00:00:00.000Z"),
        "manual-csv",
      ),
    ).toEqual({ status: "missing", lastSuccessfulAt: null });
  });

  it("carries the source kind onto the report it builds", () => {
    const report = buildAttributionProductsReport({
      query: QUERY,
      daily: [dailyRow()],
      products: [productRow()],
      ingestWindows: [{ windowStart: "2026-07-22", windowEnd: "2026-07-24" }],
      lastSuccessfulAt: new Date("2026-04-01T00:00:00.000Z"),
      now: new Date("2026-07-25T20:00:00.000Z"),
      sourceKind: "manual-csv",
    });

    expect(report.sourceKind).toBe("manual-csv");
    expect(report.freshness.status).toBe("manual");
  });
});
