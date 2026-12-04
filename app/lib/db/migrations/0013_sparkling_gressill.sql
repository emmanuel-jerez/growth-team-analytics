ALTER TABLE "cro_split_test_snapshots" DROP CONSTRAINT "cro_split_test_snapshots_operation_check";--> statement-breakpoint
ALTER TABLE "cro_split_tests" ADD COLUMN "winner_member_id" uuid;--> statement-breakpoint
ALTER TABLE "cro_split_tests" ADD COLUMN "winner_effective_date" date;--> statement-breakpoint
ALTER TABLE "cro_split_tests" ADD COLUMN "winner_chosen_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "cro_split_tests" ADD COLUMN "winner_chosen_by_clerk_user_id" text;--> statement-breakpoint
ALTER TABLE "cro_split_tests" ADD COLUMN "winner_chosen_by_email" text;--> statement-breakpoint
ALTER TABLE "cro_split_test_snapshots" ADD CONSTRAINT "cro_split_test_snapshots_operation_check" CHECK ("cro_split_test_snapshots"."operation" IN ('create', 'update', 'archive', 'restore', 'choose_winner'));--> statement-breakpoint
ALTER TABLE "cro_split_tests" ADD CONSTRAINT "cro_split_tests_winner_complete_check" CHECK ((
        "cro_split_tests"."winner_member_id" IS NULL
        AND "cro_split_tests"."winner_effective_date" IS NULL
        AND "cro_split_tests"."winner_chosen_at" IS NULL
      ) OR (
        "cro_split_tests"."winner_member_id" IS NOT NULL
        AND "cro_split_tests"."winner_effective_date" IS NOT NULL
        AND "cro_split_tests"."winner_chosen_at" IS NOT NULL
      ));