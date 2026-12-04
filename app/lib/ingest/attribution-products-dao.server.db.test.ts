import { eq, inArray, sql } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { db } from "../db";
import {
  dailyAttributionProductPerformance,
  ingestRuns,
  productExternalIds,
  products,
} from "../db/schema";
import { createAttributionProductsIngestDao } from "./attribution-products-dao.server";
import {
  ATTRIBUTION_PRODUCTS_SOURCE,
  type AttributionProductPerformanceRow,
} from "./attribution-products.types";

const PRODUCT_SLUG = "db_test_attribution_products";
const CAMPAIGN_ID = "DB_TEST_ATTRIBUTION_PRODUCTS";
const MAPPED_ASIN = "B0DBTEST01";
const UNMAPPED_ASIN = "B0DBTEST02";
let runIds: string[] = [];

afterEach(async () => {
  await db
    .delete(dailyAttributionProductPerformance)
    .where(eq(dailyAttributionProductPerformance.campaignId, CAMPAIGN_ID));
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
): AttributionProductPerformanceRow {
  return {
    date,
    advertiserName: "Synthetic",
    campaignId: CAMPAIGN_ID,
    adGroupId: "DB_TEST_AD_GROUP",
    publisher: "Meta",
    marketplace: "AMAZON.COM",
    productAsin,
    productConversionType: "promoted",
    productName: `Synthetic ${productAsin}`,
    brandName: "Synthetic",
    productCategory: "Synthetic category",
    productSubcategory: "Synthetic subcategory",
    productGroup: "Synthetic group",
    productSlug: null,
    detailPageViews: 10,
    addToCarts: 4,
    purchases: 2,
    unitsSold: 3,
    totalProductSales,
    currencyCode: "USD",
    sourceTimezone: "America/Los_Angeles",
  };
}

async function startRun(
  windowStart: string,
  windowEnd: string,
): Promise<string> {
  const dao = createAttributionProductsIngestDao(db);
  const run = await dao.startRun({
    source: ATTRIBUTION_PRODUCTS_SOURCE,
    windowStart,
    windowEnd,
  });
  runIds.push(run.id);
  return run.id;
}

describe("Attribution PRODUCTS ingest DAO", () => {
  it("maps known ASINs, preserves unmapped products, restates only the bounded window, and rolls back failed replacements", async () => {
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

    const dao = createAttributionProductsIngestDao(db);
    const initialRunId = await startRun("2100-01-01", "2100-01-04");
    await dao.commitSuccess({
      runId: initialRunId,
      window: { since: "2100-01-01", until: "2100-01-04" },
      rows: [
        makeRow("2100-01-01", MAPPED_ASIN, "10.00"),
        makeRow("2100-01-02", UNMAPPED_ASIN, "20.00"),
        makeRow("2100-01-04", MAPPED_ASIN, "40.00"),
      ],
      sourceAsOf: undefined,
    });

    const initialProducts = await db
      .select({
        productAsin: dailyAttributionProductPerformance.productAsin,
        productSlug: dailyAttributionProductPerformance.productSlug,
      })
      .from(dailyAttributionProductPerformance)
      .where(eq(dailyAttributionProductPerformance.campaignId, CAMPAIGN_ID));
    expect(initialProducts).toEqual(
      expect.arrayContaining([
        { productAsin: MAPPED_ASIN, productSlug: PRODUCT_SLUG },
        { productAsin: UNMAPPED_ASIN, productSlug: null },
      ]),
    );

    const replacementRunId = await startRun("2100-01-01", "2100-01-02");
    await dao.commitSuccess({
      runId: replacementRunId,
      window: { since: "2100-01-01", until: "2100-01-02" },
      rows: [makeRow("2100-01-01", MAPPED_ASIN, "11.00")],
      sourceAsOf: undefined,
    });

    const afterReplacement = await db
      .select({
        date: dailyAttributionProductPerformance.date,
        productAsin: dailyAttributionProductPerformance.productAsin,
        productSlug: dailyAttributionProductPerformance.productSlug,
        totalProductSales: dailyAttributionProductPerformance.totalProductSales,
        lastIngestRunId: dailyAttributionProductPerformance.lastIngestRunId,
      })
      .from(dailyAttributionProductPerformance)
      .where(eq(dailyAttributionProductPerformance.campaignId, CAMPAIGN_ID))
      .orderBy(dailyAttributionProductPerformance.date);
    expect(afterReplacement).toEqual([
      {
        date: "2100-01-01",
        productAsin: MAPPED_ASIN,
        productSlug: PRODUCT_SLUG,
        totalProductSales: "11.00",
        lastIngestRunId: replacementRunId,
      },
      {
        date: "2100-01-04",
        productAsin: MAPPED_ASIN,
        productSlug: PRODUCT_SLUG,
        totalProductSales: "40.00",
        lastIngestRunId: initialRunId,
      },
    ]);

    const rerunId = await startRun("2100-01-01", "2100-01-02");
    await dao.commitSuccess({
      runId: rerunId,
      window: { since: "2100-01-01", until: "2100-01-02" },
      rows: [makeRow("2100-01-01", MAPPED_ASIN, "11.00")],
      sourceAsOf: undefined,
    });
    const stableCount = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(dailyAttributionProductPerformance)
      .where(eq(dailyAttributionProductPerformance.campaignId, CAMPAIGN_ID));
    expect(stableCount[0]?.count).toBe(2);

    const failedRunId = await startRun("2100-01-01", "2100-01-01");
    await expect(
      dao.commitSuccess({
        runId: failedRunId,
        window: { since: "2100-01-01", until: "2100-01-01" },
        rows: [makeRow("2100-01-01", UNMAPPED_ASIN, "1000000000000.00")],
        sourceAsOf: undefined,
      }),
    ).rejects.toThrow();
    await dao.commitFailure({
      runId: failedRunId,
      errorMessage: "synthetic replacement failure",
    });

    const afterFailure = await db
      .select({
        productAsin: dailyAttributionProductPerformance.productAsin,
        totalProductSales: dailyAttributionProductPerformance.totalProductSales,
        lastIngestRunId: dailyAttributionProductPerformance.lastIngestRunId,
      })
      .from(dailyAttributionProductPerformance)
      .where(eq(dailyAttributionProductPerformance.date, "2100-01-01"));
    expect(afterFailure).toEqual([
      {
        productAsin: MAPPED_ASIN,
        totalProductSales: "11.00",
        lastIngestRunId: rerunId,
      },
    ]);

    const runStatuses = await db
      .select({
        id: ingestRuns.id,
        status: ingestRuns.status,
        rowsWritten: ingestRuns.rowsWritten,
      })
      .from(ingestRuns)
      .where(inArray(ingestRuns.id, runIds));
    expect(runStatuses).toEqual(
      expect.arrayContaining([
        { id: initialRunId, status: "succeeded", rowsWritten: 3 },
        { id: replacementRunId, status: "succeeded", rowsWritten: 1 },
        { id: rerunId, status: "succeeded", rowsWritten: 1 },
        { id: failedRunId, status: "failed", rowsWritten: 0 },
      ]),
    );
  });
});
