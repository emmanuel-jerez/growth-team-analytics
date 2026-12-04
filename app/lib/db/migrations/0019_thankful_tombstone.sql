CREATE TABLE "weekly_unit_demand_forecasts" (
	"week_start_date" date NOT NULL,
	"product_slug" text NOT NULL,
	"sales_channel_slug" text NOT NULL,
	"forecasted_units" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by_clerk_user_id" text NOT NULL,
	"updated_by_email" text,
	CONSTRAINT "weekly_unit_demand_forecasts_week_start_date_product_slug_sales_channel_slug_pk" PRIMARY KEY("week_start_date","product_slug","sales_channel_slug"),
	CONSTRAINT "weekly_unit_demand_forecasts_units_check" CHECK ("weekly_unit_demand_forecasts"."forecasted_units" >= 0)
);
--> statement-breakpoint
ALTER TABLE "weekly_unit_demand_forecasts" ADD CONSTRAINT "weekly_unit_demand_forecasts_product_slug_products_slug_fk" FOREIGN KEY ("product_slug") REFERENCES "public"."products"("slug") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "weekly_unit_demand_forecasts" ADD CONSTRAINT "weekly_unit_demand_forecasts_sales_channel_slug_sales_channels_slug_fk" FOREIGN KEY ("sales_channel_slug") REFERENCES "public"."sales_channels"("slug") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "idx_weekly_unit_demand_forecasts_product" ON "weekly_unit_demand_forecasts" USING btree ("product_slug");--> statement-breakpoint
CREATE INDEX "idx_weekly_unit_demand_forecasts_channel_week" ON "weekly_unit_demand_forecasts" USING btree ("sales_channel_slug","week_start_date");