CREATE TABLE "intelligems_automation_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"experience_id" text NOT NULL,
	"result" text NOT NULL,
	"reason_code" text,
	"fingerprint" text NOT NULL,
	"first_observed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_observed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"occurrence_count" integer DEFAULT 1 NOT NULL,
	"last_ingest_run_id" uuid,
	"notification_status" text DEFAULT 'not_required' NOT NULL,
	"notified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_intelligems_automation_attempt_fingerprint" UNIQUE("experience_id","fingerprint"),
	CONSTRAINT "intelligems_automation_attempt_result_check" CHECK ("intelligems_automation_attempts"."result" IN ('reconciled', 'blocked', 'skipped', 'unchanged')),
	CONSTRAINT "intelligems_automation_attempt_notification_check" CHECK ("intelligems_automation_attempts"."notification_status" IN ('not_required', 'pending', 'sent', 'failed')),
	CONSTRAINT "intelligems_automation_attempt_occurrence_check" CHECK ("intelligems_automation_attempts"."occurrence_count" >= 1)
);
--> statement-breakpoint
CREATE TABLE "intelligems_experience_dispositions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"experience_id" text NOT NULL,
	"disposition" text NOT NULL,
	"reason" text NOT NULL,
	"actor_kind" text NOT NULL,
	"actor_clerk_user_id" text,
	"actor_email" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "intelligems_experience_disposition_check" CHECK ("intelligems_experience_dispositions"."disposition" IN ('default', 'ignored', 'excluded_non_attribution')),
	CONSTRAINT "intelligems_experience_disposition_actor_check" CHECK ("intelligems_experience_dispositions"."actor_kind" IN ('system', 'user'))
);
--> statement-breakpoint
CREATE TABLE "intelligems_member_resolution_observations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"experience_id" text NOT NULL,
	"variation_id" text NOT NULL,
	"redirect_id" text NOT NULL,
	"ingest_run_id" uuid NOT NULL,
	"effective_url" text,
	"capture_status" text NOT NULL,
	"url_genius_url" text,
	"final_allowed_url" text,
	"attribution_tag" text,
	"amazon_attribution_campaign_name" text,
	"amazon_attribution_ad_group_name" text,
	"amazon_attribution_key" text,
	"canonical_ad_group_key" text,
	"resolution_method" text,
	"sanitized_evidence" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"observed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"live_capture" boolean DEFAULT false NOT NULL,
	"error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_intelligems_member_resolution_observation" UNIQUE("experience_id","variation_id","redirect_id","ingest_run_id"),
	CONSTRAINT "intelligems_member_resolution_capture_status_check" CHECK ("intelligems_member_resolution_observations"."capture_status" IN ('captured_tag', 'report_resolved', 'blocked', 'failed')),
	CONSTRAINT "intelligems_member_resolution_method_check" CHECK ("intelligems_member_resolution_observations"."resolution_method" IS NULL OR "intelligems_member_resolution_observations"."resolution_method" IN ('live_http', 'historical_import', 'verified_crosswalk')),
	CONSTRAINT "intelligems_member_resolution_success_check" CHECK ((
        "intelligems_member_resolution_observations"."capture_status" = 'captured_tag'
        AND "intelligems_member_resolution_observations"."attribution_tag" IS NOT NULL
      ) OR (
        "intelligems_member_resolution_observations"."capture_status" = 'report_resolved'
        AND "intelligems_member_resolution_observations"."attribution_tag" IS NOT NULL
        AND "intelligems_member_resolution_observations"."amazon_attribution_campaign_name" IS NOT NULL
        AND "intelligems_member_resolution_observations"."amazon_attribution_ad_group_name" IS NOT NULL
        AND "intelligems_member_resolution_observations"."amazon_attribution_key" IS NOT NULL
      ) OR (
        "intelligems_member_resolution_observations"."capture_status" IN ('blocked', 'failed')
        AND "intelligems_member_resolution_observations"."error_code" IS NOT NULL
      ))
);
--> statement-breakpoint
ALTER TABLE "cro_split_test_members" ADD COLUMN "intelligems_variation_id" text;--> statement-breakpoint
ALTER TABLE "cro_split_test_members" ADD COLUMN "intelligems_redirect_id" text;--> statement-breakpoint
ALTER TABLE "cro_split_tests" ADD COLUMN "intelligems_experience_id" text;--> statement-breakpoint
ALTER TABLE "intelligems_automation_attempts" ADD CONSTRAINT "intelligems_automation_attempts_last_ingest_run_id_ingest_runs_id_fk" FOREIGN KEY ("last_ingest_run_id") REFERENCES "public"."ingest_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intelligems_member_resolution_observations" ADD CONSTRAINT "intelligems_member_resolution_observations_ingest_run_id_ingest_runs_id_fk" FOREIGN KEY ("ingest_run_id") REFERENCES "public"."ingest_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_intelligems_automation_attempt_latest" ON "intelligems_automation_attempts" USING btree ("experience_id","last_observed_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_intelligems_automation_attempt_ingest_run" ON "intelligems_automation_attempts" USING btree ("last_ingest_run_id");--> statement-breakpoint
CREATE INDEX "idx_intelligems_experience_disposition_latest" ON "intelligems_experience_dispositions" USING btree ("experience_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_intelligems_member_resolution_latest" ON "intelligems_member_resolution_observations" USING btree ("experience_id","variation_id","redirect_id","observed_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_intelligems_member_resolution_ingest_run" ON "intelligems_member_resolution_observations" USING btree ("ingest_run_id");--> statement-breakpoint
ALTER TABLE "cro_split_test_members" ADD CONSTRAINT "uq_cro_split_test_members_intelligems_source" UNIQUE("test_id","intelligems_variation_id","intelligems_redirect_id");--> statement-breakpoint
ALTER TABLE "cro_split_tests" ADD CONSTRAINT "uq_cro_split_tests_intelligems_experience" UNIQUE("intelligems_experience_id");--> statement-breakpoint
ALTER TABLE "cro_split_test_members" ADD CONSTRAINT "cro_split_test_members_intelligems_source_check" CHECK (("cro_split_test_members"."intelligems_variation_id" IS NULL AND "cro_split_test_members"."intelligems_redirect_id" IS NULL) OR ("cro_split_test_members"."intelligems_variation_id" IS NOT NULL AND "cro_split_test_members"."intelligems_redirect_id" IS NOT NULL));