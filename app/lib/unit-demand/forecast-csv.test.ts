import { describe, expect, it } from "vitest";

import { parseUnitDemandForecastCsv } from "./forecast-csv";

describe("parseUnitDemandForecastCsv", () => {
  it("parses Excel-friendly headers, display values, dates, and quoted cells", () => {
    expect(
      parseUnitDemandForecastCsv(
        [
          "\uFEFFDate,Product,Sales Channel,Forecasted Units,Notes",
          '7/6/2026,"Neck Cream",Amazon,125,"Launch, week one"',
          "2026-07-07,eye_gel,,80,",
          "2026-07-08,Anti-Wrinkle Cream,,70,",
        ].join("\r\n"),
      ),
    ).toEqual({
      status: "success",
      rows: [
        {
          lineNumber: 2,
          draft: {
            date: "2026-07-06",
            productSlug: "neck_cream",
            salesChannelSlug: "amazon",
            forecastedUnits: 125,
          },
        },
        {
          lineNumber: 3,
          draft: {
            date: "2026-07-07",
            productSlug: "eye_gel",
            salesChannelSlug: "amazon",
            forecastedUnits: 80,
          },
        },
        {
          lineNumber: 4,
          draft: {
            date: "2026-07-08",
            productSlug: "antiwrinkle_cream",
            salesChannelSlug: "amazon",
            forecastedUnits: 70,
          },
        },
      ],
    });
  });

  it("accepts underscore aliases and ignores blank spreadsheet rows", () => {
    expect(
      parseUnitDemandForecastCsv(
        [
          "forecast_date,product_slug,forecasted_units",
          "",
          "2026-08-01,neck_cream,100",
          ",,",
        ].join("\n"),
      ),
    ).toMatchObject({
      status: "success",
      rows: [
        {
          lineNumber: 3,
          draft: {
            date: "2026-08-01",
            productSlug: "neck_cream",
            salesChannelSlug: "amazon",
            forecastedUnits: 100,
          },
        },
      ],
    });
  });

  it("reports every malformed row without returning partial drafts", () => {
    expect(
      parseUnitDemandForecastCsv(
        [
          "Date,Product,Forecasted Units",
          "2026-02-30,Neck Cream,10",
          "2026-07-06,,4.5",
        ].join("\n"),
      ),
    ).toEqual({
      status: "invalid",
      errors: [
        "CSV row 2: Date must be a valid YYYY-MM-DD or M/D/YYYY value.",
        "CSV row 3: Product is required.",
        "CSV row 3: Forecasted Units must be a whole number.",
      ],
    });
  });

  it("rejects duplicate forecast keys after normalization", () => {
    expect(
      parseUnitDemandForecastCsv(
        [
          "Date,Product,Forecasted Units",
          "2026-07-06,Neck Cream,100",
          "7/6/2026,neck_cream,120",
        ].join("\n"),
      ),
    ).toEqual({
      status: "invalid",
      errors: ["CSV row 3: duplicates the forecast key from row 2."],
    });
  });

  it("explains missing app forecast headers in unrelated exports", () => {
    expect(
      parseUnitDemandForecastCsv(
        "PO Date,Dept #,Retailers PO,Qty Ordered\n11/7/2025,037,123,12",
      ),
    ).toEqual({
      status: "invalid",
      errors: [
        "CSV header is missing Date. Download the template for the supported columns.",
        "CSV header is missing Product. Download the template for the supported columns.",
        "CSV header is missing Forecasted Units. Download the template for the supported columns.",
      ],
    });
  });

  it("rejects malformed quoting", () => {
    expect(
      parseUnitDemandForecastCsv(
        'Date,Product,Forecasted Units\n2026-07-06,"Neck Cream,100',
      ),
    ).toEqual({
      status: "invalid",
      errors: ["CSV row 2: a quoted value is missing its closing quote."],
    });
  });
});
