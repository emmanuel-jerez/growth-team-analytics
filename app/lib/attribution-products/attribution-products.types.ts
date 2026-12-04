export interface AttributionProductsCampaignIdentity {
  advertiserName: string;
  campaignId: string;
}

export interface AttributionProductsCampaignOption extends AttributionProductsCampaignIdentity {
  key: string;
}

export interface AttributionProductsReportQuery {
  campaign: AttributionProductsCampaignIdentity;
  since: string;
  until: string;
}

export interface AttributionProductsMetricSet {
  detailPageViews: number;
  addToCarts: number;
  purchases: number;
  totalProductSales: number;
  unitsSold: number | null;
}

export interface AttributionProductsDailyPoint extends AttributionProductsMetricSet {
  date: string;
}

export interface AttributionProductsProductRow extends AttributionProductsMetricSet {
  productAsin: string;
  productName: string;
  productSlugs: ReadonlyArray<string>;
}

export interface AttributionProductsMissingRange {
  since: string;
  until: string;
}

export interface AttributionProductsCoverage {
  isComplete: boolean;
  missingRanges: ReadonlyArray<AttributionProductsMissingRange>;
}

/**
 * How a campaign's rows reach the database. `api` campaigns are refreshed by
 * the daily PRODUCTS cron; `manual-csv` campaigns exist only because an
 * operator imported a Campaign product-report export. The CSV importer
 * namespaces its advertiser label, so a campaign identity is always exactly
 * one of these, never both.
 */
export type AttributionProductsSourceKind = "api" | "manual-csv";

export type AttributionProductsFreshnessStatus =
  "current" | "stale" | "manual" | "missing";

export interface AttributionProductsFreshness {
  status: AttributionProductsFreshnessStatus;
  lastSuccessfulAt: string | null;
}

export interface AttributionProductsReport {
  query: AttributionProductsReportQuery;
  totals: AttributionProductsMetricSet;
  daily: ReadonlyArray<AttributionProductsDailyPoint>;
  products: ReadonlyArray<AttributionProductsProductRow>;
  coverage: AttributionProductsCoverage;
  freshness: AttributionProductsFreshness;
  sourceKind: AttributionProductsSourceKind;
  missingMetrics: ReadonlyArray<"unitsSold">;
  currencyCode: "USD";
  marketplace: "AMAZON.COM";
  sourceTimezone: "America/Los_Angeles";
}

/**
 * Metric sums exactly as Postgres returns them from an aggregate query.
 * `sum()` over `bigint` and over `numeric` both come back as exact decimal
 * strings, so no value passes through a JavaScript number before the report
 * builder has validated it.
 *
 * `unitsSold` is `null` when the group contains any row that omitted units
 * sold — the same "unavailable, not zero" meaning the per-row column carries.
 * Only the manual CSV source can produce it.
 */
export interface AttributionProductsAggregateMetrics {
  detailPageViews: string;
  addToCarts: string;
  purchases: string;
  totalProductSales: string;
  unitsSold: string | null;
}

/** One `GROUP BY date` row from a single Attribution PRODUCTS source table. */
export interface AttributionProductsDailyAggregateRow extends AttributionProductsAggregateMetrics {
  date: string;
}

/**
 * One `GROUP BY product_asin, product_name, product_slug` row from a single
 * source table. `latestDate` is the group's newest fact date, which is what
 * decides whose title an ASIN reports after a source renames it.
 */
export interface AttributionProductsProductAggregateRow extends AttributionProductsAggregateMetrics {
  productAsin: string;
  productName: string;
  productSlug: string | null;
  latestDate: string;
}

export interface AttributionProductsIngestWindow {
  windowStart: string;
  windowEnd: string;
}
