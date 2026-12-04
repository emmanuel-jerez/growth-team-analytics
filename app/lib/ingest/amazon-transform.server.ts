/**
 * Pure transform from a `GET_SALES_AND_TRAFFIC_REPORT` payload to
 * the per-day rows that hydrate `daily_summary.total_amazon_revenue`.
 *
 * Deliberately has zero side effects, no DB import, and no network
 * import — this is the seam that Phase 2's ingest orchestrator
 * (`amazon-ingest.server.ts`) and an optional preview script can
 * both call without dragging in the SP-API client.
 *
 * Scope contract: US marketplace (`ATVPDKIKX0DER`) only. The
 * `expectedMarketplaceId` option exists to make that explicit at the
 * call site, and the per-row USD assertion is the runtime guard
 * against a payload from any other marketplace sneaking through.
 */

import type {
  AcceptedCurrencyCode,
  AmazonMoney,
  DailyAmazonAsinRevenueRow,
  DailyAmazonRevenueRow,
  SalesAndTrafficByAsinRow,
  SalesAndTrafficByDateRow,
  SalesAndTrafficReportForTransform,
  ToDailyAmazonAsinRevenueRowsOptions,
  ToDailySummaryRevenueRowsOptions,
} from "./amazon-transform.types";
import type {
  DataKioskAsinTrendRow,
  DataKioskDailySummaryTrendRow,
} from "./amazon-data-kiosk-client.types";
import { US_MARKETPLACE_ID } from "./amazon-transform.types";

const ACCEPTED_CURRENCY: AcceptedCurrencyCode = "USD";

export function toDailySummaryRevenueRows(
  report: SalesAndTrafficReportForTransform,
  options: ToDailySummaryRevenueRowsOptions,
): DailyAmazonRevenueRow[] {
  if (options.expectedMarketplaceId !== US_MARKETPLACE_ID) {
    throw new Error(
      `toDailySummaryRevenueRows only supports the US marketplace (${US_MARKETPLACE_ID}); got ${options.expectedMarketplaceId}.`,
    );
  }

  const byDate = report.salesAndTrafficByDate ?? [];
  const rows: DailyAmazonRevenueRow[] = [];

  for (const row of byDate) {
    const total = sumDailyRow(row);
    rows.push({
      date: row.date,
      totalAmazonRevenue: total.toFixed(2),
      currencyCode: ACCEPTED_CURRENCY,
    });
  }

  rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return rows;
}

export function toDailyAmazonAsinRevenueRows(
  report: SalesAndTrafficReportForTransform,
  options: ToDailyAmazonAsinRevenueRowsOptions,
): DailyAmazonAsinRevenueRow[] {
  if (options.expectedMarketplaceId !== US_MARKETPLACE_ID) {
    throw new Error(
      `toDailyAmazonAsinRevenueRows only supports the US marketplace (${US_MARKETPLACE_ID}); got ${options.expectedMarketplaceId}.`,
    );
  }

  const byAsin = report.salesAndTrafficByAsin ?? [];
  const rows: DailyAmazonAsinRevenueRow[] = [];

  for (const row of byAsin) {
    const childAsin = row.childAsin;
    if (childAsin === undefined || childAsin === "") continue;
    const total = sumAsinRow(options.date, childAsin, row);
    rows.push({
      date: options.date,
      childAsin,
      revenue: total.toFixed(2),
      unitsSold: sumAsinUnits(row),
      currencyCode: ACCEPTED_CURRENCY,
    });
  }

  rows.sort((a, b) =>
    a.childAsin < b.childAsin ? -1 : a.childAsin > b.childAsin ? 1 : 0,
  );
  return rows;
}

export function toDailyAmazonAsinRevenueRowsFromDataKiosk(
  trendRows: readonly DataKioskAsinTrendRow[],
  options: Pick<ToDailyAmazonAsinRevenueRowsOptions, "expectedMarketplaceId">,
): DailyAmazonAsinRevenueRow[] {
  if (options.expectedMarketplaceId !== US_MARKETPLACE_ID) {
    throw new Error(
      `toDailyAmazonAsinRevenueRowsFromDataKiosk only supports the US marketplace (${US_MARKETPLACE_ID}); got ${options.expectedMarketplaceId}.`,
    );
  }

  const rows: DailyAmazonAsinRevenueRow[] = [];
  for (const row of trendRows) {
    if (row.marketplaceId !== US_MARKETPLACE_ID) {
      throw new Error(
        `Data Kiosk ASIN row for ${row.date} child ASIN ${row.childAsin} returned marketplaceId=${row.marketplaceId}; expected ${US_MARKETPLACE_ID}.`,
      );
    }
    assertCurrencyCode(
      `${row.date} child ASIN ${row.childAsin}`,
      "orderedProductSales",
      row.currencyCode,
    );
    if (row.b2bCurrencyCode !== undefined) {
      assertCurrencyCode(
        `${row.date} child ASIN ${row.childAsin}`,
        "orderedProductSalesB2B",
        row.b2bCurrencyCode,
      );
    }
    const total =
      row.orderedProductSalesAmount + (row.orderedProductSalesB2BAmount ?? 0);
    rows.push({
      date: row.date,
      childAsin: row.childAsin,
      revenue: total.toFixed(2),
      unitsSold: row.unitsOrdered + (row.unitsOrderedB2B ?? 0),
      currencyCode: ACCEPTED_CURRENCY,
    });
  }

  rows.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    return a.childAsin < b.childAsin ? -1 : a.childAsin > b.childAsin ? 1 : 0;
  });
  return rows;
}

export function toDailySummaryRevenueRowsFromDataKiosk(
  trendRows: readonly DataKioskDailySummaryTrendRow[],
  options: ToDailySummaryRevenueRowsOptions,
): DailyAmazonRevenueRow[] {
  if (options.expectedMarketplaceId !== US_MARKETPLACE_ID) {
    throw new Error(
      `toDailySummaryRevenueRowsFromDataKiosk only supports the US marketplace (${US_MARKETPLACE_ID}); got ${options.expectedMarketplaceId}.`,
    );
  }

  const totalsByDate = new Map<string, number>();
  for (const row of trendRows) {
    if (row.marketplaceId !== US_MARKETPLACE_ID) {
      throw new Error(
        `Data Kiosk daily summary row for ${row.date} returned marketplaceId=${row.marketplaceId}; expected ${US_MARKETPLACE_ID}.`,
      );
    }
    assertCurrencyCode(row.date, "orderedProductSales", row.currencyCode);
    if (row.b2bCurrencyCode !== undefined) {
      assertCurrencyCode(
        row.date,
        "orderedProductSalesB2B",
        row.b2bCurrencyCode,
      );
    }
    const total =
      row.orderedProductSalesAmount + (row.orderedProductSalesB2BAmount ?? 0);
    totalsByDate.set(row.date, (totalsByDate.get(row.date) ?? 0) + total);
  }

  const rows: DailyAmazonRevenueRow[] = [];
  for (const [date, total] of totalsByDate) {
    rows.push({
      date,
      totalAmazonRevenue: total.toFixed(2),
      currencyCode: ACCEPTED_CURRENCY,
    });
  }

  rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return rows;
}

function sumDailyRow(row: SalesAndTrafficByDateRow): number {
  const b2c = row.salesByDate?.orderedProductSales;
  const b2b = row.salesByDate?.orderedProductSalesB2B;
  assertUsd(row.date, "orderedProductSales", b2c);
  assertUsd(row.date, "orderedProductSalesB2B", b2b);
  return (b2c?.amount ?? 0) + (b2b?.amount ?? 0);
}

function sumAsinRow(
  date: string,
  childAsin: string,
  row: SalesAndTrafficByAsinRow,
): number {
  const b2c = row.salesByAsin?.orderedProductSales;
  const b2b = row.salesByAsin?.orderedProductSalesB2B;
  assertUsd(`${date} child ASIN ${childAsin}`, "orderedProductSales", b2c);
  assertUsd(`${date} child ASIN ${childAsin}`, "orderedProductSalesB2B", b2b);
  return (b2c?.amount ?? 0) + (b2b?.amount ?? 0);
}

function sumAsinUnits(row: SalesAndTrafficByAsinRow): number {
  const sales = row.salesByAsin;
  return (sales?.unitsOrdered ?? 0) + (sales?.unitsOrderedB2B ?? 0);
}

function assertUsd(
  date: string,
  field: "orderedProductSales" | "orderedProductSalesB2B",
  money: AmazonMoney | undefined,
): void {
  if (money === undefined) return;
  assertCurrencyCode(date, field, money.currencyCode);
}

function assertCurrencyCode(
  date: string,
  field: "orderedProductSales" | "orderedProductSalesB2B",
  currencyCode: string,
): void {
  if (currencyCode !== ACCEPTED_CURRENCY) {
    throw new Error(
      `Amazon revenue row for ${date} returned ${field}.currencyCode=${currencyCode}; expected ${ACCEPTED_CURRENCY}. This transform is US-only — check AMAZON_SP_API_MARKETPLACE_IDS.`,
    );
  }
}
