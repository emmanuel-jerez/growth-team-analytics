CREATE TABLE "destination_url_mappings" (
	"destination_url" text PRIMARY KEY NOT NULL,
	"channel_slug" text NOT NULL,
	"country_code" text NOT NULL,
	"product_slug" text NOT NULL,
	"label" text NOT NULL,
	"notes" text
);
--> statement-breakpoint
ALTER TABLE "destination_url_mappings" ADD CONSTRAINT "destination_url_mappings_channel_slug_channels_slug_fk" FOREIGN KEY ("channel_slug") REFERENCES "public"."channels"("slug") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "destination_url_mappings" ADD CONSTRAINT "destination_url_mappings_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "destination_url_mappings" ADD CONSTRAINT "destination_url_mappings_product_slug_products_slug_fk" FOREIGN KEY ("product_slug") REFERENCES "public"."products"("slug") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "idx_destination_url_mappings_bucket" ON "destination_url_mappings" USING btree ("channel_slug","country_code","product_slug");