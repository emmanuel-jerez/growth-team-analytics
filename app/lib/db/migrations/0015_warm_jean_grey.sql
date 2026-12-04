CREATE TABLE "meta_url_spend_reconciliation_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ingest_run_id" uuid NOT NULL,
	"date" date NOT NULL,
	"candidate_urls" jsonb NOT NULL,
	"status" text NOT NULL,
	"detail_status" text NOT NULL,
	"channel_slug" text,
	"country_code" text,
	"product_slug" text,
	"canonical_ad_group_key" text,
	"ad_spend" numeric(12, 2) NOT NULL,
	"impressions" integer NOT NULL,
	"clicks" integer NOT NULL,
	"ad_count" integer NOT NULL,
	CONSTRAINT "meta_url_spend_recon_status_check" CHECK ("meta_url_spend_reconciliation_entries"."status" IN ('counted', 'unmapped', 'ambiguous')),
	CONSTRAINT "meta_url_spend_recon_detail_status_check" CHECK ("meta_url_spend_reconciliation_entries"."detail_status" IN ('matched', 'unmapped', 'ambiguous', 'not_counted')),
	CONSTRAINT "meta_url_spend_recon_ad_count_check" CHECK ("meta_url_spend_reconciliation_entries"."ad_count" >= 1)
);
--> statement-breakpoint
ALTER TABLE "meta_url_spend_reconciliation_entries" ADD CONSTRAINT "meta_url_spend_reconciliation_entries_ingest_run_id_ingest_runs_id_fk" FOREIGN KEY ("ingest_run_id") REFERENCES "public"."ingest_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meta_url_spend_reconciliation_entries" ADD CONSTRAINT "meta_url_spend_reconciliation_entries_channel_slug_channels_slug_fk" FOREIGN KEY ("channel_slug") REFERENCES "public"."channels"("slug") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "meta_url_spend_reconciliation_entries" ADD CONSTRAINT "meta_url_spend_reconciliation_entries_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "meta_url_spend_reconciliation_entries" ADD CONSTRAINT "meta_url_spend_reconciliation_entries_product_slug_products_slug_fk" FOREIGN KEY ("product_slug") REFERENCES "public"."products"("slug") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "idx_meta_url_spend_recon_run" ON "meta_url_spend_reconciliation_entries" USING btree ("ingest_run_id");--> statement-breakpoint
CREATE INDEX "idx_meta_url_spend_recon_status" ON "meta_url_spend_reconciliation_entries" USING btree ("status","detail_status");--> statement-breakpoint
CREATE INDEX "idx_meta_url_spend_recon_bucket" ON "meta_url_spend_reconciliation_entries" USING btree ("channel_slug","country_code","product_slug");