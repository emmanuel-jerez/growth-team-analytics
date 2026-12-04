import type { AttributionPlatform } from "~/lib/ingest/attribution-campaign-parser.types";

export type AttributionLevel = "summary" | "adgroups";

/**
 * Per-(date, productSlug) bucket of attribution metrics for a single
 * platform. Sums collapse multiple ad groups for the same product on
 * the same day into a single cell.
 */
export interface FunnelDayCell {
  clickThroughs: number;
  revenueWithBrb: number;
  adSpend: number | null;
  impressions: number | null;
  adClicks: number | null;
}

export interface FunnelAdGroupMetrics {
  clickThroughs: number;
  detailPageViews: number;
  addToCarts: number;
  purchases: number;
  unitsSold: number;
  revenueWithBrb: number;
  adSpend: number | null;
  impressions: number | null;
  adClicks: number | null;
  epv: number | null;
  roas: number | null;
}

export interface FunnelAdGroupRow extends FunnelAdGroupMetrics {
  date: string;
  canonicalAdGroupKey: string;
  adGroupName: string;
  rawAdGroupNames: ReadonlyArray<string>;
  /**
   * False when a row exists only because platform spend was reported. Funnel
   * counts and revenue then remain display-compatible zeroes but are not
   * available Attribution dimensions.
   */
  hasAttributionData?: boolean;
}

export type FunnelTemperatureBucketId = "top" | "bottom" | "influencer";

export interface FunnelTemperatureBucket extends FunnelAdGroupMetrics {
  id: FunnelTemperatureBucketId;
  label: string;
}

/**
 * Identifier for a funnel column group in the wide grid. One per
 * product table (Meta Neck/Belly/Arm/Eye Gel/Bundles, TikTok
 * Neck/Eye Gel).
 */
export interface FunnelTable {
  id: string;
  label: string;
  platform: AttributionPlatform;
  /** Product slugs aggregated under this table. Most tables have one;
   *  Meta Bundles aggregates the bundle SKUs. */
  productSlugs: ReadonlyArray<string>;
}
