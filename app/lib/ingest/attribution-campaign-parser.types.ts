/**
 * Public types for the Amazon Attribution campaign-name parser.
 *
 * The parser enforces the structured grammar
 * `PRODUCT_PLATFORM_[VARIANT_]COUNTRY_DATE` documented in the
 * Attribution spike findings. Anything that fails to parse is dropped
 * at ingest, which covers both Q2 (PR campaigns) and Q4 (unstructured
 * names like email/SMS/Linkpop/BrandRamp/etc.). Structured Amazon ADVT
 * influencer campaigns are not dropped: they parse normally, with the
 * `INFLUENCER` marker living in the ad-group name, and only unstructured
 * influencer campaign IDs fall under Q4.
 */

export type AttributionPlatform = "META" | "TIKTOK";

export type AttributionCountry = "USA";

export type AttributionChannelSlug = "meta" | "tiktok";

export interface ParsedAttributionCampaign {
  /**
   * Raw uppercase product token from the campaign name (e.g.
   * `"BELLYCREAM"`, `"SCULPTINGDUO"`).
   */
  productToken: string;
  /**
   * `products.slug` resolved from `productToken` via the seed.ts lookup.
   */
  productSlug: string;
  platform: AttributionPlatform;
  /**
   * Optional variant tokens joined with `_` (e.g. `"INSTANT_EXPERIENCE"`).
   * `null` when there is no variant slot, including the tolerated
   * empty-variant case `NECKCREAM__META_USA_20260415`.
   */
  variant: string | null;
  /**
   * `channels.slug`. Both `META` and `TIKTOK` (with or without an
   * `INSTANT_EXPERIENCE` variant) collapse to their lowercase slug —
   * TikTok Instant Experience and in-feed TikTok share the channel.
   */
  channelSlug: AttributionChannelSlug;
  country: AttributionCountry;
  /** ISO date string (`YYYY-MM-DD`) parsed from the trailing `YYYYMMDD`. */
  date: string;
}
