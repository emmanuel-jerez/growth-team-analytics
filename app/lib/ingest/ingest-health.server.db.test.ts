import { neon } from "@neondatabase/serverless";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { fetchAttributionProductsIngestHealth } from "./ingest-health.server";

const RUN_ID = "00000000-0000-0000-0000-00000000a703";
const HISTORICAL_RUN_ID = "00000000-0000-0000-0000-00000000a704";

function requireDatabaseUrl(): string {
  const databaseUrl = process.env["DATABASE_URL"];
  if (databaseUrl === undefined || databaseUrl.trim() === "") {
    throw new Error("DATABASE_URL is required for database integration tests");
  }
  return databaseUrl;
}

const query = neon(requireDatabaseUrl());

async function deleteTestRows(): Promise<void> {
  await query`
    DELETE FROM daily_attribution_product_performance
    WHERE last_ingest_run_id IN (${RUN_ID}, ${HISTORICAL_RUN_ID})
  `;
  await query`
    DELETE FROM ingest_runs
    WHERE id IN (${RUN_ID}, ${HISTORICAL_RUN_ID})
  `;
}

beforeEach(async () => {
  await deleteTestRows();
});

afterEach(async () => {
  await deleteTestRows();
});

describe("fetchAttributionProductsIngestHealth", () => {
  it("summarizes the latest successful audit row and exact fact inventory", async () => {
    await query`
      INSERT INTO ingest_runs (
        id, source, window_start, window_end, started_at, finished_at, status,
        rows_written, source_as_of
      )
      VALUES (
        ${RUN_ID}, 'amazon_attribution_products', '2100-07-01', '2100-07-30',
        NOW() - INTERVAL '1 minute', NOW(), 'succeeded', 3, NOW()
      )
    `;
    await query`
      INSERT INTO daily_attribution_product_performance (
        date, advertiser_name, campaign_id, ad_group_id, publisher,
        marketplace, product_asin, product_conversion_type, product_name,
        brand_name, product_category, product_subcategory, product_group,
        detail_page_views, add_to_carts, purchases, units_sold,
        total_product_sales, currency_code, source_timezone, last_ingest_run_id
      )
      VALUES
        (
          '2100-07-02', 'Advertiser A', 'Campaign 1', 'Ad Group 1', 'Meta',
          'AMAZON.COM', 'B0HEALTH001', 'promoted', 'Product 1', 'Brand',
          'Skin Care', 'Cream', 'Beauty', 1, 1, 1, 1, '10.00', 'USD',
          'America/Los_Angeles', ${RUN_ID}
        ),
        (
          '2100-07-15', 'Advertiser A', 'Campaign 2', 'Ad Group 2', 'Meta',
          'AMAZON.COM', 'B0HEALTH002', 'promoted', 'Product 2', 'Brand',
          'Skin Care', 'Cream', 'Beauty', 2, 2, 2, 2, '20.00', 'USD',
          'America/Los_Angeles', ${RUN_ID}
        ),
        (
          '2100-07-29', 'Advertiser B', 'Campaign 1', 'Ad Group 3', 'Meta',
          'AMAZON.COM', 'B0HEALTH003', 'brand_halo', 'Product 3', 'Brand',
          'Skin Care', 'Cream', 'Beauty', 3, 3, 3, 3, '30.00', 'USD',
          'America/Los_Angeles', ${RUN_ID}
        )
    `;

    const health = await fetchAttributionProductsIngestHealth();

    expect(health).toMatchObject({
      status: "current",
      latestRunStatus: "succeeded",
      requestedRange: { since: "2100-07-01", until: "2100-07-30" },
      observedRange: { since: "2100-07-02", until: "2100-07-29" },
      recordedRowsWritten: 3,
      rowCount: 3,
      advertiserCount: 2,
      campaignCount: 3,
    });
    expect(health.lastSuccessAt).not.toBeNull();
    expect(health.sourceAsOf).not.toBeNull();
  });

  it("keeps the newest coverage window when a historical backfill starts later", async () => {
    await query`
      INSERT INTO ingest_runs (
        id, source, window_start, window_end, started_at, finished_at, status,
        rows_written, source_as_of
      )
      VALUES
        (
          ${RUN_ID}, 'amazon_attribution_products', '2100-07-01', '2100-07-30',
          NOW() - INTERVAL '2 minutes', NOW() - INTERVAL '1 minute',
          'succeeded', 0, NOW()
        ),
        (
          ${HISTORICAL_RUN_ID}, 'amazon_attribution_products',
          '2100-03-01', '2100-03-30', NOW() - INTERVAL '1 minute', NOW(),
          'succeeded', 0, NULL
        )
    `;

    const health = await fetchAttributionProductsIngestHealth();

    expect(health).toMatchObject({
      status: "current",
      latestRunStatus: "succeeded",
      requestedRange: { since: "2100-07-01", until: "2100-07-30" },
      recordedRowsWritten: 0,
      rowCount: 0,
    });
  });
});
