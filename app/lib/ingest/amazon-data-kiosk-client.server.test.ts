import { describe, expect, it } from "vitest";
import {
  buildDailySummarySalesAndTrafficTrendsQuery,
  buildSalesAndTrafficTrendsQuery,
  extractDataKioskAsinTrendRows,
  extractDataKioskDailySummaryTrendRows,
} from "./amazon-data-kiosk-client.server";

describe("buildSalesAndTrafficTrendsQuery", () => {
  it("requests daily child-ASIN sales fields for the US marketplace", () => {
    const query = buildSalesAndTrafficTrendsQuery({
      since: "2026-01-01",
      until: "2026-01-31",
      marketplaceId: "ATVPDKIKX0DER",
      childAsins: ["B012345678"],
    });

    expect(query).toContain("analytics_salesAndTraffic_2024_04_24");
    expect(query).toContain("salesAndTrafficTrends");
    expect(query).toContain('startDate: "2026-01-01"');
    expect(query).toContain('endDate: "2026-01-31"');
    expect(query).toContain("asinAggregation: CHILD");
    expect(query).toContain("dateAggregation: DAY");
    expect(query).toContain('marketplaceId: "ATVPDKIKX0DER"');
    expect(query).toContain('asins: ["B012345678"]');
    expect(query).toContain("childAsin");
    expect(query).toContain("orderedProductSales { amount currencyCode }");
    expect(query).toContain("orderedProductSalesB2B { amount currencyCode }");
    expect(query).toContain("unitsOrdered");
    expect(query).toContain("unitsOrderedB2B");
  });
});

describe("buildDailySummarySalesAndTrafficTrendsQuery", () => {
  it("requests daily mapped-ASIN sales fields for the US marketplace", () => {
    const query = buildDailySummarySalesAndTrafficTrendsQuery({
      since: "2026-01-01",
      until: "2026-01-31",
      marketplaceId: "ATVPDKIKX0DER",
      childAsins: ["B012345678", "B087654321"],
    });

    expect(query).toContain("analytics_salesAndTraffic_2024_04_24");
    expect(query).toContain("salesAndTrafficTrends");
    expect(query).toContain('startDate: "2026-01-01"');
    expect(query).toContain('endDate: "2026-01-31"');
    expect(query).toContain("dateAggregation: DAY");
    expect(query).toContain("asinAggregation: CHILD");
    expect(query).toContain('asins: ["B012345678", "B087654321"]');
    expect(query).toContain('marketplaceId: "ATVPDKIKX0DER"');
    expect(query).toContain("childAsin");
    expect(query).toContain("orderedProductSales { amount currencyCode }");
    expect(query).toContain("orderedProductSalesB2B { amount currencyCode }");
  });
});

describe("extractDataKioskAsinTrendRows", () => {
  it("extracts rows from a nested GraphQL-style document", () => {
    const rows = extractDataKioskAsinTrendRows({
      data: {
        analytics_salesAndTraffic_2024_04_24: {
          salesAndTrafficTrends: [
            {
              startDate: "2026-01-01",
              endDate: "2026-01-01",
              marketplaceId: "ATVPDKIKX0DER",
              childAsin: "B012345678",
              sales: {
                orderedProductSales: { amount: 100.25, currencyCode: "USD" },
                orderedProductSalesB2B: { amount: 3.5, currencyCode: "USD" },
                unitsOrdered: 4,
                unitsOrderedB2B: 1,
              },
            },
          ],
        },
      },
    });

    expect(rows).toEqual([
      {
        date: "2026-01-01",
        childAsin: "B012345678",
        marketplaceId: "ATVPDKIKX0DER",
        orderedProductSalesAmount: 100.25,
        orderedProductSalesB2BAmount: 3.5,
        unitsOrdered: 4,
        unitsOrderedB2B: 1,
        currencyCode: "USD",
        b2bCurrencyCode: "USD",
      },
    ]);
  });

  it("skips incomplete rows instead of inventing required revenue fields", () => {
    const rows = extractDataKioskAsinTrendRows([
      {
        date: "2026-01-02",
        marketplaceId: "ATVPDKIKX0DER",
        childAsin: "B012345678",
        sales: {},
      },
    ]);

    expect(rows).toEqual([]);
  });

  it("preserves revenue rows when Data Kiosk omits unit counts", () => {
    const rows = extractDataKioskAsinTrendRows([
      {
        date: "2026-01-02",
        marketplaceId: "ATVPDKIKX0DER",
        childAsin: "B012345678",
        sales: {
          orderedProductSales: { amount: 42.5, currencyCode: "USD" },
        },
      },
      {
        date: "2026-01-03",
        marketplaceId: "ATVPDKIKX0DER",
        childAsin: "B087654321",
        sales: {
          orderedProductSales: { amount: 10, currencyCode: "USD" },
          unitsOrdered: null,
          unitsOrderedB2B: null,
        },
      },
    ]);

    expect(rows).toEqual([
      {
        date: "2026-01-02",
        childAsin: "B012345678",
        marketplaceId: "ATVPDKIKX0DER",
        orderedProductSalesAmount: 42.5,
        unitsOrdered: 0,
        currencyCode: "USD",
      },
      {
        date: "2026-01-03",
        childAsin: "B087654321",
        marketplaceId: "ATVPDKIKX0DER",
        orderedProductSalesAmount: 10,
        unitsOrdered: 0,
        currencyCode: "USD",
      },
    ]);
  });

  it.each([
    ["fractional", 1.5],
    ["negative", -1],
    ["infinite", Number.POSITIVE_INFINITY],
    ["string", "3"],
  ])("rejects %s unit counts", (_label, unitsOrdered) => {
    expect(() =>
      extractDataKioskAsinTrendRows([
        {
          date: "2026-01-02",
          marketplaceId: "ATVPDKIKX0DER",
          childAsin: "B012345678",
          sales: {
            orderedProductSales: { amount: 42.5, currencyCode: "USD" },
            unitsOrdered,
          },
        },
      ]),
    ).toThrow(/invalid unitsOrdered/);
  });
});

describe("extractDataKioskDailySummaryTrendRows", () => {
  it("extracts mapped-ASIN daily rows from a nested document", () => {
    const rows = extractDataKioskDailySummaryTrendRows({
      data: {
        analytics_salesAndTraffic_2024_04_24: {
          salesAndTrafficTrends: [
            {
              startDate: "2026-01-01",
              endDate: "2026-01-01",
              marketplaceId: "ATVPDKIKX0DER",
              childAsin: "B012345678",
              sales: {
                orderedProductSales: { amount: 1000.25, currencyCode: "USD" },
                orderedProductSalesB2B: { amount: 10.5, currencyCode: "USD" },
              },
            },
          ],
        },
      },
    });

    expect(rows).toEqual([
      {
        date: "2026-01-01",
        marketplaceId: "ATVPDKIKX0DER",
        orderedProductSalesAmount: 1000.25,
        orderedProductSalesB2BAmount: 10.5,
        currencyCode: "USD",
        b2bCurrencyCode: "USD",
      },
    ]);
  });
});
