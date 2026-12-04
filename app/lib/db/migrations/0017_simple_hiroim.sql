DROP VIEW "public"."daily_attribution_revenue";--> statement-breakpoint
ALTER TABLE "daily_attribution_performance" ADD COLUMN "channel_slug" text;--> statement-breakpoint
ALTER TABLE "daily_attribution_performance" ADD COLUMN "country_code" text;--> statement-breakpoint
ALTER TABLE "daily_attribution_performance" ADD COLUMN "product_slug" text;--> statement-breakpoint
UPDATE "daily_attribution_performance"
SET
  "channel_slug" = CASE
    WHEN "campaign_name" ~ '(^|_)META(_|$)' THEN 'meta'
    WHEN "campaign_name" ~ '(^|_)TIKTOK(_|$)' THEN 'tiktok'
    ELSE NULL
  END,
  "country_code" = CASE
    WHEN "campaign_name" ~ '_USA_[0-9]{8}$' THEN 'USA'
    ELSE NULL
  END,
  "product_slug" = CASE split_part("campaign_name", '_', 1)
    WHEN 'NECKCREAM' THEN 'neck_cream'
    WHEN 'BELLYCREAM' THEN 'belly_cream'
    WHEN 'ARMCREAM' THEN 'arm_cream'
    WHEN 'EYEGEL' THEN 'eye_gel'
    WHEN 'NECK2PACK' THEN 'neck_2_pack'
    WHEN 'SCULPTINGDUO' THEN 'sculpting_duo'
    WHEN 'BUTTCREAM' THEN 'butt_cream'
    ELSE NULL
  END
WHERE "campaign_name" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "daily_attribution_performance" ADD CONSTRAINT "daily_attribution_performance_channel_slug_channels_slug_fk" FOREIGN KEY ("channel_slug") REFERENCES "public"."channels"("slug") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "daily_attribution_performance" ADD CONSTRAINT "daily_attribution_performance_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "daily_attribution_performance" ADD CONSTRAINT "daily_attribution_performance_product_slug_products_slug_fk" FOREIGN KEY ("product_slug") REFERENCES "public"."products"("slug") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "idx_attribution_reporting_bucket" ON "daily_attribution_performance" USING btree ("channel_slug","country_code","product_slug","date");--> statement-breakpoint
CREATE INDEX "idx_attribution_ad_group_reporting_bucket" ON "daily_attribution_performance" USING btree ("channel_slug","country_code","product_slug","date","canonical_ad_group_key");--> statement-breakpoint
CREATE VIEW "public"."daily_attribution_revenue" AS (
    SELECT
      date,
      campaign_id,
      ad_group_id,
      canonical_ad_group_key,
      publisher,
      campaign_name,
      ad_group_name,
      channel_slug,
      country_code,
      product_slug,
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
