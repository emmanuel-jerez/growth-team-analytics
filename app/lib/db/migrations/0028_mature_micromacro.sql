CREATE TABLE "meta_ad_creative_url_cache" (
	"ad_id" text PRIMARY KEY NOT NULL,
	"creatives" jsonb NOT NULL,
	"fetched_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "idx_meta_ad_creative_url_cache_fetched_at" ON "meta_ad_creative_url_cache" USING btree ("fetched_at");