CREATE TABLE "cro_split_test_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"test_id" uuid NOT NULL,
	"role" text NOT NULL,
	"destination_url" text NOT NULL,
	"amazon_attribution_campaign_name" text NOT NULL,
	"amazon_attribution_ad_group_name" text NOT NULL,
	"amazon_attribution_key" text NOT NULL,
	"canonical_ad_group_key" text,
	"split_percentage" numeric(5, 2),
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_cro_split_test_members_test_destination_url" UNIQUE("test_id","destination_url"),
	CONSTRAINT "uq_cro_split_test_members_test_attribution_key" UNIQUE("test_id","amazon_attribution_key"),
	CONSTRAINT "cro_split_test_members_role_check" CHECK ("cro_split_test_members"."role" IN ('control', 'variant')),
	CONSTRAINT "cro_split_test_members_split_percentage_check" CHECK ("cro_split_test_members"."split_percentage" IS NULL OR ("cro_split_test_members"."split_percentage" >= 0 AND "cro_split_test_members"."split_percentage" <= 100))
);
--> statement-breakpoint
CREATE TABLE "cro_split_tests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"product_slug" text NOT NULL,
	"channel_slug" text NOT NULL,
	"control_url" text NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date,
	"split_notes" text,
	"notes" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by_clerk_user_id" text,
	"updated_by_clerk_user_id" text,
	"created_by_email" text,
	"updated_by_email" text,
	CONSTRAINT "cro_split_tests_status_check" CHECK ("cro_split_tests"."status" IN ('draft', 'active', 'completed', 'archived')),
	CONSTRAINT "cro_split_tests_date_range_check" CHECK ("cro_split_tests"."ends_on" IS NULL OR "cro_split_tests"."ends_on" >= "cro_split_tests"."starts_on"),
	CONSTRAINT "cro_split_tests_version_check" CHECK ("cro_split_tests"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "cro_split_test_members" ADD CONSTRAINT "cro_split_test_members_test_id_cro_split_tests_id_fk" FOREIGN KEY ("test_id") REFERENCES "public"."cro_split_tests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cro_split_tests" ADD CONSTRAINT "cro_split_tests_product_slug_products_slug_fk" FOREIGN KEY ("product_slug") REFERENCES "public"."products"("slug") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "cro_split_tests" ADD CONSTRAINT "cro_split_tests_channel_slug_channels_slug_fk" FOREIGN KEY ("channel_slug") REFERENCES "public"."channels"("slug") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "idx_cro_split_test_members_test" ON "cro_split_test_members" USING btree ("test_id");--> statement-breakpoint
CREATE INDEX "idx_cro_split_test_members_attribution_key" ON "cro_split_test_members" USING btree ("amazon_attribution_key");--> statement-breakpoint
CREATE INDEX "idx_cro_split_test_members_canonical_ad_group" ON "cro_split_test_members" USING btree ("canonical_ad_group_key");--> statement-breakpoint
CREATE INDEX "idx_cro_split_tests_channel_dates" ON "cro_split_tests" USING btree ("channel_slug","starts_on","ends_on");--> statement-breakpoint
CREATE INDEX "idx_cro_split_tests_product" ON "cro_split_tests" USING btree ("product_slug");--> statement-breakpoint
CREATE INDEX "idx_cro_split_tests_control_url" ON "cro_split_tests" USING btree ("control_url");--> statement-breakpoint
CREATE INDEX "idx_cro_split_tests_status" ON "cro_split_tests" USING btree ("status");