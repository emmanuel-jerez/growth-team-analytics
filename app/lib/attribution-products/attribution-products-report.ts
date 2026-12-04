import type {
  AttributionProductsAggregateMetrics,
  AttributionProductsCampaignIdentity,
  AttributionProductsCampaignOption,
  AttributionProductsCoverage,
  AttributionProductsDailyAggregateRow,
  AttributionProductsDailyPoint,
  AttributionProductsFreshness,
  AttributionProductsIngestWindow,
  AttributionProductsMetricSet,
  AttributionProductsProductAggregateRow,
  AttributionProductsProductRow,
  AttributionProductsReport,
  AttributionProductsReportQuery,
  AttributionProductsSourceKind,
} from "./attribution-products.types";

export const ATTRIBUTION_PRODUCTS_MAX_RANGE_DAYS = 366;
export const ATTRIBUTION_PRODUCTS_STALE_AFTER_HOURS = 48;

interface MutableMetricSet {
  detailPageViews: number;
  addToCarts: number;
  purchases: number;
  totalProductSalesCents: number;
  unitsSold: number;
  unitsSoldAvailable: boolean;
}

interface MutableProductRow extends MutableMetricSet {
  productAsin: string;
  productName: string;
  latestDate: string;
  productSlugs: Set<string>;
}

export class AttributionProductsQueryError extends Error {}

export function encodeAttributionProductsCampaignKey(
  campaign: AttributionProductsCampaignIdentity,
): string {
  return JSON.stringify([campaign.advertiserName, campaign.campaignId]);
}

export function decodeAttributionProductsCampaignKey(
  value: string | null,
): AttributionProductsCampaignIdentity | null {
  if (value === null) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new AttributionProductsQueryError(
      "Choose a valid Amazon Attribution campaign.",
    );
  }

  if (
    !Array.isArray(parsed) ||
    parsed.length !== 2 ||
    typeof parsed[0] !== "string" ||
    typeof parsed[1] !== "string" ||
    parsed[0].length === 0 ||
    parsed[1].length === 0
  ) {
    throw new AttributionProductsQueryError(
      "Choose a valid Amazon Attribution campaign.",
    );
  }

  return {
    advertiserName: parsed[0],
    campaignId: parsed[1],
  };
}

export function buildAttributionProductsCampaignOption(
  campaign: AttributionProductsCampaignIdentity,
): AttributionProductsCampaignOption {
  return {
    ...campaign,
    key: encodeAttributionProductsCampaignKey(campaign),
  };
}

export function validateAttributionProductsDateRange(
  since: string,
  until: string,
): void {
  if (!isIsoDate(since) || !isIsoDate(until)) {
    throw new AttributionProductsQueryError(
      "Choose a valid inclusive date range.",
    );
  }
  if (since > until) {
    throw new AttributionProductsQueryError(
      "The start date must be on or before the end date.",
    );
  }
  const dayCount: number = daysInclusive(since, until);
  if (dayCount > ATTRIBUTION_PRODUCTS_MAX_RANGE_DAYS) {
    throw new AttributionProductsQueryError(
      `Choose a date range of ${ATTRIBUTION_PRODUCTS_MAX_RANGE_DAYS} days or fewer.`,
    );
  }
}

/**
 * Folds pre-aggregated source groups into one report.
 *
 * The two grains arrive already summed by the database, one `GROUP BY date`
 * and one `GROUP BY product_asin, product_name, product_slug`, and each source
 * table contributes its own set. This function's remaining job is to merge the
 * sources, validate every sum, and derive the report totals — which it takes
 * from the daily grain and then cross-checks against the product grain, since
 * the two are independent queries over the same rows and must agree.
 */
export function buildAttributionProductsReport(input: {
  query: AttributionProductsReportQuery;
  daily: ReadonlyArray<AttributionProductsDailyAggregateRow>;
  products: ReadonlyArray<AttributionProductsProductAggregateRow>;
  ingestWindows: ReadonlyArray<AttributionProductsIngestWindow>;
  lastSuccessfulAt: Date | null;
  now: Date;
  sourceKind: AttributionProductsSourceKind;
}): AttributionProductsReport {
  validateAttributionProductsDateRange(input.query.since, input.query.until);

  const totals: MutableMetricSet = emptyMutableMetrics();
  const dailyByDate: Map<string, MutableMetricSet> = new Map();
  const productsByAsin: Map<string, MutableProductRow> = new Map();

  for (const row of input.daily) {
    assertInsideReportWindow(row.date, input.query);

    const rowMetrics: MutableMetricSet = metricsFromAggregateRow(row);
    addMetrics(totals, rowMetrics);

    const dailyMetrics: MutableMetricSet =
      dailyByDate.get(row.date) ?? emptyMutableMetrics();
    addMetrics(dailyMetrics, rowMetrics);
    dailyByDate.set(row.date, dailyMetrics);
  }

  const productTotals: MutableMetricSet = emptyMutableMetrics();

  for (const row of input.products) {
    assertInsideReportWindow(row.latestDate, input.query);

    const rowMetrics: MutableMetricSet = metricsFromAggregateRow(row);
    addMetrics(productTotals, rowMetrics);

    const product: MutableProductRow = productsByAsin.get(row.productAsin) ?? {
      ...emptyMutableMetrics(),
      productAsin: row.productAsin,
      productName: row.productName,
      latestDate: row.latestDate,
      productSlugs: new Set<string>(),
    };
    addMetrics(product, rowMetrics);
    if (
      row.latestDate > product.latestDate ||
      (row.latestDate === product.latestDate &&
        row.productName.localeCompare(product.productName) > 0)
    ) {
      product.productName = row.productName;
      product.latestDate = row.latestDate;
    }
    if (row.productSlug !== null) {
      product.productSlugs.add(row.productSlug);
    }
    productsByAsin.set(row.productAsin, product);
  }

  assertGrainsAgree(totals, productTotals);

  const daily: AttributionProductsDailyPoint[] = [...dailyByDate.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([date, metrics]) => ({
      date,
      ...serializeMetrics(metrics),
    }));
  const products: AttributionProductsProductRow[] = [...productsByAsin.values()]
    .sort((left, right) => {
      const byName: number = left.productName.localeCompare(right.productName);
      return byName === 0
        ? left.productAsin.localeCompare(right.productAsin)
        : byName;
    })
    .map((product) => ({
      productAsin: product.productAsin,
      productName: product.productName,
      productSlugs: [...product.productSlugs].sort(),
      ...serializeMetrics(product),
    }));
  const serializedTotals: AttributionProductsMetricSet =
    serializeMetrics(totals);

  return {
    query: input.query,
    totals: serializedTotals,
    daily,
    products,
    coverage: buildAttributionProductsCoverage(
      input.query.since,
      input.query.until,
      input.ingestWindows,
    ),
    freshness: buildAttributionProductsFreshness(
      input.lastSuccessfulAt,
      input.now,
      input.sourceKind,
    ),
    sourceKind: input.sourceKind,
    missingMetrics: serializedTotals.unitsSold === null ? ["unitsSold"] : [],
    currencyCode: "USD",
    marketplace: "AMAZON.COM",
    sourceTimezone: "America/Los_Angeles",
  };
}

export function buildAttributionProductsCoverage(
  since: string,
  until: string,
  windows: ReadonlyArray<AttributionProductsIngestWindow>,
): AttributionProductsCoverage {
  validateAttributionProductsDateRange(since, until);
  const coveredDates: Set<string> = new Set();

  for (const window of windows) {
    if (
      !isIsoDate(window.windowStart) ||
      !isIsoDate(window.windowEnd) ||
      window.windowStart > window.windowEnd
    ) {
      throw new Error("Attribution PRODUCTS ingest coverage is malformed.");
    }
    const clampedSince: string =
      window.windowStart < since ? since : window.windowStart;
    const clampedUntil: string =
      window.windowEnd > until ? until : window.windowEnd;
    if (clampedSince > clampedUntil) continue;

    for (const date of datesInclusive(clampedSince, clampedUntil)) {
      coveredDates.add(date);
    }
  }

  const missingDates: ReadonlyArray<string> = datesInclusive(
    since,
    until,
  ).filter((date) => !coveredDates.has(date));
  const missingRanges: Array<{ since: string; until: string }> = [];

  for (const date of missingDates) {
    const previous = missingRanges[missingRanges.length - 1];
    if (previous !== undefined && addUtcDays(previous.until, 1) === date) {
      previous.until = date;
    } else {
      missingRanges.push({ since: date, until: date });
    }
  }

  return {
    isComplete: missingRanges.length === 0,
    missingRanges,
  };
}

export function buildAttributionProductsFreshness(
  lastSuccessfulAt: Date | null,
  now: Date,
  sourceKind: AttributionProductsSourceKind,
): AttributionProductsFreshness {
  if (lastSuccessfulAt === null) {
    return { status: "missing", lastSuccessfulAt: null };
  }
  // Staleness is an age against an expected refresh interval, and a manual
  // import has none: it is exactly as current as the last export someone chose
  // to import. Ageing one into `stale` would raise a warning that can never be
  // cleared, which trains readers to ignore the notice on the API campaigns
  // where it does mean something. Report the manual origin instead.
  if (sourceKind === "manual-csv") {
    return {
      status: "manual",
      lastSuccessfulAt: lastSuccessfulAt.toISOString(),
    };
  }
  const ageMs: number = Math.max(0, now.getTime() - lastSuccessfulAt.getTime());
  const staleAfterMs: number =
    ATTRIBUTION_PRODUCTS_STALE_AFTER_HOURS * 60 * 60 * 1000;
  return {
    status: ageMs > staleAfterMs ? "stale" : "current",
    lastSuccessfulAt: lastSuccessfulAt.toISOString(),
  };
}

function emptyMutableMetrics(): MutableMetricSet {
  return {
    detailPageViews: 0,
    addToCarts: 0,
    purchases: 0,
    totalProductSalesCents: 0,
    unitsSold: 0,
    unitsSoldAvailable: true,
  };
}

function assertInsideReportWindow(
  date: string,
  query: AttributionProductsReportQuery,
): void {
  if (date < query.since || date > query.until) {
    throw new Error(
      `Attribution PRODUCTS row ${date} is outside the requested report window.`,
    );
  }
}

/**
 * The daily and per-product grains are separate queries over the same fact
 * rows read in one snapshot, so a disagreement means one of them lost or
 * duplicated rows. Refuse the report rather than render a chart and a table
 * that do not add up.
 *
 * The units total is compared only when both grains report it available, since
 * an unavailable one is discarded before it reaches the report. Today that is
 * belt and braces — within a source table units sold is either present on every
 * row or absent from every row, because the API column is `NOT NULL` and the
 * CSV importer's row type makes the value the literal `null`. But if a CSV
 * export ever supplied units for some rows and not others, a date-shaped
 * omission and an ASIN-shaped omission would zero out different subsets, and
 * comparing the two sums would fail on data that is merely partial rather than
 * wrong.
 */
function assertGrainsAgree(
  daily: MutableMetricSet,
  products: MutableMetricSet,
): void {
  const unitsDisagree: boolean =
    daily.unitsSoldAvailable !== products.unitsSoldAvailable ||
    (daily.unitsSoldAvailable && daily.unitsSold !== products.unitsSold);
  const disagrees: boolean =
    daily.detailPageViews !== products.detailPageViews ||
    daily.addToCarts !== products.addToCarts ||
    daily.purchases !== products.purchases ||
    daily.totalProductSalesCents !== products.totalProductSalesCents ||
    unitsDisagree;
  if (disagrees) {
    throw new Error(
      "Attribution PRODUCTS daily and per-product totals disagree.",
    );
  }
}

function metricsFromAggregateRow(
  row: AttributionProductsAggregateMetrics,
): MutableMetricSet {
  return {
    detailPageViews: parseAggregateCount(
      row.detailPageViews,
      "detail-page views",
    ),
    addToCarts: parseAggregateCount(row.addToCarts, "add-to-carts"),
    purchases: parseAggregateCount(row.purchases, "purchases"),
    totalProductSalesCents: parseCurrencyCents(row.totalProductSales),
    unitsSold:
      row.unitsSold === null
        ? 0
        : parseAggregateCount(row.unitsSold, "units sold"),
    unitsSoldAvailable: row.unitsSold !== null,
  };
}

function parseAggregateCount(value: string, label: string): number {
  if (!/^\d+$/.test(value)) {
    throw new Error(
      `Invalid aggregated Attribution PRODUCTS ${label}: ${value}`,
    );
  }
  const parsed: number = Number(value);
  assertSafeNonNegativeInteger(parsed, label);
  return parsed;
}

function addMetrics(
  target: MutableMetricSet,
  addition: MutableMetricSet,
): void {
  target.detailPageViews = safeAdd(
    target.detailPageViews,
    addition.detailPageViews,
  );
  target.addToCarts = safeAdd(target.addToCarts, addition.addToCarts);
  target.purchases = safeAdd(target.purchases, addition.purchases);
  target.totalProductSalesCents = safeAdd(
    target.totalProductSalesCents,
    addition.totalProductSalesCents,
  );
  target.unitsSold = safeAdd(target.unitsSold, addition.unitsSold);
  target.unitsSoldAvailable =
    target.unitsSoldAvailable && addition.unitsSoldAvailable;
}

function serializeMetrics(
  metrics: MutableMetricSet,
): AttributionProductsMetricSet {
  return {
    detailPageViews: metrics.detailPageViews,
    addToCarts: metrics.addToCarts,
    purchases: metrics.purchases,
    totalProductSales: metrics.totalProductSalesCents / 100,
    unitsSold: metrics.unitsSoldAvailable ? metrics.unitsSold : null,
  };
}

function parseCurrencyCents(value: string): number {
  const match: RegExpMatchArray | null = value.match(/^(\d+)(?:\.(\d{1,2}))?$/);
  if (match === null) {
    throw new Error(
      `Invalid stored Attribution PRODUCTS sales value: ${value}`,
    );
  }
  const whole: string | undefined = match[1];
  if (whole === undefined) {
    throw new Error(
      `Invalid stored Attribution PRODUCTS sales value: ${value}`,
    );
  }
  const fraction: string = (match[2] ?? "").padEnd(2, "0");
  const cents: number = Number(whole) * 100 + Number(fraction);
  assertSafeNonNegativeInteger(cents, "total product sales cents");
  return cents;
}

function safeAdd(left: number, right: number): number {
  const sum: number = left + right;
  if (!Number.isSafeInteger(sum)) {
    throw new Error("Attribution PRODUCTS aggregate exceeds safe precision.");
  }
  return sum;
}

function assertSafeNonNegativeInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`Invalid stored Attribution PRODUCTS ${label}.`);
  }
}

function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed: Date = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

function daysInclusive(since: string, until: string): number {
  const start: number = new Date(`${since}T00:00:00.000Z`).getTime();
  const end: number = new Date(`${until}T00:00:00.000Z`).getTime();
  return Math.floor((end - start) / 86_400_000) + 1;
}

function datesInclusive(since: string, until: string): ReadonlyArray<string> {
  const dates: string[] = [];
  let current: string = since;
  while (current <= until) {
    dates.push(current);
    current = addUtcDays(current, 1);
  }
  return dates;
}

function addUtcDays(date: string, days: number): string {
  const parsed: Date = new Date(`${date}T00:00:00.000Z`);
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}
