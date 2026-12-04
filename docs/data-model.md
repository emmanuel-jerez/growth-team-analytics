# Data Model

> Reference for the DB schema, fact-table grain, and the crosswalk from
> campaign-name tokens to columns. Source of truth for the schema itself is
> [`app/lib/db/schema.ts`](../app/lib/db/schema.ts) — this doc explains the
> intent, the grain, and how external data lands in it.

Pair this with [`docs/campaign-naming-grammar.md`](./campaign-naming-grammar.md)
when writing ingest code.

---

## Tables at a glance

| Table                                          | Grain                                                                   | PK                                                   | Purpose                                                                                                                                  |
| ---------------------------------------------- | ----------------------------------------------------------------------- | ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `products`                                     | one row per SKU                                                         | `slug`                                               | Lookup, keyed by stable text slug                                                                                                        |
| `channels`                                     | one row per ad platform                                                 | `slug`                                               | Lookup                                                                                                                                   |
| `sales_channels`                               | one row per sales channel                                               | `slug`                                               | Lookup for seller/direct-to-consumer demand channels; separate from ad platforms                                                         |
| `countries`                                    | one row per market                                                      | `code`                                               | Lookup                                                                                                                                   |
| `product_external_ids`                         | one row per `(source, external id)`                                     | `(source, external_id)`                              | Durable child-ASIN → product mapping that lets Amazon reports resolve to seeded products                                                 |
| `destination_url_mappings`                     | one row per registered destination URL                                  | `id` (uuid)                                          | App-owned URL → `(channel, country, product)` registry behind URL-matched Meta spend                                                     |
| `destination_url_mapping_snapshots`            | one row per mapping write                                               | `id` (uuid)                                          | Audit history of destination-mapping edits with actor, reason, and the pre-change snapshot                                               |
| `meta_ad_group_url_mappings`                   | one row per `(channel, URL, effective_from)`                            | `(channel_slug, destination_url, effective_from)`    | Effective-dated URL → canonical Attribution ad-group registry for ad-group-level spend                                                   |
| `meta_url_mapping_exceptions`                  | one row per reviewed exception                                          | `id` (uuid)                                          | Operator decisions for URLs that need review, exclusion, or a coverage-only override                                                     |
| `meta_ad_creative_url_cache`                   | one row per Meta ad id                                                  | `ad_id`                                              | Cross-run creative payload cache, used only when ad insights omit a destination URL                                                      |
| `daily_ad_group_performance`                   | one row per `(date, channel, ad group)`                                 | `(date, channel_slug, canonical_ad_group_key)`       | Ad-group-grain spend and delivery; revenue and ROAS deliberately absent                                                                  |
| `intelligems_attribution_crosswalk`            | one row per effective `maas` tag identity                               | `id` (uuid)                                          | Effective-dated tag → campaign/ad-group identity; conflicts fail closed rather than overwrite                                            |
| `daily_summary`                                | one row per calendar day                                                | `date`                                               | Headline daily metrics — Amazon revenue plus hand-entered notes and contribution margin; the ad-spend and MER columns have no writer yet |
| `daily_product_revenue`                        | one row per `(date, product)`                                           | `(date, product_slug)`                               | Amazon revenue per ASIN/day, hydrated from Data Kiosk child-ASIN rows mapped to internal products.                                       |
| `weekly_amc_purchase_facts`                    | one row per `(week_start, product?)`                                    | unique ISO-week + product                            | AMC total and ad-exposed purchase cohorts; `product_slug = NULL` is the explicit account total.                                          |
| `weekly_amc_shopping_insight_facts`            | one row per `(week_start, product?)`                                    | unique ISO-week + product                            | AMC Shopping Insights detail-page-view and session aggregates; `NULL` is the account total.                                              |
| `weekly_tiktok_activity_facts`                 | one row per ISO week                                                    | `week_start`                                         | TikTok paid spend, organic post count, and video views.                                                                                  |
| `tiktok_halo_baselines`                        | one row per baseline period and `(product?)`                            | `id` (uuid)                                          | Locked weekly organic-sales baselines; `product_slug = NULL` is the account baseline.                                                    |
| `reliability_windows`                          | one row per date-ranged condition                                       | `id` (uuid)                                          | Buy-box loss and future data-quality windows that annotate report reliability.                                                           |
| `daily_unit_sales`                             | one row per `(date, product, sales_channel)`                            | `(date, product_slug, sales_channel_slug)`           | Ordered units sold by sales channel, initially Amazon Data Kiosk ordered units for mapped child ASINs                                    |
| `daily_unit_demand_forecasts`                  | one row per `(date, product, sales_channel)`                            | `(date, product_slug, sales_channel_slug)`           | Editable daily unit-demand forecast with Clerk audit fields                                                                              |
| `daily_ad_performance`                         | one row per `(date, channel, country, product)`                         | `(date, channel_slug, country_code, product_slug)`   | Ad spend + ad-attributed revenue                                                                                                         |
| `daily_northbeam_ad_performance`               | one row per `(date, platform, campaign, ad set, ad, attribution tuple)` | same eight columns                                   | Northbeam Data Export facts at its own ad-level grain; joins to Meta on the platform ad id                                               |
| `channel_targets`                              | one row per `(channel, country, product?, effective_from)`              | `id` (uuid)                                          | Time-versioned ROAS targets; `product_slug = NULL` is a fallback                                                                         |
| `daily_attribution_performance`                | one row per `(date, canonical_ad_group_key, publisher)`                 | `(date, canonical_ad_group_key, publisher)`          | Amazon Attribution API rows — clicks, DPVs, ATCs, purchases, attributed sales, BRB                                                       |
| `daily_attribution_product_performance`        | one row per API product dimension                                       | API natural key                                      | Amazon Attribution PRODUCTS API facts, including promoted/Brand Halo conversion type                                                     |
| `daily_attribution_product_csv_performance`    | one row per `(date, imported campaign, ASIN)`                           | `(date, advertiser_name, campaign_id, product_asin)` | Manual Campaign product-report CSV totals; source filename and missing units-sold semantics are retained                                 |
| `daily_attribution_revenue` (view)             | same grain as `daily_attribution_performance`                           | —                                                    | BRB-inclusive revenue projection; the only legal read path for ROAS on Attribution-backed channels                                       |
| `meta_url_spend_coverage_diagnostics`          | one row per `(ingest run, date, ad, destination URL candidate)`         | `id` (uuid)                                          | Meta URL-spend coverage diagnostics explaining matched, unmapped, ambiguous, and product-only spend                                      |
| `daily_spend_coverage`                         | one row per `(reconciliation run, date, channel, country)`              | `id` (uuid)                                          | Per-day evidence of whether in-scope spend facts existed, backing resolved `daily_summary` spend                                         |
| `cro_split_tests`                              | one row per CRO split-test window                                       | `id`                                                 | Date-bounded control URL mapping for split tests                                                                                         |
| `cro_split_test_members`                       | one row per control/variant Attribution member                          | `id`                                                 | Exact Amazon Attribution campaign/ad-group members linked to a CRO split test                                                            |
| `cro_split_test_snapshots`                     | one row per derived CRO reconciliation write                            | `id`                                                 | Audit snapshots with Clerk actor and change reason for Intelligems-driven CRO row changes                                                |
| `intelligems_experience_snapshots`             | one row per latest synced Intelligems experience                        | `experience_id`                                      | Validated, sanitized raw Intelligems experience configuration for QA and later comparison                                                |
| `intelligems_split_url_members`                | one row per synced Intelligems variation redirect                       | `id` (uuid)                                          | Flattened split URL redirect members, scoped to the latest synced experience                                                             |
| `intelligems_member_resolution_observations`   | one row per `(experience, variation, redirect, ingest run)`             | `id` (uuid)                                          | Append-only live URL and Attribution identity evidence independent of latest snapshots                                                   |
| `intelligems_experience_dispositions`          | one row per disposition decision                                        | `id` (uuid)                                          | Immutable ignore, non-Attribution exclusion, and default-override history with actor and reason                                          |
| `intelligems_automation_attempts`              | one row per `(experience, fingerprint)`                                 | `id` (uuid)                                          | De-duplicated reconciliation outcomes, typed blocks, and notification state                                                              |
| `ingest_runs`                                  | one row per attempted sync                                              | `id` (uuid)                                          | Audit log: did it run, when, did it succeed                                                                                              |
| `attribution_product_csv_campaign_ingest_runs` | one row per successful CSV import run                                   | `ingest_run_id` (uuid, FK to `ingest_runs`)          | Immutable run → campaign identity so a replaced window stays visible for coverage and freshness                                          |
| `operational_incidents`                        | one row per alerted failure or mapping proposal                         | `id` (uuid)                                          | Operational ledger: what an operator was told about, which Slack thread it was told in, and how it resolved                              |

## Lookups (slug/code-keyed)

The lookup tables use **stable text PKs** so fact-table queries read
naturally without joins:

```sql
-- No join required:
SELECT * FROM daily_ad_performance
WHERE channel_slug = 'meta' AND country_code = 'USA';
```

Adding a new product / channel / country is one INSERT in
[`seed.ts`](../app/lib/db/seed.ts), no migration needed.

| Table                 | Slug examples (canonical)                                                                                                                                    |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `products.slug`       | `neck_cream`, `belly_cream`, `arm_cream`, `eye_gel`, `neck_2_pack`, `sculpting_duo`, `butt_cream`, `antiwrinkle_cream`, `confidence_kit`, `repeat_customers` |
| `channels.slug`       | `meta`, `tiktok`                                                                                                                                             |
| `sales_channels.slug` | `amazon`                                                                                                                                                     |
| `countries.code`      | `USA`, `CAN`                                                                                                                                                 |

## Fact tables

### `daily_summary.total_amazon_revenue` (the headline column)

- **Source:** Amazon Data Kiosk `salesAndTrafficTrends`, requested with
  daily aggregation, the US marketplace, and the mapped child ASIN catalog from
  `product_external_ids`. Sum `orderedProductSales` (B2C) +
  `orderedProductSalesB2B`.
- **Grain:** one row per calendar day for mapped child-ASIN revenue. This is
  the Data Kiosk replacement for the legacy sheet's "Total Amazon Revenue"
  column. Data Kiosk failures fail the ingest run instead of switching sources.
- **Currency:** `numeric(12, 2)`, **USD, US-only ingest** (confirmed
  2026-05-01). CA is deliberately deferred until there's a real
  reason to surface CAD revenue; adding it back requires picking an
  FX policy first.
- **Hydration:** written by the Amazon ingest job; may also be hand-edited for
  backfills. Per-day storage is intentional even though derivable, so the figure
  recorded **on that day** is preserved if upstream data later mutates.

### `daily_product_revenue`

- **Source:** Amazon Data Kiosk `salesAndTrafficTrends`, requested with
  daily aggregation, child-ASIN aggregation, the US marketplace, and the
  mapped child ASIN catalog from `product_external_ids`.
- **Grain:** child-ASIN × day rows are aggregated to one
  `(date, product_slug)` row after mapping each Amazon child ASIN to an
  internal product. This replaces the wide "per product" columns of the
  legacy sheet (Neck Cream / Belly Cream / ...).
- **`revenue`**: `numeric(12, 2)`, USD-only in the current US ingest.
  The transform rejects non-USD Data Kiosk rows.
- **Operational checks:** multi-day Amazon ingest logs date coverage,
  mapped child-ASIN coverage, and ASIN-to-product mapping coverage before
  writing rows. Missing Data Kiosk documents or unmapped returned ASINs
  are surfaced in ingest logs instead of disappearing silently.

### TikTok halo measurement facts

- **`weekly_amc_purchase_facts`:** AMC Retail Purchases weekly total and
  ad-exposed cohorts. Organic sales and purchasers are always derived as total
  minus ad-exposed; they are not stored redundantly. Each `week_start` must be
  an ISO Monday. A nullable `product_slug` is an explicit account-level total,
  not an unknown SKU, and is unique alongside product-specific rows through
  `NULLS NOT DISTINCT`.
- **`weekly_amc_shopping_insight_facts`:** AMC Shopping Insights weekly
  detail-page-view and session aggregates at that same account-or-product
  grain. It supports interpretation of the organic cohort but does not alter
  the purchase-cohort calculation.
- **`weekly_tiktok_activity_facts`:** weekly paid spend, organic posts, and
  video views. The later TikTok API ingest owns writes; halo ROAS remains a
  query-time calculation.
- **`tiktok_halo_baselines`:** durable, locked weekly organic-sales reference
  values for a stated full-week period. The initial stakeholder-selected
  account baseline is Apr 6 through May 31, 2026 (eight ISO weeks). Reporting
  selects one configured baseline period, then the baseline with the exact
  matching account-or-product scope; a missing or duplicate scope fails
  calculation instead of reusing the account baseline for an SKU row. Multiple
  distinct periods can coexist, while same-period revisions require a future
  versioning contract.
- **`reliability_windows`:** inclusive date ranges such as buy-box loss. A
  nullable `product_slug` marks an account-wide condition; a populated slug
  applies only to that product. Reporting flags every matching, overlapping ISO
  week but never removes it from the displayed series.

### `daily_unit_sales`

- **Source:** Amazon Data Kiosk `salesAndTrafficTrends`, requested with
  daily aggregation, child-ASIN aggregation, the US marketplace, and the
  mapped child ASIN catalog from `product_external_ids`.
- **Grain:** child-ASIN × day rows are aggregated to one
  `(date, product_slug, sales_channel_slug)` row after mapping each Amazon
  child ASIN to an internal product. Version 1 writes only
  `sales_channel_slug = 'amazon'`.
- **`units_sold`:** Amazon ordered units, summed as B2C `unitsOrdered` plus
  B2B `unitsOrderedB2B` when B2B units are present.
- **Operational checks:** uses the same mapped child-ASIN coverage and
  unmapped-ASIN warnings as `daily_product_revenue`.

### `daily_unit_demand_forecasts`

- **Source:** operator edits through the protected Unit Demand Dashboard action,
  including inline edits, same-value date ranges, and audited CSV imports.
- **Product scope:** sellable products only. Analytics-only audience segments
  such as `repeat_customers` remain valid product-dimension values elsewhere
  but are excluded from Unit Demand forecasts.
- **Grain:** one row per `(date, product_slug, sales_channel_slug)`, matching
  `daily_unit_sales` so variance and future daily planning can be computed at
  the primary dashboard grain.
- **`forecasted_units`:** non-negative integer forecast for that product,
  sales channel, and calendar day.
- **CSV import:** use the dashboard's downloadable
  `public/templates/unit-demand-forecasts.csv` shape. `Date`, `Product`, and
  `Forecasted Units` are required; `Sales Channel` is optional and defaults to
  Amazon. Imports are limited to 1,000 rows and are all-or-nothing after
  duplicate-key, file-shape, and forecast-domain validation.
- **Audit:** every write records the Clerk user ID and optional email that made
  the edit, plus `updated_at`. The protected route action checks app-owned
  Clerk session access scopes before writes reach this table.

### `daily_ad_performance`

- **Source:** Meta Ads URL-matched spend ingest writes matched Meta rows today;
  broader Meta/TikTok ingest remains pending.
- **Grain:** `(date, channel, country, product)`. This is the same tuple
  the campaign-name parser produces — see crosswalk below.
- **`ad_spend` / `ad_revenue`**: stored. **ROAS is not stored**, by design:
  computed in queries. Targets live in `channel_targets`.
- **ROAS formula** (Meta and TikTok Instant Experience, both Attribution-backed):
  `(ad_revenue + COALESCE(brb_bonus_amount, 0)) / NULLIF(ad_spend, 0)`.
  BRB (Brand Referral Bonus) is part of the numerator for any
  Attribution-derived channel — confirmed by marketing 2026-05-06.
  `brb_bonus_amount` lives on `daily_attribution_performance` (nullable);
  use the `daily_attribution_revenue.revenue_with_brb` view rather than
  computing the sum yourself.

### `daily_northbeam_ad_performance`

- **Source:** Northbeam Data Export API, ad-level. Written daily at 14:30 UTC
  by `/api/cron/northbeam-ingest`, which replaces a trailing 14-day window, and
  by the same code path when run manually or as a backfill. See
  [`northbeam-ingest-runbook.md`](./northbeam-ingest-runbook.md).
- **Grain:** `(date, platform, campaign_id, ad_set_id, ad_id)` plus the
  attribution tuple `(attribution_model, attribution_window_days,
accounting_mode)`. All eight columns are the primary key. `(date, platform,
ad_id)` is **not** unique: Northbeam returns non-ad rows for email flows,
  SMS, and organic traffic with an empty `ad_id`, and those collide with one
  another.
- **`platform`** holds Northbeam's raw internal code (`fb`, `adwords`,
  `tiktok_gmv`, ...), not the friendly name its breakdown endpoint shows, and
  occasionally a JSON blob such as `{"medium":"sms","source":"..."}`. Stored
  verbatim.
- **Joining to Meta:** for `platform = 'fb'`, `ad_id` is Meta's own ad id, so
  this table joins `meta_ad_creative_url_cache` and the URL-matched spend
  machinery directly.
- **Every metric column is `numeric`, including the count-shaped ones.**
  Multi-touch attribution splits an event across touchpoints, so `transactions`
  and `impressions` both arrive fractional in real exports. **No ROAS or CAC
  column**, per the same rule as `daily_ad_performance`, even though Northbeam
  reports both.
- **Restatement:** Northbeam revises recent days as modeled conversions settle,
  so a run replaces its whole fetched window rather than upserting — a revision
  can drop an ad as well as change one. The attribution tuple is part of row
  identity so a second model or window can land beside the first.

### `meta_url_spend_coverage_diagnostics`

- **Source:** Meta URL-matched spend ingest, written for each spend-bearing
  Meta ad/day processed by a specific `ingest_runs.id`.
- **Grain:** one row per destination URL candidate found on a spend-bearing
  ad/day. If no URL is found on the ad row or creative fallback, ingest writes
  one diagnostic row with a `NULL` destination URL so missing-url spend remains
  queryable.
- **Purpose:** diagnostics only. These rows explain coverage and review status;
  they do not replace `daily_ad_performance`, `daily_ad_group_performance`, or
  any Attribution revenue table.
- **Coverage fields:** normalized URL, raw URL sample, campaign/ad set/ad IDs
  and names, spend, impressions, clicks, optional outbound clicks, optional
  landing-page views, match status, matched product bucket, matched canonical
  ad-group key, and a marketer-readable review reason.
- **Status grain:** `match_status` is per destination URL candidate, while
  fact-table writes still use the existing ad-level ambiguity rules. A single
  ad can therefore produce separate diagnostic rows such as
  `ad_group_matched`, `product_only`, and `unmapped`.
- **Candidate fields:** `product_match_candidates` and
  `ad_group_match_candidates` preserve the bucket/key set considered for that
  destination URL candidate during ingest. Ambiguous diagnostics use these
  immutable JSONB arrays so later review pages do not need to replay matching
  against mutable mapping tables.
- **Spend semantics:** `ad_spend` is the full Meta ad/day spend repeated on
  each destination URL candidate row. URL-candidate rows are diagnostic, not
  additive; coverage summaries that roll up by URL must dedupe by
  `(ingest_run_id, date, ad_id)` or intentionally apply their own allocation
  rule.
- **Failure semantics:** diagnostics are written before aggregate fact rows.
  If a later write fails, `commitFailure` deletes diagnostics for that run, and
  fact upserts remain bundled with the final succeeded-run update.
  Reporting consumers should join `ingest_runs` and read diagnostics only from
  `status = 'succeeded'` runs.
- **Optional action metrics:** outbound clicks and landing-page views are stored
  when present in source rows. The default Meta API request shape is not
  broadened in this MR.
- **Statuses:** `ad_group_matched`, `product_only`, `unmapped`, `ambiguous`,
  and reserved generic `matched`. Later UI and stale-key checks should read
  these rows instead of scraping ingest logs.

### `daily_spend_coverage`

- **Source:** the daily spend reconciliation backfill
  (`pnpm attribution:spend-coverage:backfill`) against the development
  database, written per run against an `ingest_runs` row with source
  `spend_reconciliation`. A production wrapper is intentionally deferred to
  the operator-backfill work.
- **Grain:** one row per `(reconciliation run, date, channel, country)`, for
  every in-window date — so a date with no facts is recorded as
  `covered = false`, not omitted.
- **Purpose:** durable evidence only. `daily_summary.total_ad_spend` stays null
  (invariant 6); the dashboard resolves spend at read time and these rows record
  what the resolution was allowed to see. Nothing reads them yet; MR 4's
  operator coverage surface is the intended consumer.
- **Current presentation:** the resolved scope is mapped Meta/USA spend while
  the numerator remains whole-account USA Amazon revenue. The dashboard
  therefore labels the result **Amazon revenue ÷ mapped Meta/USA spend**, not
  cross-channel MER, until TikTok spend coverage exists.
- **Coverage fields:** `covered` mirrors `spend_fact_count > 0`, `spend` is the
  summed non-null `ad_spend` for the pair that day (null when uncovered), and
  `spend_fact_count` counts `daily_ad_performance` rows with a non-null
  `ad_spend`. A CHECK keeps `covered` and `spend_fact_count` consistent.
- **Zero-spend evidence:** a URL-mapped Meta row with `ad_spend = 0` is retained
  in `daily_ad_performance`, so it establishes a covered $0 day. An absent,
  unmapped, or ambiguous row remains uncovered rather than being silently
  treated as zero.
- **Scope grain caveat:** coverage is decided per `(channel, country)` while the
  facts are per product, so a date where only some products have landed still
  reads `covered`. The resolved total is a floor, not a guaranteed total.
- **Idempotency:** append-only and idempotent by conclusion. Each run inserts a
  fresh `ingest_runs` row plus its coverage rows; the latest run for a window is
  authoritative, and `commitFailure` deletes the run's rows on failure.
- **Status semantics:** a window with any uncovered day finishes `partial`, never
  `succeeded`, so a partial window cannot read as complete. Unlike every other
  source, `partial` here is an expected outcome (trailing dates are normally
  uncovered), so `agent-tools/ingest-health.server.ts` excludes it from
  `problemRuns` while still reporting a `failed` reconciliation run.

### `daily_attribution_performance`

- **Source:** Amazon Attribution API (`POST /attribution/report`,
  `reportType: PERFORMANCE`, `groupBy: "ADGROUP"`, trailing 7-day window).
  Hydrated by `attribution-ingest.server.ts`.
- **Grain:** `(date, canonical_ad_group_key, publisher)`.
  `canonical_ad_group_key` combines campaign context with the normalized
  base ad-group label, so trailing operational tracking suffixes such as
  `_NCBE1002` and `_1002` do not create duplicate analytical ad groups.
  `publisher` is in the PK because a single ad group can produce rows
  from multiple placement surfaces (`Meta`, `TikTok`, `Instagram`,
  `About`, …).
- **Stored metrics:** `click_throughs`, `detail_page_views`,
  `add_to_carts`, `purchases`, `units_sold`, `attributed_sales`,
  `total_attributed_sales`, `brb_bonus_amount`. Computed metrics
  (EPV, conversion rate, ATC rate) are NOT stored — derived in queries.
- **`campaign_name` / `ad_group_name`** are kept verbatim from the API
  for display/audit (see
  [`docs/campaign-naming-grammar.md`](./campaign-naming-grammar.md)).
- **`channel_slug` / `country_code` / `product_slug`** are denormalized from
  the structured campaign-name parser at ingest time. Dashboard and reporting
  reads filter these columns directly instead of fetching a full month and
  reparsing campaign names in TypeScript.
- **Read path:** prefer the `daily_attribution_revenue` view. See
  invariant 8 in [`AGENTS.md`](./AGENTS.md).
- **Marketplace scope:** US-only. Ingest is pinned to a single Amazon
  Attribution `profileId` (`US_PROFILE_ID` in
  `attribution-client.server.ts`, enforced by a Zod literal against
  `AMAZON_ADS_PROFILE_ID`). The table carries no marketplace or country
  column — the env-configured profile and the UI badge ("US marketplace")
  are the documentation until a multi-marketplace ingest lands.

### `daily_attribution_revenue` (view)

- BRB-inclusive projection over `daily_attribution_performance`:
  `revenue_with_brb = COALESCE(attributed_sales, 0) + COALESCE(brb_bonus_amount, 0)`.
- This is the **only** legal read path for ROAS on Attribution-backed
  channels — never compute the sum yourself.
- The view also exposes `channel_slug`, `country_code`, and `product_slug` so
  reporting paths can stay index-friendly while preserving the BRB-inclusive
  revenue contract.

### `daily_attribution_product_performance`

- **Source:** Amazon Attribution `POST /attribution/report` with
  `reportType: PRODUCTS`. PRODUCTS is always aggregated at ad-group level, so
  the request omits `groupBy`. The request sends inclusive `startDate` /
  `endDate` values as `YYYYMMDD`, the profile's current comma-delimited
  advertiser IDs, the ten promoted/brand-halo metrics, a page count of 5,000,
  and the previous response's `cursorId` until Amazon returns an empty or
  missing cursor.
- **Verified response:** the live envelope is
  `{ reports: [...], size?, cursorId? }`. A bounded US-profile request for
  `2026-07-22..2026-07-28` returned 1,698 rows. Every row supplied
  `date`, `advertiserName`, `campaignId`, `adGroupId`, `publisher`,
  `marketplace`, `productAsin`, `productConversionType`, `productName`,
  `brandName`, `productCategory`, `productSubcategory`, and `productGroup`.
  No SKU or currency field was returned.
- **Grain:** one row per
  `(date, advertiser_name, campaign_id, ad_group_id, publisher, marketplace,
product_asin, product_conversion_type)`. The bounded response had no
  collisions at that key. `productConversionType` is `Promoted` or
  `Brand Halo`; it remains part of the stored natural key even when a sampled
  ASIN did not appear in both families.
- **Metrics:** the table stores the source row's DPV, ATC, purchases, total
  product sales, and units sold. `Promoted` rows read the `attributed*14d`
  family; `Brand Halo` rows read the `brandHalo*14d` family. The live response
  populated those families mutually exclusively. All measures are additive
  across distinct natural keys. Counts are validated as non-negative safe
  integers. Sales strings can contain floating-point artifacts with more than
  two decimal places and are rounded once to fixed USD cents.
- **Product identity:** `product_asin` and source `product_name` are required.
  `product_slug` is nullable enrichment through the existing
  `product_external_ids(source = 'amazon_child_asin')` mapping. Unmapped ASINs
  stay queryable and never collapse into an internal-product row.
- **Profile semantics:** an authenticated profile lookup verified
  `AMAZON.COM`, `USD`, and `America/Los_Angeles` for the pinned US profile.
  The table persists and CHECK-constrains those values so marketplace or
  currency drift fails closed. The API's `date` is stored as the returned
  profile-local calendar day.
- **Attribution and availability:** Amazon documents a 14-day last-click
  attribution window, 90 days of PRODUCTS history, report refreshes multiple
  times per day, and a 1–2 day wait before validating fresh Attribution data.
  The standalone ingest therefore restates 16 complete marketplace days by
  default and rejects explicit requests outside the current 90-day history.
  Amazon can perform later attribution restatements; operators can rerun any
  still-available bounded window.
- **Empty, omitted, and suppressed data:** an empty successful report is an
  empty `reports` array and transactionally clears only the requested window.
  The requested live metrics arrived as non-null strings, including explicit
  `"0"` values; missing or null requested metrics are treated as contract
  drift and reject the run. Amazon privacy masking represents rows below its
  lifetime-click threshold with zero metrics rather than a distinct
  suppression marker, so stored zero cannot distinguish masking from a true
  zero.
- **Restatement and provenance:** a successful run deletes only rows inside
  its inclusive window, bulk-writes the fully validated replacement set, and
  marks its `amazon_attribution_products` `ingest_runs` row succeeded in one
  database batch. `last_ingest_run_id` identifies the replacement run. Any
  write failure rolls the fact replacement back before the run is marked
  failed.
- **Sources:** current Amazon Ads API documentation for
  [Amazon Attribution](https://advertising.amazon.com/API/docs/en-us/amazon-attribution-prod-3p),
  Amazon's [Attribution methodology](https://advertising.amazon.com/help/G4YK9L2G4NXDD7SC),
  [report refresh guidance](https://advertising.amazon.com/help/GN9EDPASLDDKNT7F),
  and [privacy masking note](https://advertising.amazon.com/API/docs/en-us/guides/amazon-attribution/how-to).

### `daily_attribution_product_csv_performance`

- **Source:** one operator-supplied Amazon Attribution Campaign product-report
  **Daily Breakdown** CSV per import. The importer requires the exact source
  header (`Date`, `Product`, `SKU/ASIN`, `Total DPV`, `Total ATC`,
  `Total Purchases`, and `Total Product Sales`), plus a declared inclusive
  report window and visible campaign labels.
- **Grain:** one `(date, advertiser_name, campaign_id, product_asin)` row.
  This is intentionally separate from the API PRODUCTS fact table: the export
  contains combined campaign totals, not the API's ad-group or
  promoted/Brand-Halo dimensions.
- **Metrics:** comma-formatted counts are parsed as non-negative safe
  integers; dollar sales are normalized to USD cents and the export's `-`
  sales marker is zero. The export has no units-sold measure, so `units_sold`
  is nullable and Campaign product reports display it as unavailable rather
  than zero.
- **Identity and provenance:** the CLI namespaces a plain advertiser label as
  `(CSV import)` so imported data cannot collide with an API campaign
  identity. It stores the source filename and an independent
  `amazon_attribution_products_csv` `ingest_runs` record. The companion
  `attribution_product_csv_campaign_ingest_runs` table preserves each
  successful run's campaign identity independently of replaceable fact rows,
  so sparse windows still provide campaign selection, coverage, and freshness
  evidence after a later narrow replacement. ASIN enrichment uses the same
  `amazon_child_asin` mapping as the API table.
- **Scope and replacement:** every import validates that source rows are inside
  its finite declared window, then transactionally replaces only that imported
  campaign's rows in that window. Header-only exports are rejected because they
  cannot retain a report identity or coverage record. Missing source rows in a
  non-empty export remain absent; the importer never synthesizes zero-product
  rows.
- **Profile:** this manual path is currently US-profile-only and CHECKs
  `AMAZON.COM`, `USD`, and `America/Los_Angeles`, matching the configured
  Campaign product-report UI.

### CRO split-test mappings

`cro_split_tests` stores the parent experiment: test name, product, channel,
normalized control URL, active date window, status, split notes, operational
notes, optimistic-concurrency version, audit actor fields, and an optional
stable Intelligems experience ID. The source ID is unique when present, which
prevents two local tests from claiming the same Intelligems experience without
preventing another experience from reusing the same URL in a later window.

`cro_split_test_members` stores one control or variant URL per row, with exact
Amazon Attribution campaign and ad-group names preserved for audit/display.
Each member also stores a derived exact Attribution key for internal joins and
an optional `canonical_ad_group_key` compatibility field while existing
ad-group reporting still uses the canonical key. Member URL uniqueness is
scoped to the parent test by normalized destination URL. The same exact
Attribution key may appear on multiple members of a test because CRO variants
can share one campaign/ad-group Attribution identity. Intelligems-derived
members also retain their stable variation and redirect IDs as an all-or-none
pair unique within the parent test.

`cro_split_test_snapshots` stores the parent test plus members after each
reconciliation create/update and each admin update, archive, or restore
operation. The row records the Clerk actor, test version, timestamp, and
operator-supplied change reason so edits remain auditable even when the current
member set is replaced.

Draft tests can exist before all marketing details are supplied. Activating a
test requires validation to normalize URLs, require exact campaign/ad-group
names, and prove the member set has exactly one control plus at least one
variant. Intelligems reconciliation infers the member rows from synced
origin/variant URLs and writes the exact Amazon Attribution campaign/ad-group
identity resolved from Meta URL mappings.

CRO reporting reads active and completed tests that overlap the selected
dashboard month. The spend side joins the parent test's normalized control URL
to `meta_ad_group_url_mappings`, then to `daily_ad_group_performance` inside
the selected month and the test's own active date window. The revenue side
matches members against `daily_attribution_revenue` by exact campaign/ad-group
identity, with `canonical_ad_group_key` retained as a compatibility bridge
while legacy ad-group reporting still uses canonical keys. When multiple
members share the same Attribution identity, parent test totals count the
matched revenue once rather than once per member.

The reporting grain is one parent CRO test with member-level revenue and
date-level totals. Spend is not allocated across members in the first version:
the control URL owns the Meta spend, and the control plus variants own the
combined BRB-inclusive revenue. ROAS is computed at read time from
`revenue_with_brb / ad_spend`; no CRO table stores ROAS.

The attribution dashboard loads full CRO reports only for the summary view. The
ad-group detail view stays scoped to the selected campaign table, but it derives
lightweight control/variant annotations directly from synced Intelligems split
URL members plus exact/effective Meta ad-group URL mappings. A raw ad-group row
can therefore show the Intelligems test name, member role, and status without
trusting stale local CRO member roles; the summary CRO cards still use the
derived reporting rows.

### Intelligems raw sync

`intelligems_experience_snapshots` stores the latest validated configuration
for each Intelligems experience fetched by the scheduled or manual sync. The row keeps
experience lifecycle fields, the source `lastUpdateTs` converted to
`last_updated_at`, a `fetched_at` timestamp, the originating
`ingest_runs.id`, and the sanitized raw payload. Raw payloads are kept for beta
API debugging, but auth-like fields are redacted before persistence.

`intelligems_split_url_members` stores flattened variation redirects from the
latest snapshot. It preserves raw origin/destination URLs, query parameters,
split percentage, redirect type, filter type, `redirect_once`, and `skip`. The
sync writes normalized origin and destination URLs with the same
normalization used by Meta URL matching, so comparison reads do not need to
re-interpret raw Intelligems redirects.

Every scheduled sync also evaluates the latest `started` `content/url` members
for live landing-page evidence. Controls use their normalized origin URL;
non-skipped variants require a normalized destination URL, while skipped
non-controls record a typed block without HTTP. The resolver reads actual
document anchors, accepts only allowlisted HTTPS landing, URL Genius,
short-link, and Amazon hosts, validates each redirect hop and resolved address,
pins each connection to the validated public address set while preserving TLS
hostname verification, and bounds DNS, redirects, body size, and request time.
Matching URL Genius provenance is retained independently of document link
order. Capture observations commit atomically with the ingest run.
Member-level missing links, ambiguity, HTTP failures, and unsupported pages are
stored as typed outcomes without failing an otherwise valid raw sync. Ended
experiences are never fetched for historical identity; they receive
`missing_live_evidence` only when no earlier successful live observation
exists.

The Intelligems URL testing comparison model reads the current Intelligems
snapshot alongside active product URL mappings, effective Meta ad-group URL
mappings, and non-archived derived CRO split-test rows. It emits typed mismatch
reason codes and suggested local action codes for Intelligems or mapping states
that need review, and it can reconcile a synced experience into local CRO
reporting rows when the Intelligems origin URL and all variant destination URLs
resolve to one unambiguous Meta/product bucket. Missing or stale local CRO rows,
including local-only members, are treated as reconcilable state because
Intelligems is the source of truth for test structure. Ambiguous or incomplete
URL mappings still go through the reviewed URL mapping workflow before the
Intelligems experience is reconciled again. Historical local CRO rows whose date
windows do not overlap the Intelligems lifecycle are ignored as update
candidates, even when they reuse the same control or variant URLs, so
reconciliation creates a new date-bounded reporting row instead of rewriting
past test history.

Intelligems is a QA/configuration source only. It must not replace Amazon
SP-API, Amazon Attribution, or the BRB-inclusive
`daily_attribution_revenue` read path for Amazon revenue.

### Intelligems durable resolution and automation state

`intelligems_member_resolution_observations` is append-only and keyed uniquely
by stable Intelligems experience, variation, and redirect IDs plus the
observing `ingest_runs.id`. It records the effective member URL, capture
outcome, URL Genius and final allowlisted URLs, a validated Attribution tag
from the exact `maas` query parameter, exact reporting identity when verified,
resolution method, sanitized evidence, observation time, live-capture flag,
and a typed error code. Stored URLs retain only that validated `maas` parameter
and discard unrelated query data. The observation deliberately has no foreign
key to `intelligems_experience_snapshots` or
`intelligems_split_url_members`, so replacing or deleting the latest raw
snapshot cannot erase historical live evidence. Successful live-capture reads
select the newest `captured_tag` or `report_resolved` observation and ignore
newer failed attempts.

`intelligems_experience_dispositions` is an immutable decision log. Each row
records `default`, `ignored`, or `excluded_non_attribution` with a reason,
system or user actor, and timestamp. The newest row is effective; appending a
`default` row is the explicit internal override while preserving the earlier
decision for audit.

`intelligems_automation_attempts` stores one row for each materially distinct
fingerprint per experience. Re-observing the same outcome advances
`last_observed_at` and `occurrence_count` without resetting notification state.
A changed fingerprint creates a new row, allowing a new or materially changed
block to alert once while unchanged nightly blocks remain de-duplicated.

The initial automatic mutation and dry-run paths share one cohort predicate:
`content/url` experiences in `started` or `ended` state whose lifecycle
overlaps July 2026 in Pacific time. An experience already running on July 1 is
included; an experience that ended before July or started at August 1 is not.
The scheduled path cannot select a broader historical set than the dry-run.
`pnpm intelligems:reconciliation:rollout` evaluates this cohort without
refreshing crosswalks, recording attempts, changing dispositions, or mutating
CRO rows.

The six approved initial policies are keyed by stable Intelligems experience
ID and guarded by expected experience name. Five July-started Shopify-funnel
experiences receive `excluded_non_attribution`; the long-running dev
installation experience receives `ignored`. Applying those policies is
append-only and idempotent. If an operator has already appended a different
effective disposition, the seeder fails before writing rather than overwriting
the audit decision. The admin review route can append a confirmed,
user-attributed `default` event with a required reason; it never deletes prior
history or reconciles synchronously.

### `daily_summary`

- **Source:** mixed — `total_amazon_revenue` is hydrated from the
  Amazon Data Kiosk ingest (see above); `total_ad_spend` and `mer` are not
  yet written by any ingest (null for all stored history — reconciliation
  from channel-level spend facts is planned in
  [`docs/plans/dashboard-metric-data-completeness.md`](./plans/dashboard-metric-data-completeness.md));
  `notes`, `contribution_margin`, and `asin_diff_vs_overall` are
  hand-edited.
- **Grain:** one row per calendar day.
- The columns for derivable figures (`total_ad_spend`,
  `total_amazon_revenue`, `mer`) exist so the value recorded **on that day**
  survives later mutation of upstream fact data. That intent is only realized
  for `total_amazon_revenue` today; the other two have no writer, and the
  dashboard and agent-tools endpoints derive them at read time instead. See
  invariant 6 in [`docs/AGENTS.md`](./AGENTS.md).
- **Maps 1:1 to the legacy spreadsheet's daily P&L view** — every
  column corresponds to a column in that sheet. When in doubt about
  intent, the spreadsheet is the source of truth.

## `channel_targets`

Time-versioned ROAS targets per `(channel, country, product?)`.

- `effective_from` (date) marks the start of a target's validity window.
  Latest effective row ≤ a given date wins.
- `product_slug` may be `NULL`. This is the **only** place `NULL` carries
  meaning: it's a fallback target that applies when no product-specific
  row exists for that `(channel, country, date)`.
- The unique index uses `NULLS NOT DISTINCT`, so two `NULL` product rows
  for the same `(channel, country, effective_from)` collide as expected.
- Initial rows seed the default target values used while target editing remains
  an ops-managed database workflow.

## `ingest_runs`

Audit log written by every ingest job.

- `source` is **free-form text** (matches the `IngestSource` union in
  [`app/lib/ingest/ingest.types.ts`](../app/lib/ingest/ingest.types.ts)) so
  new sources can be added during exploration without a migration.
- `status` is CHECK-constrained: `running | succeeded | failed | partial`.
- Indexed on `(source, started_at DESC)` — "what was the last Meta run" is
  a common query.
- `source_as_of` records the upstream system's notion of "data is fresh up
  to here" — distinct from `finished_at`, which is wall-clock.

`IngestSource` values: `meta_ads | tiktok_ads | amazon_spapi | amazon_attribution | amazon_attribution_products | amazon_attribution_products_csv | amc | intelligems | northbeam | spend_reconciliation | manual | legacy_sheet`.

---

## `operational_incidents`

The complement to `ingest_runs`: that table records what a job did, this one
records what a person was told about it and what became of it. An ingest failure
produces a row in both — one saying the run failed, one saying an alert went out
and later that recovery was observed.

It exists because a Slack message is not a record. Without a durable row nothing
can tie a recovery back to the failure it recovered from, and a re-run posts a
second alert instead of replying in the first one's thread.

- `kind` is CHECK-constrained: `ingest_failure | token_health | mapping_proposal`.
- `status` is CHECK-constrained: `open | recovered | proposal_pending | applied |
dismissed`, defaulting to `open`. `recovered` means recovery was **observed** —
  a later successful run whose window covers the affected dates — never
  predicted, and never set on a retry attempt.
- `source` is free-form text matching `ingest_runs.source`, for the same reason
  it is free-form there.
- `classification` is also free-form text at the column level, and always
  assigned by code rather than by the narration model. The vocabulary is
  deliberately unconstrained — no check constraint pins the allowed values —
  until the first consumers show which labels are load-bearing. The _shape_ is
  not: the DAO requires a lowercase slug of at most 64 characters, so an open
  vocabulary does not mean a field upstream error text can be written into.
- `window_start` / `window_end` are nullable, and CHECK-constrained to be either
  both absent or both present with `start <= end`. An ingest failure covers the
  dates it was restating; a stale credential covers no dates.
- `evidence` is `jsonb` holding the bounded, code-assembled facts behind the
  alert. It must never carry raw upstream error text, payloads, or stack traces:
  `ingest_runs.error_message` stays server-side. The bound is enforced in
  TypeScript by `app/lib/operational-incidents/operational-incidents.ts`, which
  both validates on write and re-validates on read.
- `slack_channel_id` / `slack_thread_ts` are the correlation key a later recovery
  observation replies into. Unique together, so one incident owns at most one
  thread; many incidents may have no thread yet, which Postgres allows because
  nulls are distinct.
- Indexed on `(source, status)` for "what is still open for this source", and on
  `(kind, created_at DESC)` for the latest of a kind.

Writes are owned by the alerting layer, never by ingest itself. Delivery lives in
`app/lib/alert-delivery/`.

---

## Crosswalk: campaign-name tokens → columns

The campaign-name parser produces a tuple that maps cleanly onto fact-table
columns. This is the bridge between
[`docs/campaign-naming-grammar.md`](./campaign-naming-grammar.md) and the schema.

| Naming token (Amazon Attribution form)                       | Parsed value                                   | Lands in                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------ | ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `[PRODUCT]` (`NECKCREAM`, `BELLYCREAM`, …)                   | `productSlug` (`neck_cream`, `belly_cream`, …) | `daily_ad_performance.product_slug`; `daily_attribution_performance.product_slug`. (Note: `daily_product_revenue.product_slug` is fed by an ASIN → slug mapping, not campaign-name parsing — Amazon path is independent.)                                                                                                                                       |
| `[PLATFORM]` (`META`, `TIKTOK`, `TIKTOK_INSTANT_EXPERIENCE`) | `channelSlug` (`meta`, `tiktok`)               | `daily_ad_performance.channel_slug`; `daily_attribution_performance.channel_slug`                                                                                                                                                                                                                                                                               |
| `[COUNTRY]` (`USA`, `CANADA`)                                | `countryCode` (`USA`, `CAN`)                   | `daily_ad_performance.country_code`; `daily_attribution_performance.country_code`                                                                                                                                                                                                                                                                               |
| `[YYYYMMDD]`                                                 | `launchedOn` (date)                            | Not yet modeled in the schema. Ad-group/campaign-launch dimension is a Phase 2+ extension.                                                                                                                                                                                                                                                                      |
| `[FUNNEL_STAGE]` (`TOF`, `BOF`, …)                           | `funnelStage`                                  | Not yet modeled. Phase 2+.                                                                                                                                                                                                                                                                                                                                      |
| `[LANGUAGE]` (`ENGLISH`, `SPANISH`)                          | `language`                                     | Not yet modeled. Phase 2+.                                                                                                                                                                                                                                                                                                                                      |
| `[ANGLE]`                                                    | `angle`                                        | Not yet modeled. Phase 2+.                                                                                                                                                                                                                                                                                                                                      |
| Meta UI suffix `Influencer campaign`                         | `isInfluencer: true`                           | Decided 2026-08: reporting-only classification, no new `channels` row and no persisted sub-channel/`traffic_class` column. Influencer spend lands in the regular `meta / USA / <product>` bucket under a dedicated influencer canonical ad-group key; the dashboard derives its Influencer bucket from the whole-word `INFLUENCER` token in the ad-group label. |

**Phase 1 (today):** the schema stores the four-tuple
`(date, channel, country, product)` for ad performance and Attribution-backed
reporting. Funnel stage / language / angle / launch date are present in the
source data but not yet persisted. Don't add columns for them speculatively —
model them when ingest needs them.

---

## Server-only access

Always import the DB client server-side:

```ts
// loader, action, or *.server.ts
import { db } from "~/lib/db";
```

Never from a client component or `.client.tsx` file. The `@neondatabase/serverless`
HTTP driver works in serverless functions (Vercel) — there is no connection
pool to drain, but every request is a real network call, so batch where it
helps and don't fan out queries inside loops.

## Migrations workflow

1. Edit [`schema.ts`](../app/lib/db/schema.ts).
2. `pnpm db:generate` — produces SQL under
   [`app/lib/db/migrations/`](../app/lib/db/migrations/). **Commit it.**
3. `pnpm db:migrate` to apply locally.
4. Vercel runs pending migrations and additive idempotent seeds through
   `pnpm db:deploy:prod` before the production application build (see
   `README.md`).

`pnpm db:push` is fine for local prototyping but not how schema changes
ship — always go through generate + commit + migrate.

## Seeding

[`seed.ts`](../app/lib/db/seed.ts) is **idempotent** (`onConflictDoNothing`).
Re-running only inserts rows that don't already exist. Slugs in this file are
the canonical reference for products, channels, and countries — when in
doubt, this file wins.
