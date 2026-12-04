CREATE TABLE "daily_spend_coverage" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reconciliation_run_id" uuid NOT NULL,
	"date" date NOT NULL,
	"channel_slug" text NOT NULL,
	"country_code" text NOT NULL,
	"covered" boolean NOT NULL,
	"spend" numeric(12, 2),
	"spend_fact_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_daily_spend_coverage_run_date_scope" UNIQUE("reconciliation_run_id","date","channel_slug","country_code"),
	CONSTRAINT "daily_spend_coverage_fact_count_check" CHECK ("daily_spend_coverage"."spend_fact_count" >= 0),
	CONSTRAINT "daily_spend_coverage_covered_consistency_check" CHECK (("daily_spend_coverage"."covered" = true AND "daily_spend_coverage"."spend_fact_count" > 0) OR ("daily_spend_coverage"."covered" = false AND "daily_spend_coverage"."spend_fact_count" = 0))
);
--> statement-breakpoint
ALTER TABLE "daily_spend_coverage" ADD CONSTRAINT "daily_spend_coverage_reconciliation_run_id_ingest_runs_id_fk" FOREIGN KEY ("reconciliation_run_id") REFERENCES "public"."ingest_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_spend_coverage" ADD CONSTRAINT "daily_spend_coverage_channel_slug_channels_slug_fk" FOREIGN KEY ("channel_slug") REFERENCES "public"."channels"("slug") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "daily_spend_coverage" ADD CONSTRAINT "daily_spend_coverage_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "idx_daily_spend_coverage_scope_date" ON "daily_spend_coverage" USING btree ("channel_slug","country_code","date");--> statement-breakpoint
CREATE INDEX "idx_daily_spend_coverage_run" ON "daily_spend_coverage" USING btree ("reconciliation_run_id");