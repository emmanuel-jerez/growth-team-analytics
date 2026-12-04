CREATE TABLE "daily_attribution_performance" (
	"date" date NOT NULL,
	"campaign_id" text NOT NULL,
	"ad_group_id" text NOT NULL,
	"publisher" text NOT NULL,
	"campaign_name" text,
	"ad_group_name" text,
	"click_throughs" integer DEFAULT 0 NOT NULL,
	"detail_page_views" integer DEFAULT 0 NOT NULL,
	"add_to_carts" integer DEFAULT 0 NOT NULL,
	"purchases" integer DEFAULT 0 NOT NULL,
	"units_sold" integer DEFAULT 0 NOT NULL,
	"attributed_sales" numeric(12, 2),
	"total_attributed_sales" numeric(12, 2),
	"brb_bonus_amount" numeric(12, 2),
	CONSTRAINT "daily_attribution_performance_date_ad_group_id_publisher_pk" PRIMARY KEY("date","ad_group_id","publisher")
);
--> statement-breakpoint
CREATE INDEX "idx_attribution_ad_group_name" ON "daily_attribution_performance" USING btree ("ad_group_name");--> statement-breakpoint
CREATE INDEX "idx_attribution_campaign_id" ON "daily_attribution_performance" USING btree ("campaign_id");