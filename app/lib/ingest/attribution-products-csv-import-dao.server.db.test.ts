import { eq, inArray, sql } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";

import { db } from "../db";
import {
  attributionProductCsvCampaignIngestRuns,
  dailyAttributionProductCsvPerformance,
  ingestRuns,
  productExternalIds,
  products,
} from "../db/schema";
import { createAttributionProductsCsvImportDao } from "./attribution-products-csv-import-dao.server";
import {
  ATTRIBUTION_PRODUCTS_CSV_SOURCE,
  type AttributionProductsCsvPerformanceRow,
} from "./attribution-products-csv-import.types";

const PRODUCT_SLUG = "db_test_attribution_products_csv";
const ADVERTISER_NAME = "Synthetic CSV";
const CAMPAIGN_ID = "DB_TEST_ATTRIBUTION_PRODUCTS_CSV";
const MAPPED_ASIN = "B0CSVTEST1";
const UNMAPPED_ASIN = "B0CSVTEST2";
let runIds: string[] = [];

afterEach(async () => {
  await db
    .delete(dailyAttributionProductCsvPerformance)
    .where(eq(dailyAttributionProductCsvPerformance.campaignId, CAMPAIGN_ID));
  if (runIds.length > 0) {
    await db
      .delete(attributionProductCsvCampaignIngestRuns)
      .where(
        inArray(attributionProductCsvCampaignIngestRuns.ingestRunId, runIds),
      );
  }
  await db
    .delete(productExternalIds)
    .where(eq(productExternalIds.productSlug, PRODUCT_SLUG));
  await db.delete(products).where(eq(products.slug, PRODUCT_SLUG));
  if (runIds.length > 0) {
    await db.delete(ingestRuns).where(inArray(ingestRuns.id, runIds));
    runIds = [];
  }
});

function makeRow(
  date: string,
  productAsin: string,
  totalProductSales: string,
): AttributionProductsCsvPerformanceRow {
  return {
    date,
    advertiserName: ADVERTISER_NAME,
    campaignId: CAMPAIGN_ID,
    sourceFileName: "synthetic.csv",
    productAsin,
    productName: `Synthetic ${productAsin}`,
    productSlug: null,
    detailPageViews: 10,
    addToCarts: 4,
    purchases: 2,
    unitsSold: null,
    totalProductSales,
    marketplace: "AMAZON.COM",
    currencyCode: "USD",
    sourceTimezone: "America/Los_Angeles",
  };
}

async function startRun(
  windowStart: string,
  windowEnd: string,
): Promise<string> {
  const dao = createAttributionProductsCsvImportDao(db);
  const run = await dao.startRun({
    source: ATTRIBUTION_PRODUCTS_CSV_SOURCE,
    windowStart,
    windowEnd,
  });
  runIds.push(run.id);
  return run.id;
}

describe("Attribution PRODUCTS CSV import DAO", () => {
  it("maps known ASINs, preserves omitted units, and restates only the selected imported campaign window", async () => {
    await db
      .insert(products)
      .values({ slug: PRODUCT_SLUG, displayName: "DB Test Product" })
      .onConflictDoNothing();
    await db
      .insert(productExternalIds)
      .values({
        source: "amazon_child_asin",
        externalId: MAPPED_ASIN,
        productSlug: PRODUCT_SLUG,
      })
      .onConflictDoUpdate({
        target: [productExternalIds.source, productExternalIds.externalId],
        set: { productSlug: PRODUCT_SLUG },
      });

    const dao = createAttributionProductsCsvImportDao(db);
    const initialRunId = await startRun("2100-01-01", "2100-01-04");
    await dao.commitSuccess({
      runId: initialRunId,
      window: { since: "2100-01-01", until: "2100-01-04" },
      context: {
        advertiserName: ADVERTISER_NAME,
        campaignId: CAMPAIGN_ID,
        sourceFileName: "synthetic.csv",
      },
      rows: [
        makeRow("2100-01-01", MAPPED_ASIN, "10.00"),
        makeRow("2100-01-02", UNMAPPED_ASIN, "20.00"),
        makeRow("2100-01-04", MAPPED_ASIN, "40.00"),
      ],
      sourceAsOf: undefined,
    });

    const replacementRunId = await startRun("2100-01-01", "2100-01-02");
    await dao.commitSuccess({
      runId: replacementRunId,
      window: { since: "2100-01-01", until: "2100-01-02" },
      context: {
        advertiserName: ADVERTISER_NAME,
        campaignId: CAMPAIGN_ID,
        sourceFileName: "synthetic.csv",
      },
      rows: [makeRow("2100-01-01", MAPPED_ASIN, "11.00")],
      sourceAsOf: undefined,
    });

    const stored = await db
      .select({
        date: dailyAttributionProductCsvPerformance.date,
        productAsin: dailyAttributionProductCsvPerformance.productAsin,
        productSlug: dailyAttributionProductCsvPerformance.productSlug,
        unitsSold: dailyAttributionProductCsvPerformance.unitsSold,
        totalProductSales:
          dailyAttributionProductCsvPerformance.totalProductSales,
        lastIngestRunId: dailyAttributionProductCsvPerformance.lastIngestRunId,
      })
      .from(dailyAttributionProductCsvPerformance)
      .where(eq(dailyAttributionProductCsvPerformance.campaignId, CAMPAIGN_ID))
      .orderBy(dailyAttributionProductCsvPerformance.date);
    expect(stored).toEqual([
      {
        date: "2100-01-01",
        productAsin: MAPPED_ASIN,
        productSlug: PRODUCT_SLUG,
        unitsSold: null,
        totalProductSales: "11.00",
        lastIngestRunId: replacementRunId,
      },
      {
        date: "2100-01-04",
        productAsin: MAPPED_ASIN,
        productSlug: PRODUCT_SLUG,
        unitsSold: null,
        totalProductSales: "40.00",
        lastIngestRunId: initialRunId,
      },
    ]);

    const count = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(dailyAttributionProductCsvPerformance)
      .where(eq(dailyAttributionProductCsvPerformance.campaignId, CAMPAIGN_ID));
    expect(count[0]?.count).toBe(2);

    const campaignRuns = await db
      .select({
        ingestRunId: attributionProductCsvCampaignIngestRuns.ingestRunId,
        advertiserName: attributionProductCsvCampaignIngestRuns.advertiserName,
        campaignId: attributionProductCsvCampaignIngestRuns.campaignId,
      })
      .from(attributionProductCsvCampaignIngestRuns)
      .where(
        inArray(attributionProductCsvCampaignIngestRuns.ingestRunId, runIds),
      );
    expect(campaignRuns).toHaveLength(2);
    expect(campaignRuns).toEqual(
      expect.arrayContaining([
        {
          ingestRunId: initialRunId,
          advertiserName: ADVERTISER_NAME,
          campaignId: CAMPAIGN_ID,
        },
        {
          ingestRunId: replacementRunId,
          advertiserName: ADVERTISER_NAME,
          campaignId: CAMPAIGN_ID,
        },
      ]),
    );
  });
});
