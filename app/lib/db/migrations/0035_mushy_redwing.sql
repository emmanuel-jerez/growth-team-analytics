CREATE TABLE "daily_attribution_product_performance" (
	"date" date NOT NULL,
	"advertiser_name" text NOT NULL,
	"campaign_id" text NOT NULL,
	"ad_group_id" text NOT NULL,
	"publisher" text NOT NULL,
	"marketplace" text NOT NULL,
	"product_asin" text NOT NULL,
	"product_conversion_type" text NOT NULL,
	"product_name" text NOT NULL,
	"brand_name" text NOT NULL,
	"product_category" text NOT NULL,
	"product_subcategory" text NOT NULL,
	"product_group" text NOT NULL,
	"product_slug" text,
	"detail_page_views" bigint DEFAULT 0 NOT NULL,
	"add_to_carts" bigint DEFAULT 0 NOT NULL,
	"purchases" bigint DEFAULT 0 NOT NULL,
	"units_sold" bigint DEFAULT 0 NOT NULL,
	"total_product_sales" numeric(14, 2) DEFAULT '0' NOT NULL,
	"currency_code" text NOT NULL,
	"source_timezone" text NOT NULL,
	"last_ingest_run_id" uuid NOT NULL,
	CONSTRAINT "daily_attribution_product_performance_pk" PRIMARY KEY("date","advertiser_name","campaign_id","ad_group_id","publisher","marketplace","product_asin","product_conversion_type"),
	CONSTRAINT "attribution_products_conversion_type_check" CHECK ("daily_attribution_product_performance"."product_conversion_type" IN ('promoted', 'brand_halo')),
	CONSTRAINT "attribution_products_profile_check" CHECK ("daily_attribution_product_performance"."marketplace" = 'AMAZON.COM' AND "daily_attribution_product_performance"."currency_code" = 'USD' AND "daily_attribution_product_performance"."source_timezone" = 'America/Los_Angeles'),
	CONSTRAINT "attribution_products_nonnegative_metrics_check" CHECK ("daily_attribution_product_performance"."detail_page_views" >= 0 AND "daily_attribution_product_performance"."add_to_carts" >= 0 AND "daily_attribution_product_performance"."purchases" >= 0 AND "daily_attribution_product_performance"."units_sold" >= 0 AND "daily_attribution_product_performance"."total_product_sales" >= 0)
);
--> statement-breakpoint
ALTER TABLE "daily_attribution_product_performance" ADD CONSTRAINT "daily_attribution_product_performance_product_slug_products_slug_fk" FOREIGN KEY ("product_slug") REFERENCES "public"."products"("slug") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "daily_attribution_product_performance" ADD CONSTRAINT "daily_attribution_product_performance_last_ingest_run_id_ingest_runs_id_fk" FOREIGN KEY ("last_ingest_run_id") REFERENCES "public"."ingest_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_attribution_products_campaign_date" ON "daily_attribution_product_performance" USING btree ("campaign_id","date");--> statement-breakpoint
CREATE INDEX "idx_attribution_products_asin_date" ON "daily_attribution_product_performance" USING btree ("product_asin","date");--> statement-breakpoint
CREATE INDEX "idx_attribution_products_product_slug_date" ON "daily_attribution_product_performance" USING btree ("product_slug","date");--> statement-breakpoint
CREATE INDEX "idx_attribution_products_ingest_run" ON "daily_attribution_product_performance" USING btree ("last_ingest_run_id");