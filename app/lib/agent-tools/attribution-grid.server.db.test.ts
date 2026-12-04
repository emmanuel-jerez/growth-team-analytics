/**
 * Database parity check: the agent tools attribution grid must report the
 * same BRB-inclusive revenue as the dashboard funnel helper
 * (`fetchFunnelByProduct`) for the same window, and its ROAS must equal
 * revenue_with_brb / ad_spend computed from the seeded rows (invariants 1
 * and 8).
 */

import { neon } from "@neondatabase/serverless";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { fetchFunnelByProduct } from "~/lib/attribution/attribution-funnel.server";
import { fetchAttributionGridSlice } from "./attribution-grid.server";

const TEST_KEY_PREFIX = "DB_TEST_AGENT_TOOLS_GRID";
const TEST_PRODUCT_SLUG = "db_test_agent_tools_grid_product";
const SINCE = "2001-01-01";
const UNTIL = "2001-01-02";

function requireDatabaseUrl(): string {
  const databaseUrl = process.env["DATABASE_URL"];
  if (databaseUrl === undefined || databaseUrl.trim() === "") {
    throw new Error("DATABASE_URL is required for database integration tests");
  }
  return databaseUrl;
}

const query = neon(requireDatabaseUrl());

async function seedRows(): Promise<void> {
  await query`
    INSERT INTO channels (slug, display_name)
    VALUES ('meta', 'Meta')
    ON CONFLICT (slug) DO NOTHING
  `;
  await query`
    INSERT INTO countries (code, display_name)
    VALUES ('USA', 'United States')
    ON CONFLICT (code) DO NOTHING
  `;
  await query`
    INSERT INTO products (slug, display_name)
    VALUES (${TEST_PRODUCT_SLUG}, 'Agent Tools Grid Test Product')
    ON CONFLICT (slug) DO NOTHING
  `;

  await query`
    INSERT INTO daily_attribution_performance (
      date, campaign_id, ad_group_id, canonical_ad_group_key, publisher,
      channel_slug, country_code, product_slug,
      click_throughs, purchases, attributed_sales, brb_bonus_amount
    )
    VALUES
      (${SINCE}, 'agent-grid-campaign', 'agent-grid-ad-group',
       ${`${TEST_KEY_PREFIX}_A`}, 'Meta', 'meta', 'USA', ${TEST_PRODUCT_SLUG},
       10, 2, '100.00', '4.00'),
      (${UNTIL}, 'agent-grid-campaign', 'agent-grid-ad-group',
       ${`${TEST_KEY_PREFIX}_A`}, 'Meta', 'meta', 'USA', ${TEST_PRODUCT_SLUG},
       5, 1, '50.00', NULL)
  `;

  await query`
    INSERT INTO daily_ad_performance (
      date, channel_slug, country_code, product_slug, ad_spend
    )
    VALUES
      (${SINCE}, 'meta', 'USA', ${TEST_PRODUCT_SLUG}, '40.00'),
      (${UNTIL}, 'meta', 'USA', ${TEST_PRODUCT_SLUG}, '37.00')
    ON CONFLICT (date, channel_slug, country_code, product_slug)
    DO UPDATE SET ad_spend = EXCLUDED.ad_spend
  `;
}

async function deleteTestRows(): Promise<void> {
  await query`
    DELETE FROM daily_attribution_performance
    WHERE canonical_ad_group_key LIKE ${`${TEST_KEY_PREFIX}%`}
  `;
  await query`
    DELETE FROM daily_ad_performance
    WHERE product_slug = ${TEST_PRODUCT_SLUG}
  `;
  await query`
    DELETE FROM products WHERE slug = ${TEST_PRODUCT_SLUG}
  `;
}

beforeEach(async () => {
  await deleteTestRows();
  await seedRows();
});

afterEach(async () => {
  await deleteTestRows();
});

describe("attribution grid agent tool parity with the dashboard funnel", () => {
  it("matches the dashboard helper's BRB-inclusive revenue and computes ROAS", async () => {
    const range = { since: SINCE, until: UNTIL, days: 2 };

    const [slice, funnel] = await Promise.all([
      fetchAttributionGridSlice(range, {
        channelSlug: "meta",
        countryCode: "USA",
        productSlug: TEST_PRODUCT_SLUG,
      }),
      fetchFunnelByProduct(SINCE, UNTIL, "META", [TEST_PRODUCT_SLUG]),
    ]);

    let dashboardRevenue = 0;
    let dashboardClickThroughs = 0;
    for (const productMap of funnel.values()) {
      const cell = productMap.get(TEST_PRODUCT_SLUG);
      if (cell === undefined) continue;
      dashboardRevenue += cell.revenueWithBrb;
      dashboardClickThroughs += cell.clickThroughs;
    }

    expect(slice.cells).toHaveLength(1);
    const gridCell = slice.cells[0];
    if (gridCell === undefined) throw new Error("expected one grid cell");

    // 100 + 4 + 50 + COALESCE(NULL, 0) — BRB stays in the numerator and a
    // missing BRB row never zeros out a real sale.
    expect(gridCell.revenueWithBrb).toBeCloseTo(154, 6);
    expect(gridCell.revenueWithBrb).toBeCloseTo(dashboardRevenue, 6);
    expect(gridCell.clickThroughs).toBe(dashboardClickThroughs);
    expect(gridCell.purchases).toBe(3);
    expect(gridCell.adSpend).toBeCloseTo(77, 6);
    expect(gridCell.roas).toBeCloseTo(154 / 77, 6);
  });
});
