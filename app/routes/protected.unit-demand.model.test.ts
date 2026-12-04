import { describe, expect, it } from "vitest";

import {
  buildUnitDemandDashboardRows,
  resolveUnitDemandDashboardScope,
  summarizeUnitDemandRows,
  UNIT_DEMAND_PRODUCT_OPTIONS,
} from "./protected.unit-demand.model";

describe("unit demand dashboard model", () => {
  it("offers seeded sellable products and excludes audience segments", () => {
    expect(UNIT_DEMAND_PRODUCT_OPTIONS).toEqual([
      { value: "neck_cream", label: "Neck Cream" },
      { value: "belly_cream", label: "Belly Cream" },
      { value: "arm_cream", label: "Arm Cream" },
      { value: "eye_gel", label: "Eye Gel" },
      { value: "neck_2_pack", label: "Neck 2 Pack" },
      { value: "sculpting_duo", label: "Sculpting Duo" },
      { value: "butt_cream", label: "Butt Cream" },
      { value: "antiwrinkle_cream", label: "Anti-Wrinkle Cream" },
      { value: "confidence_kit", label: "Confidence Kit" },
    ]);
  });

  it("builds the current-month scope by default", () => {
    const scope = resolveUnitDemandDashboardScope(
      new URLSearchParams("product=eye_gel"),
      new Date("2026-06-24T12:00:00.000Z"),
    );

    expect(scope.filters).toEqual({
      range: "month",
      month: "2026-06",
      fromDate: "2026-06-01",
      toDate: "2026-06-30",
      product: "eye_gel",
    });
    expect(scope.productSlugs).toEqual(["eye_gel"]);
    expect(scope.months.at(-1)?.value).toBe("2026-12");
    expect(scope.fromDate).toBe("2026-06-01");
    expect(scope.toDate).toBe("2026-06-30");
    expect(scope.dates).toHaveLength(30);
  });

  it("keeps the full-year scope available when selected explicitly", () => {
    const scope = resolveUnitDemandDashboardScope(
      new URLSearchParams("range=all&product=eye_gel"),
      new Date("2026-06-24T12:00:00.000Z"),
    );

    expect(scope.filters.range).toBe("all");
    expect(scope.fromDate).toBe("2026-01-01");
    expect(scope.toDate).toBe("2026-12-31");
    expect(scope.dates).toHaveLength(365);
  });

  it("builds month and custom daily scopes from filters", () => {
    const monthScope = resolveUnitDemandDashboardScope(
      new URLSearchParams("range=month&month=2026-07&product=eye_gel"),
      new Date("2026-06-24T12:00:00.000Z"),
    );
    const customScope = resolveUnitDemandDashboardScope(
      new URLSearchParams(
        "range=custom&from=2026-07-05&to=2026-07-07&product=neck_cream",
      ),
      new Date("2026-06-24T12:00:00.000Z"),
    );

    expect(monthScope.fromDate).toBe("2026-07-01");
    expect(monthScope.toDate).toBe("2026-07-31");
    expect(monthScope.filters.month).toBe("2026-07");
    expect(monthScope.dates.at(0)).toBe("2026-07-01");
    expect(monthScope.dates.at(-1)).toBe("2026-07-31");
    expect(customScope.filters).toMatchObject({
      range: "custom",
      month: "2026-06",
      fromDate: "2026-07-05",
      toDate: "2026-07-07",
      product: "neck_cream",
    });
    expect(customScope.dates).toEqual([
      "2026-07-05",
      "2026-07-06",
      "2026-07-07",
    ]);
  });

  it("keeps editable empty daily rows visible when no forecast exists", () => {
    const rows = buildUnitDemandDashboardRows({
      dates: ["2026-07-06"],
      productOptions: TEST_PRODUCT_OPTIONS,
      forecasts: [
        {
          date: "2026-07-06",
          productSlug: "neck_cream",
          salesChannelSlug: "amazon",
          forecastedUnits: 100,
        },
      ],
      actuals: [
        {
          date: "2026-07-06",
          productSlug: "neck_cream",
          salesChannelSlug: "amazon",
          unitsSold: 42,
        },
        {
          date: "2026-07-06",
          productSlug: "eye_gel",
          salesChannelSlug: "amazon",
          unitsSold: 12,
        },
      ],
    });

    expect(rows).toMatchObject([
      {
        date: "2026-07-06",
        productSlug: "neck_cream",
        forecastedUnits: 100,
        actualUnitsSold: 42,
        hasActualUnitsSold: true,
        varianceUnits: -58,
        hasForecast: true,
      },
      {
        date: "2026-07-06",
        productSlug: "eye_gel",
        forecastedUnits: null,
        actualUnitsSold: 12,
        hasActualUnitsSold: true,
        varianceUnits: null,
        hasForecast: false,
      },
    ]);
  });

  it("summarizes forecasts, actuals, variance, and missing daily entries", () => {
    const rows = buildUnitDemandDashboardRows({
      dates: ["2026-07-06", "2026-07-07"],
      productOptions: TEST_PRODUCT_OPTIONS,
      forecasts: [
        {
          date: "2026-07-06",
          productSlug: "neck_cream",
          salesChannelSlug: "amazon",
          forecastedUnits: 100,
        },
      ],
      actuals: [
        {
          date: "2026-07-06",
          productSlug: "neck_cream",
          salesChannelSlug: "amazon",
          unitsSold: 125,
        },
        {
          date: "2026-07-06",
          productSlug: "eye_gel",
          salesChannelSlug: "amazon",
          unitsSold: 20,
        },
      ],
    });

    expect(summarizeUnitDemandRows(rows)).toMatchObject({
      dateCount: 2,
      productCount: 2,
      rowCount: 4,
      forecastedUnits: 100,
      actualUnitsSold: 145,
      varianceUnits: 25,
      missingForecastCount: 3,
    });
  });

  it("distinguishes generated no-actual rows from sourced zero actuals", () => {
    const rows = buildUnitDemandDashboardRows({
      dates: ["2026-07-06", "2026-07-07"],
      productOptions: UNIT_DEMAND_PRODUCT_OPTIONS.slice(0, 1),
      forecasts: [],
      actuals: [
        {
          date: "2026-07-06",
          productSlug: "neck_cream",
          salesChannelSlug: "amazon",
          unitsSold: 0,
        },
      ],
    });

    expect(rows).toMatchObject([
      {
        date: "2026-07-06",
        actualUnitsSold: 0,
        hasActualUnitsSold: true,
      },
      {
        date: "2026-07-07",
        actualUnitsSold: 0,
        hasActualUnitsSold: false,
      },
    ]);
  });
});

const TEST_PRODUCT_OPTIONS = UNIT_DEMAND_PRODUCT_OPTIONS.filter((product) =>
  ["neck_cream", "eye_gel"].includes(product.value),
);
