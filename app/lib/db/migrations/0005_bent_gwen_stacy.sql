DROP VIEW "public"."daily_attribution_revenue";--> statement-breakpoint
ALTER TABLE "daily_attribution_performance" ADD COLUMN "canonical_ad_group_key" text;--> statement-breakpoint
WITH normalized AS (
  SELECT
    ctid AS row_ctid,
    UPPER(REGEXP_REPLACE(TRIM(COALESCE(campaign_name, campaign_id)), '[[:space:]]+', ' ', 'g')) AS normalized_campaign_name,
    ARRAY_REMOVE(
      REGEXP_SPLIT_TO_ARRAY(
        UPPER(REGEXP_REPLACE(TRIM(COALESCE(ad_group_name, ad_group_id)), '[[:space:]]+', ' ', 'g')),
        '_'
      ),
      ''
    ) AS ad_group_parts
  FROM daily_attribution_performance
),
canonicalized AS (
  SELECT
    row_ctid,
    normalized_campaign_name,
    CASE
      WHEN ARRAY_LENGTH(ad_group_parts, 1) IS NULL THEN '(UNNAMED)'
      WHEN ARRAY_LENGTH(ad_group_parts, 1) > 1
        AND ad_group_parts[ARRAY_LENGTH(ad_group_parts, 1)] ~ '^([0-9]{3,}|[A-Z]{2,}[0-9]{3,})$'
        THEN ARRAY_TO_STRING(TRIM_ARRAY(ad_group_parts, 1), '_')
      ELSE ARRAY_TO_STRING(ad_group_parts, '_')
    END AS canonical_ad_group_name
  FROM normalized
)
UPDATE daily_attribution_performance
SET canonical_ad_group_key = canonicalized.normalized_campaign_name || '|' || canonicalized.canonical_ad_group_name
FROM canonicalized
WHERE daily_attribution_performance.ctid = canonicalized.row_ctid;--> statement-breakpoint
WITH ranked AS (
  SELECT
    ctid AS row_ctid,
    ROW_NUMBER() OVER (
      PARTITION BY date, canonical_ad_group_key, publisher
      ORDER BY ctid DESC
    ) AS row_rank,
    FIRST_VALUE(campaign_id) OVER (
      PARTITION BY date, canonical_ad_group_key, publisher
      ORDER BY ctid DESC
    ) AS kept_campaign_id,
    FIRST_VALUE(ad_group_id) OVER (
      PARTITION BY date, canonical_ad_group_key, publisher
      ORDER BY ctid DESC
    ) AS kept_ad_group_id,
    FIRST_VALUE(campaign_name) OVER (
      PARTITION BY date, canonical_ad_group_key, publisher
      ORDER BY ctid DESC
    ) AS kept_campaign_name,
    FIRST_VALUE(ad_group_name) OVER (
      PARTITION BY date, canonical_ad_group_key, publisher
      ORDER BY ctid DESC
    ) AS kept_ad_group_name,
    SUM(click_throughs) OVER (
      PARTITION BY date, canonical_ad_group_key, publisher
    ) AS summed_click_throughs,
    SUM(detail_page_views) OVER (
      PARTITION BY date, canonical_ad_group_key, publisher
    ) AS summed_detail_page_views,
    SUM(add_to_carts) OVER (
      PARTITION BY date, canonical_ad_group_key, publisher
    ) AS summed_add_to_carts,
    SUM(purchases) OVER (
      PARTITION BY date, canonical_ad_group_key, publisher
    ) AS summed_purchases,
    SUM(units_sold) OVER (
      PARTITION BY date, canonical_ad_group_key, publisher
    ) AS summed_units_sold,
    SUM(attributed_sales) OVER (
      PARTITION BY date, canonical_ad_group_key, publisher
    ) AS summed_attributed_sales,
    SUM(total_attributed_sales) OVER (
      PARTITION BY date, canonical_ad_group_key, publisher
    ) AS summed_total_attributed_sales,
    SUM(brb_bonus_amount) OVER (
      PARTITION BY date, canonical_ad_group_key, publisher
    ) AS summed_brb_bonus_amount
  FROM daily_attribution_performance
)
UPDATE daily_attribution_performance
SET
  campaign_id = ranked.kept_campaign_id,
  ad_group_id = ranked.kept_ad_group_id,
  campaign_name = ranked.kept_campaign_name,
  ad_group_name = ranked.kept_ad_group_name,
  click_throughs = ranked.summed_click_throughs,
  detail_page_views = ranked.summed_detail_page_views,
  add_to_carts = ranked.summed_add_to_carts,
  purchases = ranked.summed_purchases,
  units_sold = ranked.summed_units_sold,
  attributed_sales = ranked.summed_attributed_sales,
  total_attributed_sales = ranked.summed_total_attributed_sales,
  brb_bonus_amount = ranked.summed_brb_bonus_amount
FROM ranked
WHERE daily_attribution_performance.ctid = ranked.row_ctid
  AND ranked.row_rank = 1;--> statement-breakpoint
WITH ranked AS (
  SELECT
    ctid AS row_ctid,
    ROW_NUMBER() OVER (
      PARTITION BY date, canonical_ad_group_key, publisher
      ORDER BY ctid DESC
    ) AS row_rank
  FROM daily_attribution_performance
)
DELETE FROM daily_attribution_performance
USING ranked
WHERE daily_attribution_performance.ctid = ranked.row_ctid
  AND ranked.row_rank > 1;--> statement-breakpoint
ALTER TABLE "daily_attribution_performance" ALTER COLUMN "canonical_ad_group_key" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "daily_attribution_performance" DROP CONSTRAINT "daily_attribution_performance_date_ad_group_id_publisher_pk";--> statement-breakpoint
ALTER TABLE "daily_attribution_performance" ADD CONSTRAINT "daily_attribution_performance_date_canonical_ad_group_key_publisher_pk" PRIMARY KEY("date","canonical_ad_group_key","publisher");--> statement-breakpoint
CREATE INDEX "idx_attribution_canonical_ad_group_key" ON "daily_attribution_performance" USING btree ("canonical_ad_group_key");--> statement-breakpoint
CREATE VIEW "public"."daily_attribution_revenue" AS (
    SELECT
      date,
      campaign_id,
      ad_group_id,
      canonical_ad_group_key,
      publisher,
      campaign_name,
      ad_group_name,
      attributed_sales,
      brb_bonus_amount,
      COALESCE(attributed_sales, 0) + COALESCE(brb_bonus_amount, 0) AS revenue_with_brb,
      click_throughs,
      detail_page_views,
      add_to_carts,
      purchases,
      units_sold,
      total_attributed_sales
    FROM daily_attribution_performance
  );
