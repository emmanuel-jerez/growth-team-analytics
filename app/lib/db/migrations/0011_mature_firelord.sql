CREATE TABLE "cro_split_test_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"test_id" uuid NOT NULL,
	"test_version" integer NOT NULL,
	"operation" text NOT NULL,
	"snapshot" jsonb NOT NULL,
	"actor_clerk_user_id" text,
	"actor_email" text,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cro_split_test_snapshots_operation_check" CHECK ("cro_split_test_snapshots"."operation" IN ('create', 'update', 'archive', 'restore')),
	CONSTRAINT "cro_split_test_snapshots_version_check" CHECK ("cro_split_test_snapshots"."test_version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "cro_split_test_snapshots" ADD CONSTRAINT "cro_split_test_snapshots_test_id_cro_split_tests_id_fk" FOREIGN KEY ("test_id") REFERENCES "public"."cro_split_tests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_cro_split_test_snapshots_test" ON "cro_split_test_snapshots" USING btree ("test_id");