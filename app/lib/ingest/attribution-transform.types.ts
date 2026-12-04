/**
 * Types for the Amazon Attribution `PERFORMANCE` (groupBy=ADGROUP) →
 * `daily_attribution_performance` transform.
 *
 * The transform stays free of DB and network imports so it can be
 * called by the eventual orchestrator and by exploration scripts
 * alike.
 */

import type {
  AttributionChannelSlug,
  AttributionCountry,
  AttributionPlatform,
} from "./attribution-campaign-parser.types";

/**
 * Single entry from `POST /attribution/report` with
 * `reportType: "PERFORMANCE"` and `groupBy: "ADGROUP"`.
 *
 * Note: every metric value is returned as a string — including
 * decimals — and `adGroupId`/`campaignId` are the human-readable
 * names, not opaque IDs.
 */
export interface AttributionReportEntry {
  date: string;
  campaignId: string;
  adGroupId: string;
  publisher: string;
  advertiserName?: string | undefined;
  "Click-throughs": string;
  attributedDetailPageViewsClicks14d: string;
  attributedAddToCartClicks14d: string;
  attributedPurchases14d: string;
  unitsSold14d: string;
  attributedSales14d: string;
  totalAttributedSales14d: string;
  brb_bonus_amount?: string | null | undefined;
}

/**
 * One row of the `daily_attribution_performance` write target.
 *
 * Money columns are formatted as `numeric(12, 2)`-shaped strings
 * (always two decimals). Count columns are integers. `productSlug`,
 * `channelSlug`, and `country` are derived from the campaign-name
 * parser so downstream queries can filter without re-parsing.
 */
export interface AttributionPerformanceRow {
  date: string;
  campaignId: string;
  adGroupId: string;
  publisher: string;
  campaignName: string;
  adGroupName: string;
  canonicalAdGroupKey: string;
  canonicalAdGroupName: string;
  clickThroughs: number;
  detailPageViews: number;
  addToCarts: number;
  purchases: number;
  unitsSold: number;
  attributedSales: string;
  totalAttributedSales: string;
  brbBonusAmount: string | null;
  productSlug: string;
  channelSlug: AttributionChannelSlug;
  platform: AttributionPlatform;
  country: AttributionCountry;
}

export interface TransformAttributionRowsResult {
  rows: AttributionPerformanceRow[];
  /**
   * Count of API entries dropped because their `campaignId` did not
   * match the structured campaign-naming grammar (Q2 PR exclusion +
   * Q4 unstructured exclusion in the spike findings).
   */
  droppedUnstructured: number;
}
