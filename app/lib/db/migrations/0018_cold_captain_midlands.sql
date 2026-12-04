CREATE TABLE "daily_unit_sales" (
	"date" date NOT NULL,
	"product_slug" text NOT NULL,
	"sales_channel_slug" text NOT NULL,
	"units_sold" integer NOT NULL,
	"source" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "daily_unit_sales_date_product_slug_sales_channel_slug_pk" PRIMARY KEY("date","product_slug","sales_channel_slug"),
	CONSTRAINT "daily_unit_sales_units_sold_check" CHECK ("daily_unit_sales"."units_sold" >= 0)
);
--> statement-breakpoint
CREATE TABLE "sales_channels" (
	"slug" text PRIMARY KEY NOT NULL,
	"display_name" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "daily_unit_sales" ADD CONSTRAINT "daily_unit_sales_product_slug_products_slug_fk" FOREIGN KEY ("product_slug") REFERENCES "public"."products"("slug") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "daily_unit_sales" ADD CONSTRAINT "daily_unit_sales_sales_channel_slug_sales_channels_slug_fk" FOREIGN KEY ("sales_channel_slug") REFERENCES "public"."sales_channels"("slug") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "idx_daily_unit_sales_product" ON "daily_unit_sales" USING btree ("product_slug");--> statement-breakpoint
CREATE INDEX "idx_daily_unit_sales_channel_date" ON "daily_unit_sales" USING btree ("sales_channel_slug","date");