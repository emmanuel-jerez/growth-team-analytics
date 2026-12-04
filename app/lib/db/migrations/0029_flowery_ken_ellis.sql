CREATE TABLE "reliability_windows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reliability_windows_date_range_check" CHECK ("reliability_windows"."starts_on" <= "reliability_windows"."ends_on")
);
--> statement-breakpoint
CREATE TABLE "tiktok_halo_baselines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_slug" text,
	"period_starts_on" date NOT NULL,
	"period_ends_on" date NOT NULL,
	"weeks_included" integer NOT NULL,
	"weekly_organic_sales" numeric(14, 2) NOT NULL,
	"locked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_tiktok_halo_baselines_period_product" UNIQUE NULLS NOT DISTINCT("period_starts_on","period_ends_on","product_slug"),
	CONSTRAINT "tiktok_halo_baselines_date_range_check" CHECK ("tiktok_halo_baselines"."period_starts_on" <= "tiktok_halo_baselines"."period_ends_on"),
	CONSTRAINT "tiktok_halo_baselines_weeks_included_check" CHECK ("tiktok_halo_baselines"."weeks_included" > 0),
	CONSTRAINT "tiktok_halo_baselines_sales_check" CHECK ("tiktok_halo_baselines"."weekly_organic_sales" >= 0)
);
--> statement-breakpoint
CREATE TABLE "weekly_amc_purchase_facts" (
	"week_start" date NOT NULL,
	"product_slug" text,
	"total_sales" numeric(14, 2) NOT NULL,
	"total_purchasers" integer NOT NULL,
	"ad_exposed_sales" numeric(14, 2) NOT NULL,
	"ad_exposed_purchasers" integer NOT NULL,
	CONSTRAINT "uq_weekly_amc_purchase_facts_grain" UNIQUE NULLS NOT DISTINCT("week_start","product_slug"),
	CONSTRAINT "weekly_amc_purchase_facts_week_start_monday_check" CHECK (EXTRACT(ISODOW FROM "weekly_amc_purchase_facts"."week_start") = 1),
	CONSTRAINT "weekly_amc_purchase_facts_nonnegative_check" CHECK ("weekly_amc_purchase_facts"."total_sales" >= 0 AND "weekly_amc_purchase_facts"."total_purchasers" >= 0 AND "weekly_amc_purchase_facts"."ad_exposed_sales" >= 0 AND "weekly_amc_purchase_facts"."ad_exposed_purchasers" >= 0),
	CONSTRAINT "weekly_amc_purchase_facts_exposed_subset_check" CHECK ("weekly_amc_purchase_facts"."ad_exposed_sales" <= "weekly_amc_purchase_facts"."total_sales" AND "weekly_amc_purchase_facts"."ad_exposed_purchasers" <= "weekly_amc_purchase_facts"."total_purchasers")
);
--> statement-breakpoint
CREATE TABLE "weekly_amc_shopping_insight_facts" (
	"week_start" date NOT NULL,
	"product_slug" text,
	"detail_page_views" integer NOT NULL,
	"sessions" integer NOT NULL,
	CONSTRAINT "uq_weekly_amc_shopping_insight_facts_grain" UNIQUE NULLS NOT DISTINCT("week_start","product_slug"),
	CONSTRAINT "weekly_amc_shopping_insight_facts_week_start_monday_check" CHECK (EXTRACT(ISODOW FROM "weekly_amc_shopping_insight_facts"."week_start") = 1),
	CONSTRAINT "weekly_amc_shopping_insight_facts_nonnegative_check" CHECK ("weekly_amc_shopping_insight_facts"."detail_page_views" >= 0 AND "weekly_amc_shopping_insight_facts"."sessions" >= 0)
);
--> statement-breakpoint
CREATE TABLE "weekly_tiktok_activity_facts" (
	"week_start" date PRIMARY KEY NOT NULL,
	"paid_spend" numeric(14, 2) NOT NULL,
	"organic_post_count" integer NOT NULL,
	"video_views" integer NOT NULL,
	CONSTRAINT "weekly_tiktok_activity_facts_week_start_monday_check" CHECK (EXTRACT(ISODOW FROM "weekly_tiktok_activity_facts"."week_start") = 1),
	CONSTRAINT "weekly_tiktok_activity_facts_nonnegative_check" CHECK ("weekly_tiktok_activity_facts"."paid_spend" >= 0 AND "weekly_tiktok_activity_facts"."organic_post_count" >= 0 AND "weekly_tiktok_activity_facts"."video_views" >= 0)
);
--> statement-breakpoint
ALTER TABLE "tiktok_halo_baselines" ADD CONSTRAINT "tiktok_halo_baselines_product_slug_products_slug_fk" FOREIGN KEY ("product_slug") REFERENCES "public"."products"("slug") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "weekly_amc_purchase_facts" ADD CONSTRAINT "weekly_amc_purchase_facts_product_slug_products_slug_fk" FOREIGN KEY ("product_slug") REFERENCES "public"."products"("slug") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "weekly_amc_shopping_insight_facts" ADD CONSTRAINT "weekly_amc_shopping_insight_facts_product_slug_products_slug_fk" FOREIGN KEY ("product_slug") REFERENCES "public"."products"("slug") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "idx_reliability_windows_dates" ON "reliability_windows" USING btree ("starts_on","ends_on");--> statement-breakpoint
CREATE INDEX "idx_tiktok_halo_baselines_product" ON "tiktok_halo_baselines" USING btree ("product_slug");--> statement-breakpoint
CREATE INDEX "idx_weekly_amc_purchase_facts_product_week" ON "weekly_amc_purchase_facts" USING btree ("product_slug","week_start");--> statement-breakpoint
CREATE INDEX "idx_weekly_amc_shopping_insight_facts_product_week" ON "weekly_amc_shopping_insight_facts" USING btree ("product_slug","week_start");