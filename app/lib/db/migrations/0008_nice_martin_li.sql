CREATE TABLE "daily_ad_group_performance" (
	"date" date NOT NULL,
	"channel_slug" text NOT NULL,
	"canonical_ad_group_key" text NOT NULL,
	"ad_spend" numeric(12, 2),
	"impressions" integer,
	"clicks" integer,
	CONSTRAINT "daily_ad_group_performance_date_channel_slug_canonical_ad_group_key_pk" PRIMARY KEY("date","channel_slug","canonical_ad_group_key")
);
--> statement-breakpoint
CREATE TABLE "meta_ad_group_url_mappings" (
	"channel_slug" text NOT NULL,
	"destination_url" text NOT NULL,
	"campaign_name" text NOT NULL,
	"ad_group_name" text NOT NULL,
	"canonical_ad_group_key" text NOT NULL,
	"product_slug" text NOT NULL,
	"country_code" text NOT NULL,
	"label" text,
	"unique_url_id" text,
	CONSTRAINT "meta_ad_group_url_mappings_channel_slug_destination_url_pk" PRIMARY KEY("channel_slug","destination_url")
);
--> statement-breakpoint
ALTER TABLE "daily_ad_group_performance" ADD CONSTRAINT "daily_ad_group_performance_channel_slug_channels_slug_fk" FOREIGN KEY ("channel_slug") REFERENCES "public"."channels"("slug") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "meta_ad_group_url_mappings" ADD CONSTRAINT "meta_ad_group_url_mappings_channel_slug_channels_slug_fk" FOREIGN KEY ("channel_slug") REFERENCES "public"."channels"("slug") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "meta_ad_group_url_mappings" ADD CONSTRAINT "meta_ad_group_url_mappings_product_slug_products_slug_fk" FOREIGN KEY ("product_slug") REFERENCES "public"."products"("slug") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "meta_ad_group_url_mappings" ADD CONSTRAINT "meta_ad_group_url_mappings_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "idx_daily_ad_group_performance_channel_date" ON "daily_ad_group_performance" USING btree ("channel_slug","date");--> statement-breakpoint
CREATE INDEX "idx_daily_ad_group_performance_ad_group" ON "daily_ad_group_performance" USING btree ("canonical_ad_group_key");--> statement-breakpoint
CREATE INDEX "idx_meta_ad_group_url_mappings_ad_group" ON "meta_ad_group_url_mappings" USING btree ("canonical_ad_group_key");--> statement-breakpoint
CREATE INDEX "idx_meta_ad_group_url_mappings_bucket" ON "meta_ad_group_url_mappings" USING btree ("channel_slug","country_code","product_slug");