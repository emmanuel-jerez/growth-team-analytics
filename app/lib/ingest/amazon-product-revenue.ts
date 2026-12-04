import type {
  DailyAmazonAsinRevenueRow,
  DailyAmazonRevenueRow,
} from "./amazon-transform.types";

export interface DailyProductRevenueWriteRow {
  date: string;
  productSlug: string;
  revenue: string;
}

export interface DailyUnitSalesWriteRow {
  date: string;
  productSlug: string;
  salesChannelSlug: string;
  unitsSold: number;
  source: string;
}

export function aggregateMappedAsinRows(
  asinRows: readonly DailyAmazonAsinRevenueRow[],
  mappings: readonly { externalId: string; productSlug: string }[],
): DailyProductRevenueWriteRow[] {
  const productByAsin = new Map<string, string>();
  for (const mapping of mappings) {
    productByAsin.set(mapping.externalId, mapping.productSlug);
  }

  const totalsByDateAndProduct = new Map<string, number>();
  for (const row of asinRows) {
    const productSlug = productByAsin.get(row.childAsin);
    if (productSlug === undefined) continue;
    const key = `${row.date}\u0000${productSlug}`;
    totalsByDateAndProduct.set(
      key,
      (totalsByDateAndProduct.get(key) ?? 0) + Number.parseFloat(row.revenue),
    );
  }

  const rows: DailyProductRevenueWriteRow[] = [];
  for (const [key, revenue] of totalsByDateAndProduct) {
    const [date, productSlug] = key.split("\u0000");
    if (date === undefined || productSlug === undefined) {
      throw new Error(`Invalid daily product revenue aggregation key: ${key}`);
    }
    rows.push({
      date,
      productSlug,
      revenue: revenue.toFixed(2),
    });
  }

  rows.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    return a.productSlug < b.productSlug
      ? -1
      : a.productSlug > b.productSlug
        ? 1
        : 0;
  });
  return rows;
}

export function aggregateMappedUnitSalesRows(
  asinRows: readonly DailyAmazonAsinRevenueRow[],
  mappings: readonly { externalId: string; productSlug: string }[],
  options: { salesChannelSlug: string; source: string },
): DailyUnitSalesWriteRow[] {
  const productByAsin = new Map<string, string>();
  for (const mapping of mappings) {
    productByAsin.set(mapping.externalId, mapping.productSlug);
  }

  const totalsByDateAndProduct = new Map<string, number>();
  for (const row of asinRows) {
    const productSlug = productByAsin.get(row.childAsin);
    if (productSlug === undefined) continue;
    const key = `${row.date}\u0000${productSlug}`;
    totalsByDateAndProduct.set(
      key,
      (totalsByDateAndProduct.get(key) ?? 0) + row.unitsSold,
    );
  }

  const rows: DailyUnitSalesWriteRow[] = [];
  for (const [key, unitsSold] of totalsByDateAndProduct) {
    const [date, productSlug] = key.split("\u0000");
    if (date === undefined || productSlug === undefined) {
      throw new Error(`Invalid daily unit sales aggregation key: ${key}`);
    }
    rows.push({
      date,
      productSlug,
      salesChannelSlug: options.salesChannelSlug,
      unitsSold,
      source: options.source,
    });
  }

  rows.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    if (a.productSlug !== b.productSlug) {
      return a.productSlug < b.productSlug ? -1 : 1;
    }
    return a.salesChannelSlug < b.salesChannelSlug
      ? -1
      : a.salesChannelSlug > b.salesChannelSlug
        ? 1
        : 0;
  });
  return rows;
}

export function toDailySummaryRowsFromAsinRows(
  asinRows: readonly DailyAmazonAsinRevenueRow[],
): DailyAmazonRevenueRow[] {
  const totalsByDate = new Map<string, number>();
  for (const row of asinRows) {
    totalsByDate.set(
      row.date,
      (totalsByDate.get(row.date) ?? 0) + Number.parseFloat(row.revenue),
    );
  }

  const rows: DailyAmazonRevenueRow[] = [];
  for (const [date, total] of totalsByDate) {
    rows.push({
      date,
      totalAmazonRevenue: total.toFixed(2),
      currencyCode: "USD",
    });
  }
  rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return rows;
}
