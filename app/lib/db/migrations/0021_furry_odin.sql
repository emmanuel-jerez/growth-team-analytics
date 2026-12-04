CREATE TABLE "meta_url_spend_coverage_diagnostics" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ingest_run_id" uuid NOT NULL,
	"date" date NOT NULL,
	"normalized_destination_url" text,
	"raw_destination_url_sample" text,
	"destination_url_index" integer NOT NULL,
	"destination_url_count" integer NOT NULL,
	"campaign_id" text NOT NULL,
	"campaign_name" text NOT NULL,
	"ad_set_id" text NOT NULL,
	"ad_set_name" text NOT NULL,
	"ad_id" text NOT NULL,
	"ad_name" text NOT NULL,
	"ad_spend" numeric(12, 2) NOT NULL,
	"impressions" integer NOT NULL,
	"clicks" integer NOT NULL,
	"outbound_clicks" integer,
	"landing_page_views" integer,
	"match_status" text NOT NULL,
	"matched_channel_slug" text,
	"matched_country_code" text,
	"matched_product_slug" text,
	"matched_canonical_ad_group_key" text,
	"review_reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_meta_url_spend_cov_run_ad_url" UNIQUE("ingest_run_id","date","ad_id","destination_url_index"),
	CONSTRAINT "meta_url_spend_cov_status_check" CHECK ("meta_url_spend_coverage_diagnostics"."match_status" IN ('matched', 'unmapped', 'ambiguous', 'product_only', 'ad_group_matched')),
	CONSTRAINT "meta_url_spend_cov_url_index_check" CHECK ("meta_url_spend_coverage_diagnostics"."destination_url_index" >= 0),
	CONSTRAINT "meta_url_spend_cov_url_count_check" CHECK ("meta_url_spend_coverage_diagnostics"."destination_url_count" >= 0),
	CONSTRAINT "meta_url_spend_cov_spend_check" CHECK ("meta_url_spend_coverage_diagnostics"."ad_spend" >= 0),
	CONSTRAINT "meta_url_spend_cov_impressions_check" CHECK ("meta_url_spend_coverage_diagnostics"."impressions" >= 0),
	CONSTRAINT "meta_url_spend_cov_clicks_check" CHECK ("meta_url_spend_coverage_diagnostics"."clicks" >= 0),
	CONSTRAINT "meta_url_spend_cov_outbound_clicks_check" CHECK ("meta_url_spend_coverage_diagnostics"."outbound_clicks" IS NULL OR "meta_url_spend_coverage_diagnostics"."outbound_clicks" >= 0),
	CONSTRAINT "meta_url_spend_cov_landing_page_views_check" CHECK ("meta_url_spend_coverage_diagnostics"."landing_page_views" IS NULL OR "meta_url_spend_coverage_diagnostics"."landing_page_views" >= 0)
);
--> statement-breakpoint
ALTER TABLE "meta_url_spend_coverage_diagnostics" ADD CONSTRAINT "meta_url_spend_coverage_diagnostics_ingest_run_id_ingest_runs_id_fk" FOREIGN KEY ("ingest_run_id") REFERENCES "public"."ingest_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meta_url_spend_coverage_diagnostics" ADD CONSTRAINT "meta_url_spend_coverage_diagnostics_matched_channel_slug_channels_slug_fk" FOREIGN KEY ("matched_channel_slug") REFERENCES "public"."channels"("slug") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "meta_url_spend_coverage_diagnostics" ADD CONSTRAINT "meta_url_spend_coverage_diagnostics_matched_country_code_countries_code_fk" FOREIGN KEY ("matched_country_code") REFERENCES "public"."countries"("code") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "meta_url_spend_coverage_diagnostics" ADD CONSTRAINT "meta_url_spend_coverage_diagnostics_matched_product_slug_products_slug_fk" FOREIGN KEY ("matched_product_slug") REFERENCES "public"."products"("slug") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "idx_meta_url_spend_cov_run_url" ON "meta_url_spend_coverage_diagnostics" USING btree ("ingest_run_id","normalized_destination_url");--> statement-breakpoint
CREATE INDEX "idx_meta_url_spend_cov_status_date" ON "meta_url_spend_coverage_diagnostics" USING btree ("match_status","date");--> statement-breakpoint
CREATE INDEX "idx_meta_url_spend_cov_ad" ON "meta_url_spend_coverage_diagnostics" USING btree ("ad_id","date");