CREATE TABLE "meta_url_mapping_exceptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"resolution_type" text NOT NULL,
	"normalized_destination_url" text,
	"campaign_name" text,
	"ad_set_name" text,
	"ad_id" text,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"override_product_slug" text,
	"override_canonical_ad_group_key" text,
	"reason" text NOT NULL,
	"created_by_clerk_user_id" text NOT NULL,
	"created_by_email" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by_clerk_user_id" text NOT NULL,
	"updated_by_email" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_by_clerk_user_id" text,
	"archived_by_email" text,
	"archived_at" timestamp with time zone,
	CONSTRAINT "meta_url_mapping_exceptions_status_check" CHECK ("meta_url_mapping_exceptions"."status" IN ('active', 'archived')),
	CONSTRAINT "meta_url_mapping_exceptions_resolution_check" CHECK ("meta_url_mapping_exceptions"."resolution_type" IN ('reviewed', 'override', 'exclude')),
	CONSTRAINT "meta_url_mapping_exceptions_date_range_check" CHECK ("meta_url_mapping_exceptions"."ends_on" >= "meta_url_mapping_exceptions"."starts_on"),
	CONSTRAINT "meta_url_mapping_exceptions_scope_check" CHECK ("meta_url_mapping_exceptions"."normalized_destination_url" IS NOT NULL OR "meta_url_mapping_exceptions"."campaign_name" IS NOT NULL OR "meta_url_mapping_exceptions"."ad_set_name" IS NOT NULL OR "meta_url_mapping_exceptions"."ad_id" IS NOT NULL),
	CONSTRAINT "meta_url_mapping_exceptions_override_targets_check" CHECK ((
        "meta_url_mapping_exceptions"."resolution_type" = 'override'
        AND (
          "meta_url_mapping_exceptions"."override_product_slug" IS NOT NULL
          OR "meta_url_mapping_exceptions"."override_canonical_ad_group_key" IS NOT NULL
        )
      ) OR (
        "meta_url_mapping_exceptions"."resolution_type" <> 'override'
        AND "meta_url_mapping_exceptions"."override_product_slug" IS NULL
        AND "meta_url_mapping_exceptions"."override_canonical_ad_group_key" IS NULL
      )),
	CONSTRAINT "meta_url_mapping_exceptions_archive_check" CHECK ((
        "meta_url_mapping_exceptions"."status" = 'archived'
        AND "meta_url_mapping_exceptions"."archived_by_clerk_user_id" IS NOT NULL
        AND "meta_url_mapping_exceptions"."archived_at" IS NOT NULL
      ) OR (
        "meta_url_mapping_exceptions"."status" = 'active'
        AND "meta_url_mapping_exceptions"."archived_by_clerk_user_id" IS NULL
        AND "meta_url_mapping_exceptions"."archived_by_email" IS NULL
        AND "meta_url_mapping_exceptions"."archived_at" IS NULL
      ))
);
--> statement-breakpoint
ALTER TABLE "meta_url_mapping_exceptions" ADD CONSTRAINT "meta_url_mapping_exceptions_override_product_slug_products_slug_fk" FOREIGN KEY ("override_product_slug") REFERENCES "public"."products"("slug") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "idx_meta_url_mapping_exceptions_active_window" ON "meta_url_mapping_exceptions" USING btree ("status","starts_on","ends_on");--> statement-breakpoint
CREATE INDEX "idx_meta_url_mapping_exceptions_url" ON "meta_url_mapping_exceptions" USING btree ("normalized_destination_url");--> statement-breakpoint
CREATE INDEX "idx_meta_url_mapping_exceptions_ad" ON "meta_url_mapping_exceptions" USING btree ("ad_id");
