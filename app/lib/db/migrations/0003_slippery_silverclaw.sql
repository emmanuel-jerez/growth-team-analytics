CREATE VIEW "public"."daily_attribution_revenue" AS (
    SELECT
      date,
      campaign_id,
      ad_group_id,
      publisher,
      campaign_name,
      ad_group_name,
      attributed_sales,
      brb_bonus_amount,
      COALESCE(attributed_sales, 0) + COALESCE(brb_bonus_amount, 0) AS revenue_with_brb,
      click_throughs,
      detail_page_views,
      add_to_carts,
      purchases,
      units_sold,
      total_attributed_sales
    FROM daily_attribution_performance
  );

-- Manual revert (drizzle migrations have no native down step):
--   DROP VIEW IF EXISTS "public"."daily_attribution_revenue";
