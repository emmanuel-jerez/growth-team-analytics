CREATE TABLE "attribution_product_csv_campaign_ingest_runs" (
	"ingest_run_id" uuid PRIMARY KEY NOT NULL,
	"advertiser_name" text NOT NULL,
	"campaign_id" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "attribution_product_csv_campaign_ingest_runs" ADD CONSTRAINT "attribution_product_csv_campaign_ingest_runs_ingest_run_id_ingest_runs_id_fk" FOREIGN KEY ("ingest_run_id") REFERENCES "public"."ingest_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_attribution_products_csv_campaign_ingest_runs_campaign" ON "attribution_product_csv_campaign_ingest_runs" USING btree ("advertiser_name","campaign_id");