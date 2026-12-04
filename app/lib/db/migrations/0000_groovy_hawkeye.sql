CREATE TABLE "channels" (
	"slug" text PRIMARY KEY NOT NULL,
	"display_name" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "countries" (
	"code" text PRIMARY KEY NOT NULL,
	"display_name" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "daily_ad_performance" (
	"date" date NOT NULL,
	"channel_slug" text NOT NULL,
	"country_code" text NOT NULL,
	"product_slug" text NOT NULL,
	"ad_spend" numeric(12, 2),
	"ad_revenue" numeric(12, 2),
	"notes" text,
	CONSTRAINT "daily_ad_performance_date_channel_slug_country_code_product_slug_pk" PRIMARY KEY("date","channel_slug","country_code","product_slug")
);
--> statement-breakpoint
CREATE TABLE "daily_product_revenue" (
	"date" date NOT NULL,
	"product_slug" text NOT NULL,
	"revenue" numeric(12, 2),
	"notes" text,
	CONSTRAINT "daily_product_revenue_date_product_slug_pk" PRIMARY KEY("date","product_slug")
);
--> statement-breakpoint
CREATE TABLE "daily_summary" (
	"date" date PRIMARY KEY NOT NULL,
	"day_of_week" smallint,
	"total_ad_spend" numeric(12, 2),
	"total_amazon_revenue" numeric(12, 2),
	"asin_diff_vs_overall" numeric(12, 2),
	"mer" numeric(8, 4),
	"contribution_margin" numeric(12, 2),
	"notes" text
);
--> statement-breakpoint
CREATE TABLE "products" (
	"slug" text PRIMARY KEY NOT NULL,
	"display_name" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "daily_ad_performance" ADD CONSTRAINT "daily_ad_performance_channel_slug_channels_slug_fk" FOREIGN KEY ("channel_slug") REFERENCES "public"."channels"("slug") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "daily_ad_performance" ADD CONSTRAINT "daily_ad_performance_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "daily_ad_performance" ADD CONSTRAINT "daily_ad_performance_product_slug_products_slug_fk" FOREIGN KEY ("product_slug") REFERENCES "public"."products"("slug") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "daily_product_revenue" ADD CONSTRAINT "daily_product_revenue_product_slug_products_slug_fk" FOREIGN KEY ("product_slug") REFERENCES "public"."products"("slug") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "idx_daily_ad_performance_channel" ON "daily_ad_performance" USING btree ("channel_slug");--> statement-breakpoint
CREATE INDEX "idx_daily_ad_performance_product" ON "daily_ad_performance" USING btree ("product_slug");--> statement-breakpoint
CREATE INDEX "idx_daily_ad_performance_country" ON "daily_ad_performance" USING btree ("country_code");--> statement-breakpoint
CREATE INDEX "idx_daily_product_revenue_product" ON "daily_product_revenue" USING btree ("product_slug");