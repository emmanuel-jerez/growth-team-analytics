CREATE TABLE "channel_targets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"channel_slug" text NOT NULL,
	"country_code" text NOT NULL,
	"product_slug" text,
	"effective_from" date NOT NULL,
	"roas_target" numeric(8, 4) NOT NULL,
	"notes" text,
	CONSTRAINT "uq_channel_targets_natural" UNIQUE NULLS NOT DISTINCT("channel_slug","country_code","product_slug","effective_from")
);
--> statement-breakpoint
CREATE TABLE "ingest_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source" text NOT NULL,
	"window_start" date NOT NULL,
	"window_end" date NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"status" text NOT NULL,
	"rows_written" integer DEFAULT 0 NOT NULL,
	"error_message" text,
	"source_as_of" timestamp with time zone,
	CONSTRAINT "ingest_runs_status_check" CHECK ("ingest_runs"."status" IN ('running', 'succeeded', 'failed', 'partial'))
);
--> statement-breakpoint
ALTER TABLE "channel_targets" ADD CONSTRAINT "channel_targets_channel_slug_channels_slug_fk" FOREIGN KEY ("channel_slug") REFERENCES "public"."channels"("slug") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "channel_targets" ADD CONSTRAINT "channel_targets_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "channel_targets" ADD CONSTRAINT "channel_targets_product_slug_products_slug_fk" FOREIGN KEY ("product_slug") REFERENCES "public"."products"("slug") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "idx_channel_targets_lookup" ON "channel_targets" USING btree ("channel_slug","country_code","product_slug","effective_from");--> statement-breakpoint
CREATE INDEX "idx_ingest_runs_source_started" ON "ingest_runs" USING btree ("source","started_at" DESC NULLS LAST);