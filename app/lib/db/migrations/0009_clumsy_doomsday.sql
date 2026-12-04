CREATE TABLE "destination_url_mapping_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"mapping_id" uuid NOT NULL,
	"mapping_version" integer NOT NULL,
	"operation" text NOT NULL,
	"snapshot" jsonb NOT NULL,
	"actor_clerk_user_id" text,
	"actor_email" text,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "destination_url_mapping_snapshots_operation_check" CHECK ("destination_url_mapping_snapshots"."operation" IN ('create', 'update', 'disable', 'restore', 'delete')),
	CONSTRAINT "destination_url_mapping_snapshots_version_check" CHECK ("destination_url_mapping_snapshots"."mapping_version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "destination_url_mappings" DROP CONSTRAINT "destination_url_mappings_pkey";--> statement-breakpoint
ALTER TABLE "destination_url_mappings" ADD COLUMN "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL;--> statement-breakpoint
ALTER TABLE "destination_url_mappings" ADD COLUMN "status" text DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE "destination_url_mappings" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "destination_url_mappings" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "destination_url_mappings" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "destination_url_mappings" ADD COLUMN "created_by_clerk_user_id" text;--> statement-breakpoint
ALTER TABLE "destination_url_mappings" ADD COLUMN "updated_by_clerk_user_id" text;--> statement-breakpoint
ALTER TABLE "destination_url_mappings" ADD COLUMN "created_by_email" text;--> statement-breakpoint
ALTER TABLE "destination_url_mappings" ADD COLUMN "updated_by_email" text;--> statement-breakpoint
ALTER TABLE "destination_url_mapping_snapshots" ADD CONSTRAINT "destination_url_mapping_snapshots_mapping_id_destination_url_mappings_id_fk" FOREIGN KEY ("mapping_id") REFERENCES "public"."destination_url_mappings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_destination_url_mapping_snapshots_mapping" ON "destination_url_mapping_snapshots" USING btree ("mapping_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_destination_url_mappings_status" ON "destination_url_mappings" USING btree ("status");--> statement-breakpoint
ALTER TABLE "destination_url_mappings" ADD CONSTRAINT "uq_destination_url_mappings_destination_url" UNIQUE("destination_url");--> statement-breakpoint
ALTER TABLE "destination_url_mappings" ADD CONSTRAINT "destination_url_mappings_status_check" CHECK ("destination_url_mappings"."status" IN ('active', 'disabled'));--> statement-breakpoint
ALTER TABLE "destination_url_mappings" ADD CONSTRAINT "destination_url_mappings_version_check" CHECK ("destination_url_mappings"."version" >= 1);
