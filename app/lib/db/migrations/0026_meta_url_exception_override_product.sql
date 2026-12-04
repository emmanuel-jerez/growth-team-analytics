ALTER TABLE "meta_url_mapping_exceptions" DROP CONSTRAINT "meta_url_mapping_exceptions_override_targets_check";--> statement-breakpoint
ALTER TABLE "meta_url_mapping_exceptions" ADD CONSTRAINT "meta_url_mapping_exceptions_override_targets_check" CHECK ((
        "meta_url_mapping_exceptions"."resolution_type" = 'override'
        AND "meta_url_mapping_exceptions"."override_product_slug" IS NOT NULL
      ) OR (
        "meta_url_mapping_exceptions"."resolution_type" <> 'override'
        AND "meta_url_mapping_exceptions"."override_product_slug" IS NULL
        AND "meta_url_mapping_exceptions"."override_canonical_ad_group_key" IS NULL
      ));
