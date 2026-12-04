ALTER TABLE "meta_ad_group_url_mappings" DROP CONSTRAINT "meta_ad_group_url_mappings_channel_slug_destination_url_pk";--> statement-breakpoint
ALTER TABLE "meta_ad_group_url_mappings" ADD COLUMN "effective_from" date DEFAULT '2020-01-01' NOT NULL;--> statement-breakpoint
ALTER TABLE "meta_ad_group_url_mappings" ADD CONSTRAINT "meta_ad_group_url_mappings_pk" PRIMARY KEY("channel_slug","destination_url","effective_from");--> statement-breakpoint
CREATE INDEX "idx_meta_ad_group_url_mappings_url_effective" ON "meta_ad_group_url_mappings" USING btree ("destination_url","effective_from");
