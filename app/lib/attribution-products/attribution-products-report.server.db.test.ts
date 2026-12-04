import { eq, inArray, sql } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";

import { db } from "../db";
import {
  attributionProductCsvCampaignIngestRuns,
  dailyAttributionProductCsvPerformance,
  dailyAttributionProductPerformance,
  ingestRuns,
} from "../db/schema";
import {
  fetchAttributionProductsCampaignOptions,
  fetchAttributionProductsReport,
} from "./attribution-products-report.server";

const ADVERTISER_NAME = "Synthetic CSV (CSV import)";
const CAMPAIGN_ID = "DB_TEST_ATTRIBUTION_PRODUCTS_CSV_SPARSE";
const API_ADVERTISER_NAME = "Synthetic API";
const API_CAMPAIGN_ID = "DB_TEST_ATTRIBUTION_PRODUCTS_API_SPARSE";
const INITIAL_FINISHED_AT = new Date("2100-01-03T12:00:00.000Z");
const REPLACEMENT_FINISHED_AT = new Date("2100-01-04T12:00:00.000Z");
const API_FINISHED_AT = new Date("2100-01-04T12:00:00.000Z");
let runIds: string[] = [];

afterEach(async () => {
  await db
    .delete(dailyAttributionProductCsvPerformance)
    .where(eq(dailyAttributionProductCsvPerformance.campaignId, CAMPAIGN_ID));
  await db
    .delete(dailyAttributionProductPerformance)
    .where(eq(dailyAttributionProductPerformance.campaignId, API_CAMPAIGN_ID));
  if (runIds.length > 0) {
    await db
      .delete(attributionProductCsvCampaignIngestRuns)
      .where(
        inArray(attributionProductCsvCampaignIngestRuns.ingestRunId, runIds),
      );
    await db.delete(ingestRuns).where(inArray(ingestRuns.id, runIds));
    runIds = [];
  }
});

async function insertSucceededCsvCampaignRun(input: {
  windowStart: string;
  windowEnd: string;
  finishedAt: Date;
}): Promise<string> {
  const insertedRun = await db
    .insert(ingestRuns)
    .values({
      source: "amazon_attribution_products_csv",
      windowStart: input.windowStart,
      windowEnd: input.windowEnd,
      startedAt: new Date(input.finishedAt.getTime() - 60_000),
      finishedAt: input.finishedAt,
      status: "succeeded",
      rowsWritten: 1,
    })
    .returning({ id: ingestRuns.id });
  const runId = insertedRun[0]?.id;
  if (runId === undefined) {
    throw new Error("Expected a CSV ingest run id.");
  }
  runIds.push(runId);
  await db.insert(attributionProductCsvCampaignIngestRuns).values({
    ingestRunId: runId,
    advertiserName: ADVERTISER_NAME,
    campaignId: CAMPAIGN_ID,
  });
  return runId;
}

async function insertSucceededApiRun(input: {
  windowStart: string;
  windowEnd: string;
  finishedAt: Date;
}): Promise<string> {
  const insertedRun = await db
    .insert(ingestRuns)
    .values({
      source: "amazon_attribution_products",
      windowStart: input.windowStart,
      windowEnd: input.windowEnd,
      startedAt: new Date(input.finishedAt.getTime() - 60_000),
      finishedAt: input.finishedAt,
      status: "succeeded",
      rowsWritten: 1,
    })
    .returning({ id: ingestRuns.id });
  const runId = insertedRun[0]?.id;
  if (runId === undefined) {
    throw new Error("Expected an API ingest run id.");
  }
  runIds.push(runId);
  return runId;
}

async function insertApiFact(input: {
  date: string;
  lastIngestRunId: string;
  adGroupId?: string;
  publisher?: string;
  productAsin?: string;
  productConversionType?: "promoted" | "brand_halo";
  productName?: string;
  productSlug?: string | null;
  detailPageViews?: number;
  addToCarts?: number;
  purchases?: number;
  unitsSold?: number;
  totalProductSales?: string;
}): Promise<void> {
  await db.insert(dailyAttributionProductPerformance).values({
    date: input.date,
    advertiserName: API_ADVERTISER_NAME,
    campaignId: API_CAMPAIGN_ID,
    adGroupId: input.adGroupId ?? "DB_TEST_AD_GROUP",
    publisher: input.publisher ?? "META",
    marketplace: "AMAZON.COM",
    productAsin: input.productAsin ?? "B0APIRPT01",
    productConversionType: input.productConversionType ?? "promoted",
    productName: input.productName ?? "Sparse API Product",
    brandName: "Synthetic",
    productCategory: "Beauty",
    productSubcategory: "Skin Care",
    productGroup: "Beauty",
    productSlug: input.productSlug ?? null,
    detailPageViews: input.detailPageViews ?? 1,
    addToCarts: input.addToCarts ?? 1,
    purchases: input.purchases ?? 1,
    unitsSold: input.unitsSold ?? 1,
    totalProductSales: input.totalProductSales ?? "1.00",
    currencyCode: "USD",
    sourceTimezone: "America/Los_Angeles",
    lastIngestRunId: input.lastIngestRunId,
  });
}

async function insertCsvFact(lastIngestRunId: string): Promise<void> {
  await db.insert(dailyAttributionProductCsvPerformance).values({
    date: "2100-01-01",
    advertiserName: ADVERTISER_NAME,
    campaignId: CAMPAIGN_ID,
    productAsin: "B0CSVRPT01",
    productName: "Sparse CSV Product",
    productSlug: null,
    detailPageViews: 1,
    addToCarts: 1,
    purchases: 1,
    unitsSold: null,
    totalProductSales: "1.00",
    marketplace: "AMAZON.COM",
    currencyCode: "USD",
    sourceTimezone: "America/Los_Angeles",
    sourceFileName: "sparse.csv",
    lastIngestRunId,
  });
}

async function expectSparseWindowReport(input: {
  lastSuccessfulAt: Date;
}): Promise<void> {
  const [campaignOptions, report] = await Promise.all([
    fetchAttributionProductsCampaignOptions({
      since: "2100-01-02",
      until: "2100-01-03",
    }),
    fetchAttributionProductsReport({
      query: {
        campaign: {
          advertiserName: ADVERTISER_NAME,
          campaignId: CAMPAIGN_ID,
        },
        since: "2100-01-02",
        until: "2100-01-03",
      },
      now: new Date("2100-01-05T12:00:00.000Z"),
    }),
  ]);

  expect(campaignOptions.options).toContainEqual({
    advertiserName: ADVERTISER_NAME,
    campaignId: CAMPAIGN_ID,
    key: JSON.stringify([ADVERTISER_NAME, CAMPAIGN_ID]),
  });
  expect(report.daily).toEqual([]);
  expect(report.products).toEqual([]);
  expect(report.coverage).toEqual({
    isComplete: true,
    missingRanges: [],
  });
  expect(report.sourceKind).toBe("manual-csv");
  expect(report.freshness).toEqual({
    status: "manual",
    lastSuccessfulAt: input.lastSuccessfulAt.toISOString(),
  });
}

describe("report read snapshot", () => {
  it("puts a batch led by `set transaction` into a read-only repeatable-read snapshot", async () => {
    // `fetchAttributionProductsReport` reads its two aggregate grains in one
    // batch and refuses to render when they disagree, which is only safe if
    // every statement in the batch sees the same snapshot. Neon's default
    // inside a batch is read committed — a fresh snapshot per statement — so
    // the leading `set transaction` is load-bearing rather than decorative.
    // This pins the platform behavior that makes it work; the report using it
    // is pinned by the comment on the batch itself.
    const isolationQuery = sql`select current_setting('transaction_isolation') as level,
             current_setting('transaction_read_only') as read_only`;

    const [, guarded] = await db.batch([
      db.execute(
        sql`set transaction isolation level repeatable read, read only`,
      ),
      db.execute(isolationQuery),
    ]);
    expect(guarded.rows[0]).toEqual({
      level: "repeatable read",
      read_only: "on",
    });

    const [unguarded] = await db.batch([db.execute(isolationQuery)]);
    expect(unguarded.rows[0]).toMatchObject({ level: "read committed" });
  });
});

describe("fetchAttributionProductsReport CSV coverage", () => {
  it("keeps a declared sparse CSV window selectable, current, and covered when selected dates have no product facts", async () => {
    const runId = await insertSucceededCsvCampaignRun({
      windowStart: "2100-01-01",
      windowEnd: "2100-01-03",
      finishedAt: INITIAL_FINISHED_AT,
    });
    await insertCsvFact(runId);

    await expectSparseWindowReport({ lastSuccessfulAt: INITIAL_FINISHED_AT });
  });

  it("keeps an older CSV run's sparse coverage after a narrow replacement consumes its last linked fact", async () => {
    const initialRunId = await insertSucceededCsvCampaignRun({
      windowStart: "2100-01-01",
      windowEnd: "2100-01-03",
      finishedAt: INITIAL_FINISHED_AT,
    });
    await insertCsvFact(initialRunId);
    const replacementRunId = await insertSucceededCsvCampaignRun({
      windowStart: "2100-01-01",
      windowEnd: "2100-01-01",
      finishedAt: REPLACEMENT_FINISHED_AT,
    });
    await db
      .update(dailyAttributionProductCsvPerformance)
      .set({ lastIngestRunId: replacementRunId })
      .where(eq(dailyAttributionProductCsvPerformance.campaignId, CAMPAIGN_ID));

    // Coverage still comes from the older, wider run, but the campaign's most
    // recent successful import is the replacement.
    await expectSparseWindowReport({
      lastSuccessfulAt: REPLACEMENT_FINISHED_AT,
    });
  });

  it("does not let the API PRODUCTS ingest supply coverage or freshness for a CSV-only campaign", async () => {
    const csvRunId = await insertSucceededCsvCampaignRun({
      windowStart: "2100-01-01",
      windowEnd: "2100-01-03",
      finishedAt: INITIAL_FINISHED_AT,
    });
    await insertCsvFact(csvRunId);
    await insertSucceededApiRun({
      windowStart: "2100-01-02",
      windowEnd: "2100-01-03",
      finishedAt: API_FINISHED_AT,
    });

    await expectSparseWindowReport({ lastSuccessfulAt: INITIAL_FINISHED_AT });
  });

  it("never turns a manual CSV campaign stale however long ago it was imported", async () => {
    const runId = await insertSucceededCsvCampaignRun({
      windowStart: "2100-01-01",
      windowEnd: "2100-01-03",
      finishedAt: INITIAL_FINISHED_AT,
    });
    await insertCsvFact(runId);

    const report = await fetchAttributionProductsReport({
      query: {
        campaign: { advertiserName: ADVERTISER_NAME, campaignId: CAMPAIGN_ID },
        since: "2100-01-01",
        until: "2100-01-03",
      },
      // Two years after the import, well past the 48-hour staleness horizon.
      now: new Date("2101-01-05T12:00:00.000Z"),
    });

    expect(report.sourceKind).toBe("manual-csv");
    expect(report.freshness).toEqual({
      status: "manual",
      lastSuccessfulAt: INITIAL_FINISHED_AT.toISOString(),
    });
  });

  it("reports a coverage gap, not a missing ingest, outside a manual campaign's imported window", async () => {
    const runId = await insertSucceededCsvCampaignRun({
      windowStart: "2100-01-01",
      windowEnd: "2100-01-03",
      finishedAt: INITIAL_FINISHED_AT,
    });
    await insertCsvFact(runId);

    const report = await fetchAttributionProductsReport({
      query: {
        campaign: { advertiserName: ADVERTISER_NAME, campaignId: CAMPAIGN_ID },
        since: "2100-02-01",
        until: "2100-02-02",
      },
      now: new Date("2100-02-03T12:00:00.000Z"),
    });

    expect(report.sourceKind).toBe("manual-csv");
    expect(report.freshness).toEqual({
      status: "manual",
      lastSuccessfulAt: INITIAL_FINISHED_AT.toISOString(),
    });
    expect(report.coverage).toEqual({
      isComplete: false,
      missingRanges: [{ since: "2100-02-01", until: "2100-02-02" }],
    });
  });
});

describe("fetchAttributionProductsReport API coverage", () => {
  it("keeps source-level coverage and freshness for an API campaign with no facts in the selected range", async () => {
    const runId = await insertSucceededApiRun({
      windowStart: "2100-01-01",
      windowEnd: "2100-01-03",
      finishedAt: API_FINISHED_AT,
    });
    await insertApiFact({ date: "2100-01-01", lastIngestRunId: runId });

    const report = await fetchAttributionProductsReport({
      query: {
        campaign: {
          advertiserName: API_ADVERTISER_NAME,
          campaignId: API_CAMPAIGN_ID,
        },
        since: "2100-01-02",
        until: "2100-01-03",
      },
      now: new Date("2100-01-05T12:00:00.000Z"),
    });

    expect(report.daily).toEqual([]);
    expect(report.coverage).toEqual({ isComplete: true, missingRanges: [] });
    expect(report.sourceKind).toBe("api");
    expect(report.freshness).toEqual({
      status: "current",
      lastSuccessfulAt: API_FINISHED_AT.toISOString(),
    });
  });

  it("never advertises an unknown campaign identity as a manual import", async () => {
    const report = await fetchAttributionProductsReport({
      query: {
        campaign: {
          advertiserName: "Nonexistent Advertiser (CSV import)",
          campaignId: "DB_TEST_ATTRIBUTION_PRODUCTS_NO_SUCH_CAMPAIGN",
        },
        since: "2100-01-01",
        until: "2100-01-03",
      },
      now: new Date("2100-01-05T12:00:00.000Z"),
    });

    // The advertiser label alone looks manual; only a durable campaign record
    // may decide that, so this falls back to the source that cannot mislabel.
    expect(report.sourceKind).toBe("api");
    expect(report.freshness).toEqual({
      status: "missing",
      lastSuccessfulAt: null,
    });
  });

  it("collapses the full source grain into daily and per-ASIN totals in SQL", async () => {
    const runId = await insertSucceededApiRun({
      windowStart: "2100-03-01",
      windowEnd: "2100-03-02",
      finishedAt: new Date("2100-03-03T12:00:00.000Z"),
    });
    // Same date and same ASIN across three ad group / publisher / conversion
    // type combinations: the grain the fact table stores, and the grain the
    // report must not expose.
    await insertApiFact({
      date: "2100-03-01",
      lastIngestRunId: runId,
      adGroupId: "DB_TEST_AD_GROUP_A",
      detailPageViews: 5,
      addToCarts: 3,
      purchases: 2,
      unitsSold: 4,
      totalProductSales: "10.01",
      productSlug: null,
    });
    // Same ASIN and same date, but a different source title, so the per-ASIN
    // grouping produces two groups whose `latestDate` ties. The greater title
    // has to win, exactly as the pre-aggregation row fold decided it.
    await insertApiFact({
      date: "2100-03-01",
      lastIngestRunId: runId,
      adGroupId: "DB_TEST_AD_GROUP_B",
      publisher: "GOOGLE",
      productConversionType: "brand_halo",
      productName: "Sparse API Product Plus",
      detailPageViews: 7,
      addToCarts: 1,
      purchases: 1,
      unitsSold: 2,
      totalProductSales: "0.02",
    });
    // A second ASIN on the next day, renamed after its first appearance, so the
    // per-ASIN group has to pick the title from its newest date.
    await insertApiFact({
      date: "2100-03-01",
      lastIngestRunId: runId,
      productAsin: "B0APIRPT02",
      productName: "Original title",
      detailPageViews: 1,
      addToCarts: 0,
      purchases: 0,
      unitsSold: 0,
      totalProductSales: "0.00",
    });
    await insertApiFact({
      date: "2100-03-02",
      lastIngestRunId: runId,
      productAsin: "B0APIRPT02",
      productName: "Renamed title",
      detailPageViews: 2,
      addToCarts: 2,
      purchases: 1,
      unitsSold: 1,
      totalProductSales: "5.00",
    });

    const report = await fetchAttributionProductsReport({
      query: {
        campaign: {
          advertiserName: API_ADVERTISER_NAME,
          campaignId: API_CAMPAIGN_ID,
        },
        since: "2100-03-01",
        until: "2100-03-02",
      },
      now: new Date("2100-03-03T18:00:00.000Z"),
    });

    expect(report.daily).toEqual([
      {
        date: "2100-03-01",
        detailPageViews: 13,
        addToCarts: 4,
        purchases: 3,
        totalProductSales: 10.03,
        unitsSold: 6,
      },
      {
        date: "2100-03-02",
        detailPageViews: 2,
        addToCarts: 2,
        purchases: 1,
        totalProductSales: 5,
        unitsSold: 1,
      },
    ]);
    expect(report.totals).toEqual({
      detailPageViews: 15,
      addToCarts: 6,
      purchases: 4,
      totalProductSales: 15.03,
      unitsSold: 7,
    });
    expect(report.products).toEqual([
      {
        productAsin: "B0APIRPT02",
        productName: "Renamed title",
        productSlugs: [],
        detailPageViews: 3,
        addToCarts: 2,
        purchases: 1,
        totalProductSales: 5,
        unitsSold: 1,
      },
      {
        productAsin: "B0APIRPT01",
        productName: "Sparse API Product Plus",
        productSlugs: [],
        detailPageViews: 12,
        addToCarts: 4,
        purchases: 3,
        totalProductSales: 10.03,
        unitsSold: 6,
      },
    ]);
  });

  it("reports units sold as unavailable, not zero, for a manual CSV campaign", async () => {
    const csvRunId = await insertSucceededCsvCampaignRun({
      windowStart: "2100-01-01",
      windowEnd: "2100-01-01",
      finishedAt: INITIAL_FINISHED_AT,
    });
    await insertCsvFact(csvRunId);

    const report = await fetchAttributionProductsReport({
      query: {
        campaign: { advertiserName: ADVERTISER_NAME, campaignId: CAMPAIGN_ID },
        since: "2100-01-01",
        until: "2100-01-01",
      },
      now: new Date("2100-01-02T12:00:00.000Z"),
    });

    // The CSV export carries no units column, so the aggregate must surface a
    // null rather than a zero that reads as a real measurement.
    expect(report.daily[0]?.unitsSold).toBeNull();
    expect(report.products[0]?.unitsSold).toBeNull();
    expect(report.totals.unitsSold).toBeNull();
    expect(report.missingMetrics).toEqual(["unitsSold"]);
  });

  it("still ages an API campaign into a staleness warning", async () => {
    const runId = await insertSucceededApiRun({
      windowStart: "2100-01-01",
      windowEnd: "2100-01-03",
      finishedAt: API_FINISHED_AT,
    });
    await insertApiFact({ date: "2100-01-01", lastIngestRunId: runId });

    const report = await fetchAttributionProductsReport({
      query: {
        campaign: {
          advertiserName: API_ADVERTISER_NAME,
          campaignId: API_CAMPAIGN_ID,
        },
        since: "2100-01-01",
        until: "2100-01-03",
      },
      now: new Date("2100-01-08T12:00:00.000Z"),
    });

    expect(report.sourceKind).toBe("api");
    expect(report.freshness.status).toBe("stale");
  });
});
