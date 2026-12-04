/**
 * Shared types for the ingest layer. Phase 1 defines only the source
 * identifier vocabulary so exploration scripts and the `ingest_runs`
 * table use the same strings. Real ingest payload types will land in
 * Phase 2 once we have actual API responses to model against.
 */

export type IngestSource =
  | "meta_ads"
  | "tiktok_ads"
  | "amazon_spapi"
  | "amazon_attribution"
  | "amazon_attribution_products"
  | "amazon_attribution_products_csv"
  | "amc"
  | "intelligems"
  | "northbeam"
  | "spend_reconciliation"
  | "manual"
  | "legacy_sheet";
