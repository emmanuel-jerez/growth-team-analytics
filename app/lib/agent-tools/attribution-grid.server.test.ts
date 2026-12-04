import { describe, expect, it } from "vitest";

import {
  ATTRIBUTION_GRID_MAX_CELLS,
  buildAttributionGridSlice,
  type AdSpendCellRow,
  type AttributionRevenueCellRow,
} from "./attribution-grid.server";

const RANGE = { since: "2026-07-01", until: "2026-07-07", days: 7 };

describe("buildAttributionGridSlice", () => {
  it("merges revenue and spend per cell and computes BRB-inclusive ROAS", () => {
    const slice = buildAttributionGridSlice(
      RANGE,
      [
        {
          channelSlug: "meta",
          countryCode: "USA",
          productSlug: "neck_cream",
          revenueWithBrb: "500.00",
          clickThroughs: "40",
          purchases: "10",
        },
      ],
      [
        {
          channelSlug: "meta",
          countryCode: "USA",
          productSlug: "neck_cream",
          adSpend: "250.00",
        },
      ],
    );

    expect(slice.cells).toEqual([
      {
        channelSlug: "meta",
        countryCode: "USA",
        productSlug: "neck_cream",
        adSpend: 250,
        revenueWithBrb: 500,
        clickThroughs: 40,
        purchases: 10,
        roas: 2,
      },
    ]);
    expect(slice.truncated).toBe(false);
  });

  it("reports zero ROAS for spend-only cells and null ROAS without spend", () => {
    const slice = buildAttributionGridSlice(
      RANGE,
      [
        {
          channelSlug: "tiktok",
          countryCode: "USA",
          productSlug: "eye_gel",
          revenueWithBrb: "80.00",
          clickThroughs: "5",
          purchases: "1",
        },
      ],
      [
        {
          channelSlug: "meta",
          countryCode: "CAN",
          productSlug: "belly_cream",
          adSpend: "120.00",
        },
      ],
    );

    const spendOnly = slice.cells.find((c) => c.channelSlug === "meta");
    const revenueOnly = slice.cells.find((c) => c.channelSlug === "tiktok");
    expect(spendOnly).toMatchObject({
      adSpend: 120,
      revenueWithBrb: 0,
      roas: 0,
    });
    expect(revenueOnly).toMatchObject({
      adSpend: null,
      revenueWithBrb: 80,
      roas: null,
    });
  });

  it("skips revenue rows with unparsed reporting dimensions", () => {
    const slice = buildAttributionGridSlice(
      RANGE,
      [
        {
          channelSlug: null,
          countryCode: "USA",
          productSlug: "neck_cream",
          revenueWithBrb: "100.00",
          clickThroughs: "1",
          purchases: "1",
        },
      ],
      [],
    );

    expect(slice.cells).toEqual([]);
  });

  it("bounds the cell list and flags truncation", () => {
    const revenueRows: AttributionRevenueCellRow[] = [];
    for (let i = 0; i < ATTRIBUTION_GRID_MAX_CELLS + 5; i += 1) {
      revenueRows.push({
        channelSlug: "meta",
        countryCode: "USA",
        productSlug: `product_${String(i).padStart(4, "0")}`,
        revenueWithBrb: "1.00",
        clickThroughs: "1",
        purchases: "0",
      });
    }
    const spendRows: AdSpendCellRow[] = [];

    const slice = buildAttributionGridSlice(RANGE, revenueRows, spendRows);

    expect(slice.cells).toHaveLength(ATTRIBUTION_GRID_MAX_CELLS);
    expect(slice.truncated).toBe(true);
  });
});
