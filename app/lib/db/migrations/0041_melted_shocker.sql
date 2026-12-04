CREATE TABLE "daily_northbeam_ad_performance" (
	"date" date NOT NULL,
	"platform" text NOT NULL,
	"campaign_id" text NOT NULL,
	"campaign_name" text NOT NULL,
	"ad_set_id" text NOT NULL,
	"ad_set_name" text NOT NULL,
	"ad_id" text NOT NULL,
	"ad_name" text NOT NULL,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"attribution_model" text NOT NULL,
	"attribution_window_days" smallint NOT NULL,
	"accounting_mode" text NOT NULL,
	"spend" numeric(18, 6),
	"attributed_revenue" numeric(18, 6),
	"transactions" numeric(18, 6),
	"visits" numeric(18, 6),
	"impressions" numeric(18, 6),
	"ingest_run_id" uuid NOT NULL,
	"fetched_at" timestamp with time zone NOT NULL,
	CONSTRAINT "daily_northbeam_ad_performance_date_platform_campaign_id_ad_set_id_ad_id_attribution_model_attribution_window_days_accounting_mode_pk" PRIMARY KEY("date","platform","campaign_id","ad_set_id","ad_id","attribution_model","attribution_window_days","accounting_mode"),
	CONSTRAINT "daily_northbeam_ad_performance_window_check" CHECK ("daily_northbeam_ad_performance"."attribution_window_days" IN (1, 3, 7, 14, 30, 60, 90)),
	CONSTRAINT "daily_northbeam_ad_performance_accounting_mode_check" CHECK ("daily_northbeam_ad_performance"."accounting_mode" IN ('cash', 'accrual'))
);
--> statement-breakpoint
ALTER TABLE "daily_northbeam_ad_performance" ADD CONSTRAINT "daily_northbeam_ad_performance_ingest_run_id_ingest_runs_id_fk" FOREIGN KEY ("ingest_run_id") REFERENCES "public"."ingest_runs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_daily_northbeam_ad_performance_ad" ON "daily_northbeam_ad_performance" USING btree ("ad_id","date");--> statement-breakpoint
CREATE INDEX "idx_daily_northbeam_ad_performance_platform_date" ON "daily_northbeam_ad_performance" USING btree ("platform","date");--> statement-breakpoint
CREATE INDEX "idx_daily_northbeam_ad_performance_run" ON "daily_northbeam_ad_performance" USING btree ("ingest_run_id");