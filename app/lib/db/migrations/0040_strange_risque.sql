CREATE TABLE "operational_incidents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"source" text NOT NULL,
	"window_start" date,
	"window_end" date,
	"classification" text NOT NULL,
	"slack_channel_id" text,
	"slack_thread_ts" text,
	"status" text DEFAULT 'open' NOT NULL,
	"evidence" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_operational_incidents_slack_thread" UNIQUE("slack_channel_id","slack_thread_ts"),
	CONSTRAINT "operational_incidents_kind_check" CHECK ("operational_incidents"."kind" IN ('ingest_failure', 'token_health', 'mapping_proposal')),
	CONSTRAINT "operational_incidents_status_check" CHECK ("operational_incidents"."status" IN ('open', 'recovered', 'proposal_pending', 'applied', 'dismissed')),
	CONSTRAINT "operational_incidents_window_consistency_check" CHECK (("operational_incidents"."window_start" IS NULL AND "operational_incidents"."window_end" IS NULL) OR ("operational_incidents"."window_start" IS NOT NULL AND "operational_incidents"."window_end" IS NOT NULL AND "operational_incidents"."window_start" <= "operational_incidents"."window_end")),
	CONSTRAINT "operational_incidents_thread_requires_channel_check" CHECK ("operational_incidents"."slack_thread_ts" IS NULL OR "operational_incidents"."slack_channel_id" IS NOT NULL)
);
--> statement-breakpoint
CREATE INDEX "idx_operational_incidents_source_status" ON "operational_incidents" USING btree ("source","status");--> statement-breakpoint
CREATE INDEX "idx_operational_incidents_kind_created" ON "operational_incidents" USING btree ("kind","created_at" DESC NULLS LAST);