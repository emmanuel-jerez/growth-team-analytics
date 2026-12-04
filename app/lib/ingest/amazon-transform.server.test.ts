import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  toDailyAmazonAsinRevenueRowsFromDataKiosk,
  toDailyAmazonAsinRevenueRows,
  toDailySummaryRevenueRows,
  toDailySummaryRevenueRowsFromDataKiosk,
} from "./amazon-transform.server";
import { US_MARKETPLACE_ID } from "./amazon-transform.types";
import type { SalesAndTrafficReportForTransform } from "./amazon-transform.types";

const FIXTURE_PATH = resolve(
  __dirname,
  "__fixtures__/amazon-sales-and-traffic-2026-01-us.json",
);

/**
 * Parse the committed slim fixture through Zod so the test gets a
 * typed view without `as` assertions. The fixture contains an
 * informational `_comment` field that we ignore via passthrough.
 */
const moneySchema = z.object({
  amount: z.number(),
  currencyCode: z.string(),
});

const fixtureSchema = z
  .object({
    salesAndTrafficByDate: z.array(
      z.object({
        date: z.string(),
        salesByDate: z
          .object({
            orderedProductSales: moneySchema.optional(),
            orderedProductSalesB2B: moneySchema.optional(),
          })
          .optional(),
      }),
    ),
    salesAndTrafficByAsin: z
      .array(
        z.object({
          childAsin: z.string().optional(),
          salesByAsin: z
            .object({
              orderedProductSales: moneySchema.optional(),
              orderedProductSalesB2B: moneySchema.optional(),
              unitsOrdered: z.number().optional(),
              unitsOrderedB2B: z.number().optional(),
            })
            .optional(),
        }),
      )
      .optional(),
  })
  .passthrough();

function loadFixture(): SalesAndTrafficReportForTransform {
  const raw: unknown = JSON.parse(readFileSync(FIXTURE_PATH, "utf8"));
  return fixtureSchema.parse(raw);
}

/**
 * Documented total of the committed fixture (US marketplace,
 * Jan 2026, B2C + B2B summed across all 31 calendar days). Computed
 * from the fixture itself when it was generated; if the fixture is
 * regenerated the numerator on the right-hand side must be updated
 * to match.
 */
const FIXTURE_TOTAL_USD = 2_623_901.9;

describe("toDailySummaryRevenueRows", () => {
  it("returns one row per calendar day in the fixture", () => {
    const fixture = loadFixture();
    const rows = toDailySummaryRevenueRows(fixture, {
      expectedMarketplaceId: US_MARKETPLACE_ID,
    });
    expect(rows).toHaveLength(31);
  });

  it("formats every total as numeric(12, 2)-shaped USD", () => {
    const fixture = loadFixture();
    const rows = toDailySummaryRevenueRows(fixture, {
      expectedMarketplaceId: US_MARKETPLACE_ID,
    });
    for (const row of rows) {
      expect(row.totalAmazonRevenue).toMatch(/^\d+\.\d{2}$/);
      expect(row.currencyCode).toBe("USD");
    }
  });

  it("sums B2C + B2B to the fixture's documented total", () => {
    const fixture = loadFixture();
    const rows = toDailySummaryRevenueRows(fixture, {
      expectedMarketplaceId: US_MARKETPLACE_ID,
    });
    const sum = rows.reduce(
      (acc, row) => acc + Number.parseFloat(row.totalAmazonRevenue),
      0,
    );
    expect(Math.round(sum * 100) / 100).toBe(FIXTURE_TOTAL_USD);
  });

  it("returns rows sorted ascending by date", () => {
    const fixture = loadFixture();
    const rows = toDailySummaryRevenueRows(fixture, {
      expectedMarketplaceId: US_MARKETPLACE_ID,
    });
    const dates = rows.map((row) => row.date);
    const sorted = [...dates].sort();
    expect(dates).toEqual(sorted);
  });

  it("returns an empty array when the report has no daily rows", () => {
    expect(
      toDailySummaryRevenueRows(
        { salesAndTrafficByDate: [] },
        { expectedMarketplaceId: US_MARKETPLACE_ID },
      ),
    ).toEqual([]);
    expect(
      toDailySummaryRevenueRows(
        {},
        { expectedMarketplaceId: US_MARKETPLACE_ID },
      ),
    ).toEqual([]);
  });

  it("throws when a row's currency is not USD, naming the offending date", () => {
    const fixture = loadFixture();
    const days = fixture.salesAndTrafficByDate ?? [];
    const firstDay = days[0];
    if (firstDay === undefined) {
      throw new Error("fixture must have at least one day for this test");
    }
    const mutated: SalesAndTrafficReportForTransform = {
      salesAndTrafficByDate: [
        {
          ...firstDay,
          salesByDate: {
            ...(firstDay.salesByDate ?? {}),
            orderedProductSales: { amount: 100, currencyCode: "CAD" },
          },
        },
        ...days.slice(1),
      ],
    };
    expect(() =>
      toDailySummaryRevenueRows(mutated, {
        expectedMarketplaceId: US_MARKETPLACE_ID,
      }),
    ).toThrow(/2026-01-01.*CAD/);
  });

  it("also rejects a non-USD currency on the B2B field", () => {
    const fixture = loadFixture();
    const days = fixture.salesAndTrafficByDate ?? [];
    const firstDay = days[0];
    if (firstDay === undefined) {
      throw new Error("fixture must have at least one day for this test");
    }
    const mutated: SalesAndTrafficReportForTransform = {
      salesAndTrafficByDate: [
        {
          ...firstDay,
          salesByDate: {
            ...(firstDay.salesByDate ?? {}),
            orderedProductSalesB2B: { amount: 1, currencyCode: "CAD" },
          },
        },
      ],
    };
    expect(() =>
      toDailySummaryRevenueRows(mutated, {
        expectedMarketplaceId: US_MARKETPLACE_ID,
      }),
    ).toThrow(/orderedProductSalesB2B.*CAD/);
  });
});

describe("toDailyAmazonAsinRevenueRows", () => {
  it("returns child-ASIN revenue rows for a single report date", () => {
    const rows = toDailyAmazonAsinRevenueRows(
      {
        salesAndTrafficByAsin: [
          {
            childAsin: "B000000002",
            salesByAsin: {
              orderedProductSales: { amount: 75.5, currencyCode: "USD" },
              unitsOrdered: 3,
            },
          },
          {
            childAsin: "B000000001",
            salesByAsin: {
              orderedProductSales: { amount: 100, currencyCode: "USD" },
              orderedProductSalesB2B: { amount: 25.25, currencyCode: "USD" },
              unitsOrdered: 4,
              unitsOrderedB2B: 1,
            },
          },
        ],
      },
      { expectedMarketplaceId: US_MARKETPLACE_ID, date: "2026-01-15" },
    );

    expect(rows).toEqual([
      {
        date: "2026-01-15",
        childAsin: "B000000001",
        revenue: "125.25",
        unitsSold: 5,
        currencyCode: "USD",
      },
      {
        date: "2026-01-15",
        childAsin: "B000000002",
        revenue: "75.50",
        unitsSold: 3,
        currencyCode: "USD",
      },
    ]);
  });

  it("ignores ASIN rows without a child ASIN", () => {
    const rows = toDailyAmazonAsinRevenueRows(
      {
        salesAndTrafficByAsin: [
          {
            salesByAsin: {
              orderedProductSales: { amount: 100, currencyCode: "USD" },
            },
          },
        ],
      },
      { expectedMarketplaceId: US_MARKETPLACE_ID, date: "2026-01-15" },
    );

    expect(rows).toEqual([]);
  });

  it("throws when an ASIN row's currency is not USD", () => {
    expect(() =>
      toDailyAmazonAsinRevenueRows(
        {
          salesAndTrafficByAsin: [
            {
              childAsin: "B000000001",
              salesByAsin: {
                orderedProductSales: { amount: 100, currencyCode: "CAD" },
              },
            },
          ],
        },
        { expectedMarketplaceId: US_MARKETPLACE_ID, date: "2026-01-15" },
      ),
    ).toThrow(/B000000001.*CAD/);
  });
});

describe("toDailyAmazonAsinRevenueRowsFromDataKiosk", () => {
  it("returns child-ASIN revenue rows across multiple dates", () => {
    const rows = toDailyAmazonAsinRevenueRowsFromDataKiosk(
      [
        {
          date: "2026-01-02",
          childAsin: "B000000002",
          marketplaceId: US_MARKETPLACE_ID,
          orderedProductSalesAmount: 20,
          unitsOrdered: 1,
          currencyCode: "USD",
        },
        {
          date: "2026-01-01",
          childAsin: "B000000001",
          marketplaceId: US_MARKETPLACE_ID,
          orderedProductSalesAmount: 100,
          orderedProductSalesB2BAmount: 12.34,
          unitsOrdered: 4,
          unitsOrderedB2B: 1,
          currencyCode: "USD",
          b2bCurrencyCode: "USD",
        },
      ],
      { expectedMarketplaceId: US_MARKETPLACE_ID },
    );

    expect(rows).toEqual([
      {
        date: "2026-01-01",
        childAsin: "B000000001",
        revenue: "112.34",
        unitsSold: 5,
        currencyCode: "USD",
      },
      {
        date: "2026-01-02",
        childAsin: "B000000002",
        revenue: "20.00",
        unitsSold: 1,
        currencyCode: "USD",
      },
    ]);
  });

  it("throws when a Data Kiosk row's currency is not USD", () => {
    expect(() =>
      toDailyAmazonAsinRevenueRowsFromDataKiosk(
        [
          {
            date: "2026-01-01",
            childAsin: "B000000001",
            marketplaceId: US_MARKETPLACE_ID,
            orderedProductSalesAmount: 100,
            unitsOrdered: 1,
            currencyCode: "CAD",
          },
        ],
        { expectedMarketplaceId: US_MARKETPLACE_ID },
      ),
    ).toThrow(/B000000001.*CAD/);
  });

  it("throws when a Data Kiosk row is for a different marketplace", () => {
    expect(() =>
      toDailyAmazonAsinRevenueRowsFromDataKiosk(
        [
          {
            date: "2026-01-01",
            childAsin: "B000000001",
            marketplaceId: "A2EUQ1WTGCTBG2",
            orderedProductSalesAmount: 100,
            unitsOrdered: 1,
            currencyCode: "USD",
          },
        ],
        { expectedMarketplaceId: US_MARKETPLACE_ID },
      ),
    ).toThrow(/marketplaceId=A2EUQ1WTGCTBG2/);
  });
});

describe("toDailySummaryRevenueRowsFromDataKiosk", () => {
  it("sums mapped-ASIN rows into daily summary rows sorted by date", () => {
    const rows = toDailySummaryRevenueRowsFromDataKiosk(
      [
        {
          date: "2026-01-02",
          marketplaceId: US_MARKETPLACE_ID,
          orderedProductSalesAmount: 20,
          currencyCode: "USD",
        },
        {
          date: "2026-01-01",
          marketplaceId: US_MARKETPLACE_ID,
          orderedProductSalesAmount: 100,
          orderedProductSalesB2BAmount: 12.34,
          currencyCode: "USD",
          b2bCurrencyCode: "USD",
        },
        {
          date: "2026-01-01",
          marketplaceId: US_MARKETPLACE_ID,
          orderedProductSalesAmount: 7.66,
          currencyCode: "USD",
        },
      ],
      { expectedMarketplaceId: US_MARKETPLACE_ID },
    );

    expect(rows).toEqual([
      {
        date: "2026-01-01",
        totalAmazonRevenue: "120.00",
        currencyCode: "USD",
      },
      {
        date: "2026-01-02",
        totalAmazonRevenue: "20.00",
        currencyCode: "USD",
      },
    ]);
  });

  it("throws when a Data Kiosk daily summary row is not USD", () => {
    expect(() =>
      toDailySummaryRevenueRowsFromDataKiosk(
        [
          {
            date: "2026-01-01",
            marketplaceId: US_MARKETPLACE_ID,
            orderedProductSalesAmount: 100,
            currencyCode: "CAD",
          },
        ],
        { expectedMarketplaceId: US_MARKETPLACE_ID },
      ),
    ).toThrow(/2026-01-01.*CAD/);
  });

  it("throws when a Data Kiosk daily summary row is for a different marketplace", () => {
    expect(() =>
      toDailySummaryRevenueRowsFromDataKiosk(
        [
          {
            date: "2026-01-01",
            marketplaceId: "A2EUQ1WTGCTBG2",
            orderedProductSalesAmount: 100,
            currencyCode: "USD",
          },
        ],
        { expectedMarketplaceId: US_MARKETPLACE_ID },
      ),
    ).toThrow(/marketplaceId=A2EUQ1WTGCTBG2/);
  });
});
