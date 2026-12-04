/**
 * Public types for the Meta UI–form ("FB Report Campaign Name") parser.
 *
 * Grammar (see `docs/campaign-naming-grammar.md` §"Meta UI form"):
 *
 *   [Product] - [Stage] - [Language] - [Channel] - [Country][ Influencer campaign]?
 *
 * Example: `Neck Cream - TOF - English - Meta - USA Influencer campaign`.
 *
 * The parser drops (returns `null`) on names that don't match the shape —
 * mirrors the Amazon Attribution parser's behavior so the Meta ingest can
 * silently skip unstructured campaigns — and throws `CampaignNameParseError`
 * on names that match the shape but carry an unknown product or country
 * token (the "marketing launched a new SKU and forgot to tell engineering"
 * case).
 */

export type MetaCountryCode = "USA" | "CAN";

export type MetaChannelSlug = "meta";

export interface ParsedMetaReportName {
  /**
   * Raw product display segment as it appeared in the campaign name
   * (e.g. `"Neck Cream"`, `"Sculpting Duo"`).
   */
  productDisplay: string;
  /**
   * `products.slug` resolved from `productDisplay` via the seed.ts lookup.
   */
  productSlug: string;
  /**
   * Funnel-stage token, uppercased (e.g. `"TOF"`, `"BOF"`, `"PROSPECT"`).
   * Per the grammar doc, this is a free enum — the parser normalizes case
   * but does not enforce membership.
   */
  funnelStage: string;
  /**
   * Language token, uppercased (e.g. `"ENGLISH"`, `"SPANISH"`). Not enforced
   * against an allow-list — new languages may appear before the schema
   * catches up.
   */
  language: string;
  channelSlug: MetaChannelSlug;
  countryCode: MetaCountryCode;
  isInfluencer: boolean;
}
