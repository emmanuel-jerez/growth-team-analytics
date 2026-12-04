import { z } from "zod";
import type { AttributionReportRow } from "./attribution-client.types";
import {
  ATTRIBUTION_PRODUCTS_CURRENCY,
  ATTRIBUTION_PRODUCTS_MARKETPLACE,
  ATTRIBUTION_PRODUCTS_TIMEZONE,
  type AttributionProductConversionType,
  type AttributionProductPerformanceRow,
  type AttributionProductsReportEntry,
  type TransformAttributionProductsResult,
} from "./attribution-products.types";

const API_DATE_PATTERN = /^(\d{4})(\d{2})(\d{2})$/;
const COUNT_PATTERN = /^\d+$/;
const MONEY_PATTERN = /^\d+(?:\.\d+)?$/;
const MAX_NUMERIC_14_2_CENTS = 99_999_999_999_999n;

const nonEmptySourceString = z.string().min(1);
const metricString = z.string().min(1).max(64);

const attributionProductsReportEntrySchema: z.ZodType<AttributionProductsReportEntry> =
  z.object({
    date: nonEmptySourceString,
    advertiserName: nonEmptySourceString,
    campaignId: nonEmptySourceString,
    adGroupId: nonEmptySourceString,
    publisher: nonEmptySourceString,
    marketplace: z.literal(ATTRIBUTION_PRODUCTS_MARKETPLACE),
    productAsin: z.string().regex(/^[A-Z0-9]{10}$/),
    productConversionType: z.enum(["Promoted", "Brand Halo"]),
    productName: nonEmptySourceString,
    brandName: nonEmptySourceString,
    productCategory: nonEmptySourceString,
    productSubcategory: nonEmptySourceString,
    productGroup: nonEmptySourceString,
    attributedDetailPageViewsClicks14d: metricString,
    attributedAddToCartClicks14d: metricString,
    attributedPurchases14d: metricString,
    unitsSold14d: metricString,
    attributedSales14d: metricString,
    brandHaloDetailPageViewsClicks14d: metricString,
    brandHaloAttributedAddToCartClicks14d: metricString,
    brandHaloAttributedPurchases14d: metricString,
    brandHaloUnitsSold14d: metricString,
    brandHaloAttributedSales14d: metricString,
  });

export function transformAttributionProductsRows(
  apiRows: readonly AttributionReportRow[],
): TransformAttributionProductsResult {
  const rowsByKey = new Map<string, AttributionProductPerformanceRow>();
  let duplicatesCollapsed = 0;

  for (const [index, apiRow] of apiRows.entries()) {
    const parsed = attributionProductsReportEntrySchema.safeParse(apiRow);
    if (!parsed.success) {
      const issues: string = parsed.error.issues
        .map((issue: z.ZodIssue) => `${issue.path.join(".")}: ${issue.message}`)
        .join("; ");
      throw new Error(
        `Attribution PRODUCTS row ${index} failed validation — ${issues}.`,
      );
    }
    const row: AttributionProductPerformanceRow = toPerformanceRow(parsed.data);
    const key: string = naturalKey(row);
    const existing: AttributionProductPerformanceRow | undefined =
      rowsByKey.get(key);
    if (existing === undefined) {
      rowsByKey.set(key, row);
      continue;
    }
    if (!rowsEqual(existing, row)) {
      throw new Error(
        `Attribution PRODUCTS returned conflicting rows for one natural key at row ${index}.`,
      );
    }
    duplicatesCollapsed += 1;
  }

  return {
    rows: [...rowsByKey.values()].sort(compareRows),
    duplicatesCollapsed,
  };
}

function toPerformanceRow(
  entry: AttributionProductsReportEntry,
): AttributionProductPerformanceRow {
  const productConversionType: AttributionProductConversionType =
    entry.productConversionType === "Promoted" ? "promoted" : "brand_halo";
  const promotedCounts = {
    detailPageViews: parseCount(entry.attributedDetailPageViewsClicks14d),
    addToCarts: parseCount(entry.attributedAddToCartClicks14d),
    purchases: parseCount(entry.attributedPurchases14d),
    unitsSold: parseCount(entry.unitsSold14d),
  };
  const promotedSales: string = normalizeMoney(entry.attributedSales14d);
  const brandHaloCounts = {
    detailPageViews: parseCount(entry.brandHaloDetailPageViewsClicks14d),
    addToCarts: parseCount(entry.brandHaloAttributedAddToCartClicks14d),
    purchases: parseCount(entry.brandHaloAttributedPurchases14d),
    unitsSold: parseCount(entry.brandHaloUnitsSold14d),
  };
  const brandHaloSales: string = normalizeMoney(
    entry.brandHaloAttributedSales14d,
  );

  if (
    productConversionType === "promoted" &&
    (!countsAreZero(brandHaloCounts) || brandHaloSales !== "0.00")
  ) {
    throw new Error(
      "Attribution PRODUCTS Promoted row populated Brand Halo metrics.",
    );
  }
  if (
    productConversionType === "brand_halo" &&
    (!countsAreZero(promotedCounts) || promotedSales !== "0.00")
  ) {
    throw new Error(
      "Attribution PRODUCTS Brand Halo row populated Promoted metrics.",
    );
  }

  const selectedCounts =
    productConversionType === "promoted" ? promotedCounts : brandHaloCounts;
  return {
    date: apiDateToIso(entry.date),
    advertiserName: entry.advertiserName,
    campaignId: entry.campaignId,
    adGroupId: entry.adGroupId,
    publisher: entry.publisher,
    marketplace: entry.marketplace,
    productAsin: entry.productAsin,
    productConversionType,
    productName: entry.productName,
    brandName: entry.brandName,
    productCategory: entry.productCategory,
    productSubcategory: entry.productSubcategory,
    productGroup: entry.productGroup,
    productSlug: null,
    detailPageViews: selectedCounts.detailPageViews,
    addToCarts: selectedCounts.addToCarts,
    purchases: selectedCounts.purchases,
    unitsSold: selectedCounts.unitsSold,
    totalProductSales:
      productConversionType === "promoted" ? promotedSales : brandHaloSales,
    currencyCode: ATTRIBUTION_PRODUCTS_CURRENCY,
    sourceTimezone: ATTRIBUTION_PRODUCTS_TIMEZONE,
  };
}

function apiDateToIso(raw: string): string {
  const match: RegExpMatchArray | null = raw.match(API_DATE_PATTERN);
  const year: string | undefined = match?.[1];
  const month: string | undefined = match?.[2];
  const day: string | undefined = match?.[3];
  if (year === undefined || month === undefined || day === undefined) {
    throw new Error(
      `Attribution PRODUCTS date must use the verified YYYYMMDD format.`,
    );
  }
  const iso = `${year}-${month}-${day}`;
  const parsed = new Date(`${iso}T00:00:00.000Z`);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== iso
  ) {
    throw new Error(`Attribution PRODUCTS date is not a real calendar date.`);
  }
  return iso;
}

function parseCount(raw: string): number {
  if (!COUNT_PATTERN.test(raw)) {
    throw new Error(
      "Attribution PRODUCTS count metric must be a non-negative integer string.",
    );
  }
  const value: number = Number(raw);
  if (!Number.isSafeInteger(value)) {
    throw new Error(
      "Attribution PRODUCTS count metric exceeds JavaScript safe-integer bounds.",
    );
  }
  return value;
}

function normalizeMoney(raw: string): string {
  if (!MONEY_PATTERN.test(raw)) {
    throw new Error(
      "Attribution PRODUCTS sales metric must be a non-negative decimal string.",
    );
  }
  const [wholeRaw, fractionRaw = ""] = raw.split(".");
  if (wholeRaw === undefined) {
    throw new Error("Attribution PRODUCTS sales metric is malformed.");
  }
  const whole: bigint = BigInt(wholeRaw);
  const centsDigits: string = fractionRaw.padEnd(2, "0").slice(0, 2);
  let cents: bigint = whole * 100n + BigInt(centsDigits);
  const roundingDigit: string | undefined = fractionRaw[2];
  if (roundingDigit !== undefined && roundingDigit >= "5") {
    cents += 1n;
  }
  if (cents > MAX_NUMERIC_14_2_CENTS) {
    throw new Error(
      "Attribution PRODUCTS sales metric exceeds numeric(14,2) bounds.",
    );
  }
  const normalizedWhole: bigint = cents / 100n;
  const normalizedCents: string = (cents % 100n).toString().padStart(2, "0");
  return `${normalizedWhole.toString()}.${normalizedCents}`;
}

function countsAreZero(input: {
  detailPageViews: number;
  addToCarts: number;
  purchases: number;
  unitsSold: number;
}): boolean {
  return (
    input.detailPageViews === 0 &&
    input.addToCarts === 0 &&
    input.purchases === 0 &&
    input.unitsSold === 0
  );
}

function naturalKey(row: AttributionProductPerformanceRow): string {
  return [
    row.date,
    row.advertiserName,
    row.campaignId,
    row.adGroupId,
    row.publisher,
    row.marketplace,
    row.productAsin,
    row.productConversionType,
  ].join("\0");
}

function rowsEqual(
  left: AttributionProductPerformanceRow,
  right: AttributionProductPerformanceRow,
): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function compareRows(
  left: AttributionProductPerformanceRow,
  right: AttributionProductPerformanceRow,
): number {
  return naturalKey(left).localeCompare(naturalKey(right));
}
