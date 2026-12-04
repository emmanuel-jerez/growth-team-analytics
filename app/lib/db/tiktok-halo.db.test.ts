import { neon } from "@neondatabase/serverless";
import { afterEach, describe, expect, it } from "vitest";

const TEST_PRODUCT_SLUG = "db_test_tiktok_halo";
const TEST_WEEK_START = "2100-06-07";
const TEST_BASELINE_START = "2100-04-12";
const TEST_BASELINE_END = "2100-06-06";
const TEST_LATER_BASELINE_START = "2100-06-07";
const TEST_LATER_BASELINE_END = "2100-07-04";

function requireDatabaseUrl(): string {
  const databaseUrl: string | undefined = process.env["DATABASE_URL"];
  if (databaseUrl === undefined || databaseUrl.trim() === "") {
    throw new Error("DATABASE_URL is required for database integration tests");
  }
  return databaseUrl;
}

const query = neon(requireDatabaseUrl());

async function seedTestProduct(): Promise<void> {
  await query`
    INSERT INTO products (slug, display_name)
    VALUES (${TEST_PRODUCT_SLUG}, 'TikTok Halo DB Test Product')
    ON CONFLICT (slug) DO NOTHING
  `;
}

async function deleteTestRows(): Promise<void> {
  await query`
    DELETE FROM weekly_amc_purchase_facts
    WHERE week_start = ${TEST_WEEK_START}
  `;
  await query`
    DELETE FROM weekly_amc_shopping_insight_facts
    WHERE week_start = ${TEST_WEEK_START}
  `;
  await query`
    DELETE FROM weekly_tiktok_activity_facts
    WHERE week_start = ${TEST_WEEK_START}
  `;
  await query`
    DELETE FROM reliability_windows
    WHERE kind = 'db_test_tiktok_halo'
  `;
  await query`
    DELETE FROM tiktok_halo_baselines
    WHERE (period_starts_on = ${TEST_BASELINE_START}
      AND period_ends_on = ${TEST_BASELINE_END})
      OR (period_starts_on = ${TEST_LATER_BASELINE_START}
      AND period_ends_on = ${TEST_LATER_BASELINE_END})
  `;
  await query`DELETE FROM products WHERE slug = ${TEST_PRODUCT_SLUG}`;
}

afterEach(async () => {
  await deleteTestRows();
});

describe("TikTok halo database constraints", () => {
  it("allows one account total alongside a product row but rejects a duplicate account total", async () => {
    await seedTestProduct();
    await query`
      INSERT INTO weekly_amc_purchase_facts (
        week_start,
        product_slug,
        total_sales,
        total_purchasers,
        ad_exposed_sales,
        ad_exposed_purchasers
      ) VALUES
        (${TEST_WEEK_START}, NULL, 1000, 100, 200, 20),
        (${TEST_WEEK_START}, ${TEST_PRODUCT_SLUG}, 400, 40, 80, 8)
    `;

    await expect(
      query`
        INSERT INTO weekly_amc_purchase_facts (
          week_start,
          product_slug,
          total_sales,
          total_purchasers,
          ad_exposed_sales,
          ad_exposed_purchasers
        ) VALUES (${TEST_WEEK_START}, NULL, 1000, 100, 200, 20)
      `,
    ).rejects.toThrow();
  });

  it("rejects non-Monday fact weeks and ad-exposed values above total values", async () => {
    await expect(
      query`
        INSERT INTO weekly_amc_purchase_facts (
          week_start,
          product_slug,
          total_sales,
          total_purchasers,
          ad_exposed_sales,
          ad_exposed_purchasers
        ) VALUES ('2100-06-08', NULL, 1000, 100, 200, 20)
      `,
    ).rejects.toThrow();
    await expect(
      query`
        INSERT INTO weekly_amc_purchase_facts (
          week_start,
          product_slug,
          total_sales,
          total_purchasers,
          ad_exposed_sales,
          ad_exposed_purchasers
        ) VALUES (${TEST_WEEK_START}, NULL, 1000, 100, 1001, 101)
      `,
    ).rejects.toThrow();
  });

  it("enforces Shopping Insights and TikTok weekly grains and non-negative metrics", async () => {
    await seedTestProduct();
    await query`
      INSERT INTO weekly_amc_shopping_insight_facts (
        week_start,
        product_slug,
        detail_page_views,
        sessions
      ) VALUES
        (${TEST_WEEK_START}, NULL, 1000, 500),
        (${TEST_WEEK_START}, ${TEST_PRODUCT_SLUG}, 400, 200)
    `;
    await expect(
      query`
        INSERT INTO weekly_amc_shopping_insight_facts (
          week_start,
          product_slug,
          detail_page_views,
          sessions
        ) VALUES (${TEST_WEEK_START}, NULL, 1000, 500)
      `,
    ).rejects.toThrow();
    await expect(
      query`
        INSERT INTO weekly_amc_shopping_insight_facts (
          week_start,
          product_slug,
          detail_page_views,
          sessions
        ) VALUES ('2100-06-08', NULL, -1, 500)
      `,
    ).rejects.toThrow();
    await query`
      INSERT INTO weekly_tiktok_activity_facts (
        week_start,
        paid_spend,
        organic_post_count,
        video_views
      ) VALUES (${TEST_WEEK_START}, 100, 2, 1000)
    `;
    await expect(
      query`
        INSERT INTO weekly_tiktok_activity_facts (
          week_start,
          paid_spend,
          organic_post_count,
          video_views
        ) VALUES ('2100-06-08', -1, -1, -1)
      `,
    ).rejects.toThrow();
  });

  it("rejects reliability windows whose end precedes their start", async () => {
    await seedTestProduct();
    await query`
      INSERT INTO reliability_windows (kind, starts_on, ends_on)
      VALUES ('db_test_tiktok_halo', '2100-06-07', '2100-06-13')
    `;
    await query`
      INSERT INTO reliability_windows (kind, product_slug, starts_on, ends_on)
      VALUES (
        'db_test_tiktok_halo',
        ${TEST_PRODUCT_SLUG},
        '2100-06-07',
        '2100-06-13'
      )
    `;
    await expect(
      query`
        INSERT INTO reliability_windows (kind, starts_on, ends_on)
        VALUES ('db_test_tiktok_halo', '2100-06-13', '2100-06-07')
      `,
    ).rejects.toThrow();
  });

  it("accepts distinct full ISO-week baseline periods and rejects malformed periods", async () => {
    await query`
      INSERT INTO tiktok_halo_baselines (
        period_starts_on,
        period_ends_on,
        weeks_included,
        weekly_organic_sales
      ) VALUES (${TEST_BASELINE_START}, ${TEST_BASELINE_END}, 8, 700)
    `;
    await query`
      INSERT INTO tiktok_halo_baselines (
        period_starts_on,
        period_ends_on,
        weeks_included,
        weekly_organic_sales
      ) VALUES (${TEST_LATER_BASELINE_START}, ${TEST_LATER_BASELINE_END}, 4, 650)
    `;
    await expect(
      query`
        INSERT INTO tiktok_halo_baselines (
          period_starts_on,
          period_ends_on,
          weeks_included,
          weekly_organic_sales
        ) VALUES (${TEST_BASELINE_START}, ${TEST_BASELINE_END}, 8, 700)
      `,
    ).rejects.toThrow();

    await expect(
      query`
        INSERT INTO tiktok_halo_baselines (
          period_starts_on,
          period_ends_on,
          weeks_included,
          weekly_organic_sales
        ) VALUES ('2100-04-13', ${TEST_BASELINE_END}, 8, 700)
      `,
    ).rejects.toThrow();
    await expect(
      query`
        INSERT INTO tiktok_halo_baselines (
          period_starts_on,
          period_ends_on,
          weeks_included,
          weekly_organic_sales
        ) VALUES (${TEST_BASELINE_START}, '2100-06-05', 8, 700)
      `,
    ).rejects.toThrow();
    await expect(
      query`
        INSERT INTO tiktok_halo_baselines (
          period_starts_on,
          period_ends_on,
          weeks_included,
          weekly_organic_sales
        ) VALUES (${TEST_BASELINE_START}, ${TEST_BASELINE_END}, 7, 700)
      `,
    ).rejects.toThrow();
  });
});
