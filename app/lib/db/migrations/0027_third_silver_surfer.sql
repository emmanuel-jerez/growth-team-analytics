CREATE TABLE "intelligems_experience_snapshots" (
	"experience_id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"category" text NOT NULL,
	"status" text NOT NULL,
	"started_at" timestamp with time zone,
	"paused_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"last_updated_at" timestamp with time zone,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	"raw_payload" jsonb NOT NULL,
	"sync_status" text DEFAULT 'synced' NOT NULL,
	"sync_error_message" text,
	"last_ingest_run_id" uuid,
	CONSTRAINT "intelligems_exp_category_check" CHECK ("intelligems_experience_snapshots"."category" IN ('experiment', 'personalization')),
	CONSTRAINT "intelligems_exp_status_check" CHECK ("intelligems_experience_snapshots"."status" IN ('pending', 'started', 'ended', 'paused')),
	CONSTRAINT "intelligems_exp_sync_status_check" CHECK ("intelligems_experience_snapshots"."sync_status" IN ('synced', 'skipped', 'failed_validation'))
);
--> statement-breakpoint
CREATE TABLE "intelligems_split_url_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"experience_id" text NOT NULL,
	"variation_id" text NOT NULL,
	"redirect_id" text NOT NULL,
	"variation_name" text NOT NULL,
	"is_control" boolean NOT NULL,
	"split_percentage" numeric(5, 2),
	"display_order" integer,
	"redirect_group" integer,
	"origin_url" text,
	"destination_url" text,
	"query_params" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"redirect_type" text,
	"filter_type" text,
	"redirect_once" boolean,
	"skip" boolean,
	"normalized_origin_url" text,
	"normalized_destination_url" text,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ingest_run_id" uuid,
	CONSTRAINT "uq_intelligems_split_member_redirect" UNIQUE("experience_id","variation_id","redirect_id"),
	CONSTRAINT "intelligems_split_pct_check" CHECK ("intelligems_split_url_members"."split_percentage" IS NULL OR ("intelligems_split_url_members"."split_percentage" >= 0 AND "intelligems_split_url_members"."split_percentage" <= 100))
);
--> statement-breakpoint
ALTER TABLE "intelligems_experience_snapshots" ADD CONSTRAINT "intelligems_experience_snapshots_last_ingest_run_id_ingest_runs_id_fk" FOREIGN KEY ("last_ingest_run_id") REFERENCES "public"."ingest_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intelligems_split_url_members" ADD CONSTRAINT "intelligems_split_url_members_experience_id_intelligems_experience_snapshots_experience_id_fk" FOREIGN KEY ("experience_id") REFERENCES "public"."intelligems_experience_snapshots"("experience_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intelligems_split_url_members" ADD CONSTRAINT "intelligems_split_url_members_ingest_run_id_ingest_runs_id_fk" FOREIGN KEY ("ingest_run_id") REFERENCES "public"."ingest_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_intelligems_exp_status_updated" ON "intelligems_experience_snapshots" USING btree ("status","last_updated_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_intelligems_exp_ingest_run" ON "intelligems_experience_snapshots" USING btree ("last_ingest_run_id");--> statement-breakpoint
CREATE INDEX "idx_intelligems_split_members_experience" ON "intelligems_split_url_members" USING btree ("experience_id");--> statement-breakpoint
CREATE INDEX "idx_intelligems_split_members_destination" ON "intelligems_split_url_members" USING btree ("destination_url");--> statement-breakpoint
CREATE INDEX "idx_intelligems_split_members_ingest_run" ON "intelligems_split_url_members" USING btree ("ingest_run_id");