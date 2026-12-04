CREATE TABLE "product_external_ids" (
	"source" text NOT NULL,
	"external_id" text NOT NULL,
	"product_slug" text NOT NULL,
	CONSTRAINT "product_external_ids_source_external_id_pk" PRIMARY KEY("source","external_id")
);
--> statement-breakpoint
ALTER TABLE "product_external_ids" ADD CONSTRAINT "product_external_ids_product_slug_products_slug_fk" FOREIGN KEY ("product_slug") REFERENCES "public"."products"("slug") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "idx_product_external_ids_product" ON "product_external_ids" USING btree ("product_slug");