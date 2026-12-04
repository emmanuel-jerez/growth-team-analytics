/**
 * Pure transform from `POST /attribution/report` (`PERFORMANCE` /
 * `groupBy=ADGROUP`) entries to the row shape that hydrates
 * `daily_attribution_performance`.
 *
 * Filtering vs. structuring: the campaign-name parser is the seam
 * that separates structured campaigns from unstructured email/SMS/
 * Linkpop/BrandRamp/PR rows. Names that don't match the grammar drop
 * silently (Q2/Q4 in the spike); names that match the grammar but
 * carry an unknown `PRODUCT` token throw — that's the "marketing
 * shipped a new SKU and forgot to tell engineering" loud-fail case.
 * Structured Amazon ADVT influencer campaigns pass through here like
 * any other row; their `INFLUENCER` marker is in the ad-group name.
 *
 * No DB or network import — testable against the slim fixture in
 * `__fixtures__/attribution-performance-slim.json` (extracted from
 * the gitignored `scripts-local/samples/attribution-performance-sample.json`).
 */

import {
  CampaignNameParseError,
  isRetiredAttributionCampaignName,
  parseAttributionCampaignName,
} from "./attribution-campaign-parser.server";
import type { ParsedAttributionCampaign } from "./attribution-campaign-parser.types";
import { canonicalizeAttributionAdGroup } from "./attribution-ad-group-canonicalizer.server";
import type { CanonicalAttributionAdGroupIdentity } from "./attribution-ad-group-canonicalizer.types";
import type {
  AttributionPerformanceRow,
  AttributionReportEntry,
  TransformAttributionRowsResult,
} from "./attribution-transform.types";

const API_DATE_RE: RegExp = /^(\d{4})(\d{2})(\d{2})$/;

export function transformAttributionRows(
  entries: readonly AttributionReportEntry[],
): TransformAttributionRowsResult {
  const rowsByKey: Map<string, AttributionPerformanceRow> = new Map();
  let droppedUnstructured: number = 0;

  for (const entry of entries) {
    let parsed: ParsedAttributionCampaign | null;
    try {
      parsed = parseAttributionCampaignName(entry.campaignId);
    } catch (error: unknown) {
      if (
        error instanceof CampaignNameParseError &&
        isRetiredAttributionCampaignName(entry.campaignId)
      ) {
        droppedUnstructured += 1;
        continue;
      }
      throw error;
    }
    if (parsed === null) {
      droppedUnstructured += 1;
      continue;
    }
    addPerformanceRow(rowsByKey, toPerformanceRow(entry, parsed));
  }

  const rows: AttributionPerformanceRow[] = [...rowsByKey.values()].sort(
    compareRows,
  );
  return { rows, droppedUnstructured };
}

function toPerformanceRow(
  entry: AttributionReportEntry,
  parsed: ParsedAttributionCampaign,
): AttributionPerformanceRow {
  const date: string = apiDateToIso(entry.date);
  const identity: CanonicalAttributionAdGroupIdentity =
    canonicalizeAttributionAdGroup(entry.campaignId, entry.adGroupId);
  return {
    date,
    campaignId: entry.campaignId,
    adGroupId: entry.adGroupId,
    publisher: entry.publisher,
    campaignName: entry.campaignId,
    adGroupName: entry.adGroupId,
    canonicalAdGroupKey: identity.canonicalAdGroupKey,
    canonicalAdGroupName: identity.canonicalBaseName,
    clickThroughs: parseIntMetric(entry["Click-throughs"]),
    detailPageViews: parseIntMetric(entry.attributedDetailPageViewsClicks14d),
    addToCarts: parseIntMetric(entry.attributedAddToCartClicks14d),
    purchases: parseIntMetric(entry.attributedPurchases14d),
    unitsSold: parseIntMetric(entry.unitsSold14d),
    attributedSales: parseMoney(entry.attributedSales14d),
    totalAttributedSales: parseMoney(entry.totalAttributedSales14d),
    brbBonusAmount: parseMoneyOrNull(entry.brb_bonus_amount),
    productSlug: parsed.productSlug,
    channelSlug: parsed.channelSlug,
    platform: parsed.platform,
    country: parsed.country,
  };
}

function addPerformanceRow(
  rowsByKey: Map<string, AttributionPerformanceRow>,
  row: AttributionPerformanceRow,
): void {
  const key: string = [row.date, row.canonicalAdGroupKey, row.publisher].join(
    "\0",
  );
  const existing: AttributionPerformanceRow | undefined = rowsByKey.get(key);
  if (existing === undefined) {
    rowsByKey.set(key, row);
    return;
  }

  existing.campaignId = row.campaignId;
  existing.adGroupId = row.adGroupId;
  existing.campaignName = row.campaignName;
  existing.adGroupName = row.adGroupName;
  existing.canonicalAdGroupName = row.canonicalAdGroupName;
  existing.clickThroughs += row.clickThroughs;
  existing.detailPageViews += row.detailPageViews;
  existing.addToCarts += row.addToCarts;
  existing.purchases += row.purchases;
  existing.unitsSold += row.unitsSold;
  existing.attributedSales = sumMoneyStrings(
    existing.attributedSales,
    row.attributedSales,
  );
  existing.totalAttributedSales = sumMoneyStrings(
    existing.totalAttributedSales,
    row.totalAttributedSales,
  );
  existing.brbBonusAmount = sumNullableMoneyStrings(
    existing.brbBonusAmount,
    row.brbBonusAmount,
  );
}

function apiDateToIso(raw: string): string {
  const match: RegExpMatchArray | null = raw.match(API_DATE_RE);
  if (match === null) {
    throw new Error(
      `Attribution row has malformed date ${JSON.stringify(raw)}; expected YYYYMMDD.`,
    );
  }
  const yyyy: string | undefined = match[1];
  const mm: string | undefined = match[2];
  const dd: string | undefined = match[3];
  if (yyyy === undefined || mm === undefined || dd === undefined) {
    throw new Error(
      `Attribution row has malformed date ${JSON.stringify(raw)}; expected YYYYMMDD.`,
    );
  }
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * Parses a count metric. Empty string and missing values default to
 * zero — the API zero-fills, so this is mostly defensive.
 */
function parseIntMetric(raw: string | undefined): number {
  if (raw === undefined || raw === "") return 0;
  const value: number = Number.parseInt(raw, 10);
  if (Number.isNaN(value)) {
    throw new Error(
      `Attribution row has non-integer count metric ${JSON.stringify(raw)}.`,
    );
  }
  return value;
}

/**
 * Parses a money metric and formats it as a `numeric(12, 2)`-shaped
 * string. The API returns values like `"22.759999999999998"` for
 * BRB amounts (floating-point artifact); `.toFixed(2)` clamps to the
 * column precision.
 */
function parseMoney(raw: string | undefined): string {
  if (raw === undefined || raw === "") return "0.00";
  const value: number = Number.parseFloat(raw);
  if (Number.isNaN(value)) {
    throw new Error(
      `Attribution row has non-numeric money metric ${JSON.stringify(raw)}.`,
    );
  }
  return value.toFixed(2);
}

function parseMoneyOrNull(raw: string | null | undefined): string | null {
  if (raw === undefined || raw === null) return null;
  return parseMoney(raw);
}

function sumMoneyStrings(a: string, b: string): string {
  return centsToMoneyString(moneyStringToCents(a) + moneyStringToCents(b));
}

function sumNullableMoneyStrings(
  a: string | null,
  b: string | null,
): string | null {
  if (a === null && b === null) return null;
  return sumMoneyStrings(a ?? "0.00", b ?? "0.00");
}

function moneyStringToCents(value: string): number {
  const parsed: number = Number.parseFloat(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(
      `Attribution row has non-numeric normalized money metric ${JSON.stringify(value)}.`,
    );
  }
  return Math.round(parsed * 100);
}

function centsToMoneyString(cents: number): string {
  return (cents / 100).toFixed(2);
}

/**
 * Stable sort for deterministic output: by `(date,
 * canonicalAdGroupKey, publisher)`. Tests assert on this order; the
 * DAO does not care.
 */
function compareRows(
  a: AttributionPerformanceRow,
  b: AttributionPerformanceRow,
): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  if (a.canonicalAdGroupKey !== b.canonicalAdGroupKey) {
    return a.canonicalAdGroupKey < b.canonicalAdGroupKey ? -1 : 1;
  }
  if (a.publisher !== b.publisher) return a.publisher < b.publisher ? -1 : 1;
  return 0;
}
