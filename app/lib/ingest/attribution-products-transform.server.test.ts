import { describe, expect, it } from "vitest";
import type { AttributionReportRow } from "./attribution-client.types";
import { transformAttributionProductsRows } from "./attribution-products-transform.server";

function makePromotedRow(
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
    attributedSales14d: "39.989999999999995",
    brandHaloDetailPageViewsClicks14d: "0",
    brandHaloAttributedAddToCartClicks14d: "0",
    brandHaloAttributedPurchases14d: "0",
    brandHaloUnitsSold14d: "0",
    brandHaloAttributedSales14d: "0",
    ...overrides,
  };
}

function makeBrandHaloRow(
  overrides: Partial<AttributionReportRow> = {},
): AttributionReportRow {
  return makePromotedRow({
    productAsin: "B0TEST0002",
    productConversionType: "Brand Halo",
    productName: "Synthetic Halo Product",
    attributedDetailPageViewsClicks14d: "0",
    attributedAddToCartClicks14d: "0",
    attributedPurchases14d: "0",
    unitsSold14d: "0",
    attributedSales14d: "0",
    brandHaloDetailPageViewsClicks14d: "9",
    brandHaloAttributedAddToCartClicks14d: "5",
    brandHaloAttributedPurchases14d: "2",
    brandHaloUnitsSold14d: "3",
    brandHaloAttributedSales14d: "22.759999999999998",
    ...overrides,
  });
}

describe("transformAttributionProductsRows", () => {
  it("routes Promoted and Brand Halo metric families into the same five stored measures", () => {
    const result = transformAttributionProductsRows([
      makePromotedRow(),
      makeBrandHaloRow(),
    ]);

    expect(result.duplicatesCollapsed).toBe(0);
    expect(result.rows).toHaveLength(2);
    expect(
      result.rows.find((row) => row.productConversionType === "brand_halo"),
    ).toMatchObject({
      productConversionType: "brand_halo",
      productAsin: "B0TEST0002",
      detailPageViews: 9,
      addToCarts: 5,
      purchases: 2,
      unitsSold: 3,
      totalProductSales: "22.76",
      productSlug: null,
      currencyCode: "USD",
      sourceTimezone: "America/Los_Angeles",
    });
    expect(
      result.rows.find((row) => row.productConversionType === "promoted"),
    ).toMatchObject({
      productConversionType: "promoted",
      productAsin: "B0TEST0001",
      detailPageViews: 12,
      addToCarts: 7,
      purchases: 3,
      unitsSold: 4,
      totalProductSales: "39.99",
    });
  });

  it("collapses exact duplicate rows from repeated pages", () => {
    const row = makePromotedRow();
    const result = transformAttributionProductsRows([row, { ...row }]);
    expect(result.rows).toHaveLength(1);
    expect(result.duplicatesCollapsed).toBe(1);
  });

  it("rejects conflicting duplicate natural keys", () => {
    expect(() =>
      transformAttributionProductsRows([
        makePromotedRow(),
        makePromotedRow({ attributedPurchases14d: "4" }),
      ]),
    ).toThrow(/conflicting rows/);
  });

  it("accepts an empty report", () => {
    expect(transformAttributionProductsRows([])).toEqual({
      rows: [],
      duplicatesCollapsed: 0,
    });
  });

  it.each([
    ["missing ASIN", { productAsin: undefined }],
    ["missing title", { productName: undefined }],
    ["omitted metric", { unitsSold14d: undefined }],
    ["null metric", { attributedPurchases14d: null }],
  ])("rejects %s", (_label, overrides) => {
    expect(() =>
      transformAttributionProductsRows([makePromotedRow(overrides)]),
    ).toThrow(/failed validation/);
  });

  it.each([
    ["negative count", { attributedPurchases14d: "-1" }],
    ["fractional count", { attributedPurchases14d: "1.5" }],
    ["unsafe count", { attributedPurchases14d: "9007199254740992" }],
    ["negative money", { attributedSales14d: "-1.00" }],
    ["malformed money", { attributedSales14d: "USD 1.00" }],
  ])("rejects %s", (_label, overrides) => {
    expect(() =>
      transformAttributionProductsRows([makePromotedRow(overrides)]),
    ).toThrow(/Attribution PRODUCTS/);
  });

  it("rejects a marketplace outside the verified US profile", () => {
    expect(() =>
      transformAttributionProductsRows([
        makePromotedRow({ marketplace: "AMAZON.CA" }),
      ]),
    ).toThrow(/failed validation/);
  });

  it("rejects rows that populate the other conversion type's metrics", () => {
    expect(() =>
      transformAttributionProductsRows([
        makePromotedRow({ brandHaloAttributedSales14d: "1.00" }),
      ]),
    ).toThrow(/populated Brand Halo metrics/);
    expect(() =>
      transformAttributionProductsRows([
        makeBrandHaloRow({ attributedPurchases14d: "1" }),
      ]),
    ).toThrow(/populated Promoted metrics/);
  });

  it("rejects impossible calendar dates", () => {
    expect(() =>
      transformAttributionProductsRows([makePromotedRow({ date: "20260230" })]),
    ).toThrow(/real calendar date/);
  });
});
