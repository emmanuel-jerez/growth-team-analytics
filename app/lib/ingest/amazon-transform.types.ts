/**
 * Types for the Amazon SP-API → `daily_summary` transform.
 *
 * Kept structurally minimal so this module depends on no Zod schema from
 * `amazon-spapi-client.server.ts` and can be imported by the ingest path
 * without pulling in network code.
 */

/**
 * Currency code Amazon returns for the US (`ATVPDKIKX0DER`)
 * marketplace. The transform hard-asserts this — it is the guard
 * against `AMAZON_SP_API_MARKETPLACE_IDS` being silently widened to
 * include CA/MX/BR before the FX policy is settled.
 */
export const US_MARKETPLACE_ID = "ATVPDKIKX0DER" as const;
export type UsMarketplaceId = typeof US_MARKETPLACE_ID;

/**
 * Marketplace currency code we accept. The CA payload (`CAD`) and
 * MX/BR payloads must never reach this transform until FX policy
 * lands.
 */
export type AcceptedCurrencyCode = "USD";

export interface AmazonMoney {
  amount: number;
  currencyCode: string;
}

export interface SalesByDate {
  orderedProductSales?: AmazonMoney | undefined;
  orderedProductSalesB2B?: AmazonMoney | undefined;
}

export interface SalesByAsin {
  orderedProductSales?: AmazonMoney | undefined;
  orderedProductSalesB2B?: AmazonMoney | undefined;
  unitsOrdered?: number | undefined;
  unitsOrderedB2B?: number | undefined;
}

export interface SalesAndTrafficByDateRow {
  date: string;
  salesByDate?: SalesByDate | undefined;
}

export interface SalesAndTrafficByAsinRow {
  childAsin?: string | undefined;
  salesByAsin?: SalesByAsin | undefined;
}

/**
 * Structural subset of the `GET_SALES_AND_TRAFFIC_REPORT` payload
 * that the transform reads. The full schema (with traffic, etc.) lives
 * in the SP-API client.
 */
export interface SalesAndTrafficReportForTransform {
  salesAndTrafficByDate?: SalesAndTrafficByDateRow[] | undefined;
  salesAndTrafficByAsin?: SalesAndTrafficByAsinRow[] | undefined;
}

/**
 * One row of the `daily_summary.total_amazon_revenue` write target.
 *
 * - `date` is the marketplace-local calendar date as Amazon returns
 *   it (`YYYY-MM-DD`).
 * - `totalAmazonRevenue` is the B2C + B2B sum, formatted as a
 *   `numeric(12, 2)`-shaped string (always two decimal places, no
 *   thousands separators, no currency symbol).
 * - `currencyCode` is asserted, never inferred — `"USD"` for the US
 *   marketplace.
 */
export interface DailyAmazonRevenueRow {
  date: string;
  totalAmazonRevenue: string;
  currencyCode: AcceptedCurrencyCode;
}

/**
 * One transformed child-ASIN revenue row before DB lookup. The ingest DAO maps
 * `childAsin` through `product_external_ids` and aggregates mapped products
 * before writing `daily_product_revenue`.
 */
export interface DailyAmazonAsinRevenueRow {
  date: string;
  childAsin: string;
  revenue: string;
  unitsSold: number;
  currencyCode: AcceptedCurrencyCode;
}

export interface ToDailySummaryRevenueRowsOptions {
  expectedMarketplaceId: UsMarketplaceId;
}

export interface ToDailyAmazonAsinRevenueRowsOptions {
  expectedMarketplaceId: UsMarketplaceId;
  date: string;
}
