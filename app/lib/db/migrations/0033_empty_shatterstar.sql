CREATE TABLE "intelligems_attribution_crosswalk" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"attribution_tag" text NOT NULL,
	"campaign_name" text NOT NULL,
	"ad_group_name" text NOT NULL,
	"amazon_attribution_key" text NOT NULL,
	"canonical_ad_group_key" text NOT NULL,
	"channel_slug" text NOT NULL,
	"country_code" text NOT NULL,
	"product_slug" text NOT NULL,
	"source_kind" text NOT NULL,
	"source_record_id" text NOT NULL,
	"source_status" text DEFAULT 'unknown' NOT NULL,
	"source_updated_at" timestamp with time zone,
	"first_verified_at" timestamp with time zone NOT NULL,
	"last_verified_at" timestamp with time zone NOT NULL,
	"effective_from" timestamp with time zone NOT NULL,
	"effective_to" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_intelligems_attribution_crosswalk_source_record" UNIQUE("source_kind","source_record_id","effective_from"),
	CONSTRAINT "intelligems_attribution_crosswalk_tag_check" CHECK ("intelligems_attribution_crosswalk"."attribution_tag" ~ '^maas_adg_[A-Za-z0-9_-]+$'),
	CONSTRAINT "intelligems_attribution_crosswalk_source_kind_check" CHECK ("intelligems_attribution_crosswalk"."source_kind" IN ('amazon_attribution_tag_registry')),
	CONSTRAINT "intelligems_attribution_crosswalk_source_status_check" CHECK ("intelligems_attribution_crosswalk"."source_status" IN ('active', 'inactive', 'unknown')),
	CONSTRAINT "intelligems_attribution_crosswalk_effective_window_check" CHECK ("intelligems_attribution_crosswalk"."effective_to" IS NULL OR "intelligems_attribution_crosswalk"."effective_to" > "intelligems_attribution_crosswalk"."effective_from"),
	CONSTRAINT "intelligems_attribution_crosswalk_verification_window_check" CHECK ("intelligems_attribution_crosswalk"."last_verified_at" >= "intelligems_attribution_crosswalk"."first_verified_at")
);
--> statement-breakpoint
ALTER TABLE "intelligems_attribution_crosswalk" ADD CONSTRAINT "intelligems_attribution_crosswalk_channel_slug_channels_slug_fk" FOREIGN KEY ("channel_slug") REFERENCES "public"."channels"("slug") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "intelligems_attribution_crosswalk" ADD CONSTRAINT "intelligems_attribution_crosswalk_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "intelligems_attribution_crosswalk" ADD CONSTRAINT "intelligems_attribution_crosswalk_product_slug_products_slug_fk" FOREIGN KEY ("product_slug") REFERENCES "public"."products"("slug") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "idx_intelligems_attribution_crosswalk_lookup" ON "intelligems_attribution_crosswalk" USING btree ("attribution_tag","effective_from","effective_to");--> statement-breakpoint
CREATE INDEX "idx_intelligems_attribution_crosswalk_reporting_identity" ON "intelligems_attribution_crosswalk" USING btree ("canonical_ad_group_key");