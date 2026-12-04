CREATE TABLE "daily_unit_demand_forecasts" (
	"date" date NOT NULL,
	"product_slug" text NOT NULL,
	"sales_channel_slug" text NOT NULL,
	"forecasted_units" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by_clerk_user_id" text NOT NULL,
	"updated_by_email" text,
	CONSTRAINT "daily_unit_demand_forecasts_date_product_slug_sales_channel_slug_pk" PRIMARY KEY("date","product_slug","sales_channel_slug"),
	CONSTRAINT "daily_unit_demand_forecasts_units_check" CHECK ("daily_unit_demand_forecasts"."forecasted_units" >= 0),
	CONSTRAINT "daily_unit_demand_forecasts_units_int_range_check" CHECK ("daily_unit_demand_forecasts"."forecasted_units" <= 2147483647)
);
--> statement-breakpoint
ALTER TABLE "daily_unit_demand_forecasts" ADD CONSTRAINT "daily_unit_demand_forecasts_product_slug_products_slug_fk" FOREIGN KEY ("product_slug") REFERENCES "public"."products"("slug") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "daily_unit_demand_forecasts" ADD CONSTRAINT "daily_unit_demand_forecasts_sales_channel_slug_sales_channels_slug_fk" FOREIGN KEY ("sales_channel_slug") REFERENCES "public"."sales_channels"("slug") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "idx_daily_unit_demand_forecasts_product" ON "daily_unit_demand_forecasts" USING btree ("product_slug");--> statement-breakpoint
CREATE INDEX "idx_daily_unit_demand_forecasts_channel_date" ON "daily_unit_demand_forecasts" USING btree ("sales_channel_slug","date");