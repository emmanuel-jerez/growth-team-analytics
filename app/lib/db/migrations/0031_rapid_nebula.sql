DROP INDEX "idx_reliability_windows_dates";--> statement-breakpoint
ALTER TABLE "reliability_windows" ADD COLUMN "product_slug" text;--> statement-breakpoint
ALTER TABLE "reliability_windows" ADD CONSTRAINT "reliability_windows_product_slug_products_slug_fk" FOREIGN KEY ("product_slug") REFERENCES "public"."products"("slug") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "idx_reliability_windows_scope_dates" ON "reliability_windows" USING btree ("product_slug","starts_on","ends_on");