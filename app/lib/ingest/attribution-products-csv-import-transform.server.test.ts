import { describe, expect, it } from "vitest";

import { transformAttributionProductsCsv } from "./attribution-products-csv-import-transform.server";

const CONTEXT = {
  advertiserName: "Beauty Co. (CSV import)",
  campaignId: "Arm Cream Meta",
  sourceFileName: "arm-cream.csv",
};

const HEADER =
  "Date,Product,SKU/ASIN,Total DPV,Total ATC,Total Purchases,Total Product Sales";

describe("transformAttributionProductsCsv", () => {
  it("parses quoted titles, comma-formatted metrics, dollar sales, and zero-sales dashes", () => {
    const result = transformAttributionProductsCsv(
      `${HEADER}\n2026-04-01,"Firming, ""Lift"" Cream",B000000001,"5,606",730,107,"$4,058.9"\n2026-04-02,Other Cream,B000000002,0,0,0,-\n`,
      CONTEXT,
    );

    expect(result).toEqual({
      duplicatesCollapsed: 0,
      rows: [
        {
          ...CONTEXT,
          date: "2026-04-01",
          productAsin: "B000000001",
          productName: 'Firming, "Lift" Cream',
          productSlug: null,
          detailPageViews: 5606,
          addToCarts: 730,
          purchases: 107,
          unitsSold: null,
          totalProductSales: "4058.90",
          marketplace: "AMAZON.COM",
          currencyCode: "USD",
          sourceTimezone: "America/Los_Angeles",
        },
        {
          ...CONTEXT,
          date: "2026-04-02",
          productAsin: "B000000002",
          productName: "Other Cream",
          productSlug: null,
          detailPageViews: 0,
          addToCarts: 0,
          purchases: 0,
          unitsSold: null,
          totalProductSales: "0.00",
          marketplace: "AMAZON.COM",
          currencyCode: "USD",
          sourceTimezone: "America/Los_Angeles",
        },
      ],
    });
  });

  it("keeps only CSV fact context when given wider CLI input", () => {
    const cliInput = {
      ...CONTEXT,
      filePath: "/tmp/arm-cream.csv",
      window: { since: "2026-04-01", until: "2026-07-30" },
    };
    const result = transformAttributionProductsCsv(
      `${HEADER}\n2026-04-01,Cream,B000000001,1,2,3,$4.00\n`,
      cliInput,
    );

    expect(result.rows[0]).not.toHaveProperty("filePath");
    expect(result.rows[0]).not.toHaveProperty("window");
  });

  it("collapses exact duplicate date-ASIN rows but rejects conflicting ones", () => {
    const row = "2026-04-01,Cream,B000000001,1,2,3,$4.00";
    expect(
      transformAttributionProductsCsv(`${HEADER}\n${row}\n${row}\n`, CONTEXT),
    ).toMatchObject({ duplicatesCollapsed: 1, rows: [expect.any(Object)] });

    expect(() =>
      transformAttributionProductsCsv(
        `${HEADER}\n${row}\n2026-04-01,Cream,B000000001,2,2,3,$4.00\n`,
        CONTEXT,
      ),
    ).toThrow(/conflicts with a previous row/);
  });

  it("fails closed for an unexpected header, malformed count, or malformed money", () => {
    expect(() =>
      transformAttributionProductsCsv(
        `Date,Product,ASIN,Total DPV,Total ATC,Total Purchases,Total Product Sales\n`,
        CONTEXT,
      ),
    ).toThrow(/header must be exactly/);
    expect(() =>
      transformAttributionProductsCsv(
        `${HEADER}\n2026-04-01,Cream,B000000001,-,0,0,$0.00\n`,
        CONTEXT,
      ),
    ).toThrow(/invalid Total DPV/);
    expect(() =>
      transformAttributionProductsCsv(
        `${HEADER}\n2026-04-01,Cream,B000000001,0,0,0,4.00\n`,
        CONTEXT,
      ),
    ).toThrow(/invalid Total Product Sales/);
  });
});
