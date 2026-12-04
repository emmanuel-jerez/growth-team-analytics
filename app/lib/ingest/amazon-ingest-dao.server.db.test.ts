import { and, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../db";
import {
  dailyProductRevenue,
  dailySummary,
  dailyUnitSales,
  ingestRuns,
  productExternalIds,
  products,
} from "../db/schema";
import {
  readAmazonRevenueMonthDescriptorCache,
  writeAmazonRevenueMonthDescriptorCache,
} from "../months/month-descriptor-cache.server";
import { createAmazonIngestDao } from "./amazon-ingest-dao.server";
import { SOURCE } from "./amazon-ingest.types";
import type { DailyAmazonAsinRevenueRow } from "./amazon-transform.types";

/**
 * This file owns September 2100 inside the reserved db-test range so its
 * `daily_summary` writes (a globally date-keyed table) cannot collide with
 * another db suite's sentinels. Every fence below is either that month or a
 * `db_test`-prefixed product slug.
 */
const DATE_ONE = "2100-09-01";
const DATE_TWO = "2100-09-02";
const MONTH_START = "2100-09-01";
const MONTH_END = "2100-10-01";
const TEST_DATES = [DATE_ONE, DATE_TWO];

/** Independent oracle for the `day_of_week` convention (`0=Sunday`). */
const DATE_ONE_DOW = new Date(`${DATE_ONE}T00:00:00Z`).getUTCDay();
const DATE_TWO_DOW = new Date(`${DATE_TWO}T00:00:00Z`).getUTCDay();

const PRIMARY_PRODUCT = "db_test_amazon_ingest_primary";
const ALT_PRODUCT = "db_test_amazon_ingest_alt";
const TEST_PRODUCTS = [PRIMARY_PRODUCT, ALT_PRODUCT];

// Two ASINs map to PRIMARY_PRODUCT so the per-product aggregation is visible.
const PRIMARY_ASIN_A = "B0DBTESTI1";
const PRIMARY_ASIN_B = "B0DBTESTI2";
const ALT_ASIN = "B0DBTESTI3";
const UNMAPPED_ASIN = "B0DBTESTI9";
const TEST_ASINS = [PRIMARY_ASIN_A, PRIMARY_ASIN_B, ALT_ASIN, UNMAPPED_ASIN];

const silentLogger = { log: vi.fn(), warn: vi.fn() };

/**
 * Runs before each test as well as after: an aborted run's leftovers are
 * unreachable by run id, so cleanup is keyed by the reserved month and the
 * `db_test` product slugs instead. Fact rows go before the products they
 * reference, or the product delete trips the foreign key.
 */
async function cleanupSeededRows(): Promise<void> {
  await db
    .delete(dailyUnitSales)
    .where(inArray(dailyUnitSales.productSlug, TEST_PRODUCTS));
  await db
    .delete(dailyProductRevenue)
    .where(inArray(dailyProductRevenue.productSlug, TEST_PRODUCTS));
  await db.delete(dailySummary).where(inArray(dailySummary.date, TEST_DATES));
  await db
    .delete(productExternalIds)
    .where(inArray(productExternalIds.productSlug, TEST_PRODUCTS));
  await db.delete(products).where(inArray(products.slug, TEST_PRODUCTS));
  await db
    .delete(ingestRuns)
    .where(
      and(
        eq(ingestRuns.source, SOURCE),
        gte(ingestRuns.windowStart, MONTH_START),
        lt(ingestRuns.windowStart, MONTH_END),
      ),
    );
}

async function seedProductMappings(): Promise<void> {
  await db
    .insert(products)
    .values([
      { slug: PRIMARY_PRODUCT, displayName: "DB Test Amazon Primary" },
      { slug: ALT_PRODUCT, displayName: "DB Test Amazon Alt" },
    ])
    .onConflictDoNothing();
  await db
    .insert(productExternalIds)
    .values([
      {
        source: "amazon_child_asin",
        externalId: PRIMARY_ASIN_A,
        productSlug: PRIMARY_PRODUCT,
      },
      {
        source: "amazon_child_asin",
        externalId: PRIMARY_ASIN_B,
        productSlug: PRIMARY_PRODUCT,
      },
      {
        source: "amazon_child_asin",
        externalId: ALT_ASIN,
        productSlug: ALT_PRODUCT,
      },
    ])
    .onConflictDoNothing();
}

function makeAsinRow(
  date: string,
  childAsin: string,
  revenue: string,
  unitsSold: number,
): DailyAmazonAsinRevenueRow {
  return { date, childAsin, revenue, unitsSold, currencyCode: "USD" };
}

async function startRun(
  windowStart: string,
  windowEnd: string,
): Promise<{ id: string }> {
  const dao = createAmazonIngestDao(db, silentLogger);
  return dao.startRun({ source: SOURCE, windowStart, windowEnd });
}

beforeEach(async () => {
  silentLogger.log.mockClear();
  silentLogger.warn.mockClear();
  await cleanupSeededRows();
});

afterEach(async () => {
  await cleanupSeededRows();
});

describe("Amazon ingest DAO", () => {
  it("opens a running run and lists mapped child ASINs in sorted order", async () => {
    await seedProductMappings();

    const run = await startRun(DATE_ONE, DATE_TWO);
    const openRuns = await db
      .select({
        source: ingestRuns.source,
        windowStart: ingestRuns.windowStart,
        windowEnd: ingestRuns.windowEnd,
        status: ingestRuns.status,
        rowsWritten: ingestRuns.rowsWritten,
        finishedAt: ingestRuns.finishedAt,
        errorMessage: ingestRuns.errorMessage,
      })
      .from(ingestRuns)
      .where(eq(ingestRuns.id, run.id));
    expect(openRuns).toEqual([
      {
        source: SOURCE,
        windowStart: DATE_ONE,
        windowEnd: DATE_TWO,
        status: "running",
        rowsWritten: 0,
        finishedAt: null,
        errorMessage: null,
      },
    ]);

    const dao = createAmazonIngestDao(db, silentLogger);
    const mapped = await dao.listMappedChildAsins();
    expect(mapped).toEqual([...mapped].sort());
    expect(mapped.filter((asin) => TEST_ASINS.includes(asin))).toEqual([
      PRIMARY_ASIN_A,
      PRIMARY_ASIN_B,
      ALT_ASIN,
    ]);
    expect(mapped).not.toContain(UNMAPPED_ASIN);
  });

  it("writes summary, product revenue and unit rows, drops unmapped ASINs, and finalizes the run", async () => {
    await seedProductMappings();
    writeAmazonRevenueMonthDescriptorCache([], Date.now());
    expect(readAmazonRevenueMonthDescriptorCache(Date.now())).not.toBeNull();

    const dao = createAmazonIngestDao(db, silentLogger);
    const run = await startRun(DATE_ONE, DATE_TWO);
    const result = await dao.commitSuccess({
      runId: run.id,
      rows: [
        { date: DATE_ONE, totalAmazonRevenue: "60.00", currencyCode: "USD" },
        { date: DATE_TWO, totalAmazonRevenue: "25.00", currencyCode: "USD" },
      ],
      asinRows: [
        makeAsinRow(DATE_ONE, PRIMARY_ASIN_A, "10.00", 1),
        makeAsinRow(DATE_ONE, PRIMARY_ASIN_B, "20.50", 2),
        makeAsinRow(DATE_ONE, ALT_ASIN, "5.50", 3),
        makeAsinRow(DATE_ONE, UNMAPPED_ASIN, "24.00", 9),
        makeAsinRow(DATE_TWO, PRIMARY_ASIN_A, "25.00", 4),
      ],
      sourceAsOf: "2100-09-03T04:05:06.000Z",
    });

    // 2 summary rows + 3 product rows + 3 unit rows.
    expect(result).toEqual({ rowsWritten: 8 });

    const summaries = await db
      .select({
        date: dailySummary.date,
        dayOfWeek: dailySummary.dayOfWeek,
        totalAmazonRevenue: dailySummary.totalAmazonRevenue,
      })
      .from(dailySummary)
      .where(inArray(dailySummary.date, TEST_DATES))
      .orderBy(dailySummary.date);
    expect(summaries).toEqual([
      {
        date: DATE_ONE,
        dayOfWeek: DATE_ONE_DOW,
        totalAmazonRevenue: "60.00",
      },
      {
        date: DATE_TWO,
        dayOfWeek: DATE_TWO_DOW,
        totalAmazonRevenue: "25.00",
      },
    ]);

    const productRevenue = await db
      .select({
        date: dailyProductRevenue.date,
        productSlug: dailyProductRevenue.productSlug,
        revenue: dailyProductRevenue.revenue,
      })
      .from(dailyProductRevenue)
      .where(inArray(dailyProductRevenue.productSlug, TEST_PRODUCTS))
      .orderBy(dailyProductRevenue.date, dailyProductRevenue.productSlug);
    expect(productRevenue).toEqual([
      { date: DATE_ONE, productSlug: ALT_PRODUCT, revenue: "5.50" },
      // 10.00 + 20.50, aggregated across both mapped ASINs.
      { date: DATE_ONE, productSlug: PRIMARY_PRODUCT, revenue: "30.50" },
      { date: DATE_TWO, productSlug: PRIMARY_PRODUCT, revenue: "25.00" },
    ]);

    const unitSales = await db
      .select({
        date: dailyUnitSales.date,
        productSlug: dailyUnitSales.productSlug,
        salesChannelSlug: dailyUnitSales.salesChannelSlug,
        unitsSold: dailyUnitSales.unitsSold,
        source: dailyUnitSales.source,
      })
      .from(dailyUnitSales)
      .where(inArray(dailyUnitSales.productSlug, TEST_PRODUCTS))
      .orderBy(dailyUnitSales.date, dailyUnitSales.productSlug);
    expect(unitSales).toEqual([
      {
        date: DATE_ONE,
        productSlug: ALT_PRODUCT,
        salesChannelSlug: "amazon",
        unitsSold: 3,
        source: SOURCE,
      },
      {
        date: DATE_ONE,
        productSlug: PRIMARY_PRODUCT,
        salesChannelSlug: "amazon",
        unitsSold: 3,
        source: SOURCE,
      },
      {
        date: DATE_TWO,
        productSlug: PRIMARY_PRODUCT,
        salesChannelSlug: "amazon",
        unitsSold: 4,
        source: SOURCE,
      },
    ]);

    // Not asserted here: that `buildAmazonSalesChannelSeedUpsert` is what put
    // the `amazon` sales channel in place. `app/lib/db/seed.ts` already seeds
    // it into the shared dev database and the row is referenced by real
    // `daily_unit_sales` data, so it can be neither deleted nor distinguished
    // from the DAO's own upsert. That path is a fresh-database concern; the
    // write plan that includes it is unit-tested in `amazon-ingest.server.test.ts`.

    const runs = await db
      .select({
        status: ingestRuns.status,
        rowsWritten: ingestRuns.rowsWritten,
        sourceAsOf: ingestRuns.sourceAsOf,
        errorMessage: ingestRuns.errorMessage,
      })
      .from(ingestRuns)
      .where(eq(ingestRuns.id, run.id));
    expect(runs).toEqual([
      {
        status: "succeeded",
        rowsWritten: 8,
        sourceAsOf: new Date("2100-09-03T04:05:06.000Z"),
        errorMessage: null,
      },
    ]);

    expect(readAmazonRevenueMonthDescriptorCache(Date.now())).toBeNull();
  });

  it("restates its own rows on re-ingest without touching operator-managed columns", async () => {
    await seedProductMappings();
    // Columns owned elsewhere (spend, margin, MER, notes) plus a day_of_week
    // that is deliberately not the real one, so COALESCE preservation is
    // distinguishable from a recomputation.
    const preservedDayOfWeek = (DATE_ONE_DOW + 1) % 7;
    await db.insert(dailySummary).values({
      date: DATE_ONE,
      dayOfWeek: preservedDayOfWeek,
      totalAdSpend: "100.00",
      totalAmazonRevenue: "1.00",
      asinDiffVsOverall: "7.00",
      mer: "0.2500",
      contributionMargin: "50.00",
      notes: "db_test operator note",
    });

    const dao = createAmazonIngestDao(db, silentLogger);
    const firstRun = await startRun(DATE_ONE, DATE_ONE);
    await dao.commitSuccess({
      runId: firstRun.id,
      rows: [
        { date: DATE_ONE, totalAmazonRevenue: "60.00", currencyCode: "USD" },
      ],
      asinRows: [makeAsinRow(DATE_ONE, PRIMARY_ASIN_A, "10.00", 1)],
      sourceAsOf: undefined,
    });
    await db
      .update(dailyProductRevenue)
      .set({ notes: "db_test product note" })
      .where(
        and(
          eq(dailyProductRevenue.date, DATE_ONE),
          eq(dailyProductRevenue.productSlug, PRIMARY_PRODUCT),
        ),
      );
    const firstUnitWrite = await db
      .select({ updatedAt: dailyUnitSales.updatedAt })
      .from(dailyUnitSales)
      .where(eq(dailyUnitSales.productSlug, PRIMARY_PRODUCT));
    const firstUpdatedAt = firstUnitWrite[0]?.updatedAt;
    if (firstUpdatedAt === undefined) {
      throw new Error("expected the first commit to write a unit sales row");
    }

    const secondRun = await startRun(DATE_ONE, DATE_ONE);
    await dao.commitSuccess({
      runId: secondRun.id,
      rows: [
        { date: DATE_ONE, totalAmazonRevenue: "72.00", currencyCode: "USD" },
      ],
      asinRows: [makeAsinRow(DATE_ONE, PRIMARY_ASIN_A, "12.00", 5)],
      sourceAsOf: undefined,
    });

    const summaries = await db
      .select()
      .from(dailySummary)
      .where(eq(dailySummary.date, DATE_ONE));
    expect(summaries).toEqual([
      {
        date: DATE_ONE,
        dayOfWeek: preservedDayOfWeek,
        totalAdSpend: "100.00",
        totalAmazonRevenue: "72.00",
        asinDiffVsOverall: "7.00",
        mer: "0.2500",
        contributionMargin: "50.00",
        notes: "db_test operator note",
      },
    ]);

    const productRevenue = await db
      .select({
        revenue: dailyProductRevenue.revenue,
        notes: dailyProductRevenue.notes,
      })
      .from(dailyProductRevenue)
      .where(inArray(dailyProductRevenue.productSlug, TEST_PRODUCTS));
    expect(productRevenue).toEqual([
      { revenue: "12.00", notes: "db_test product note" },
    ]);

    const unitSales = await db
      .select({
        unitsSold: dailyUnitSales.unitsSold,
        updatedAt: dailyUnitSales.updatedAt,
      })
      .from(dailyUnitSales)
      .where(inArray(dailyUnitSales.productSlug, TEST_PRODUCTS));
    const secondUnitWrite = unitSales[0];
    if (secondUnitWrite === undefined) {
      throw new Error("expected the re-ingest to keep a unit sales row");
    }
    expect(unitSales).toHaveLength(1);
    expect(secondUnitWrite.unitsSold).toBe(5);
    expect(secondUnitWrite.updatedAt.getTime()).toBeGreaterThan(
      firstUpdatedAt.getTime(),
    );

    const runs = await db
      .select({ id: ingestRuns.id, rowsWritten: ingestRuns.rowsWritten })
      .from(ingestRuns)
      .where(inArray(ingestRuns.id, [firstRun.id, secondRun.id]));
    expect(runs).toEqual(
      expect.arrayContaining([
        { id: firstRun.id, rowsWritten: 3 },
        { id: secondRun.id, rowsWritten: 3 },
      ]),
    );
  });

  it("finalizes an empty window as succeeded without writing facts", async () => {
    await seedProductMappings();
    writeAmazonRevenueMonthDescriptorCache([], Date.now());

    const dao = createAmazonIngestDao(db, silentLogger);
    const run = await startRun(DATE_ONE, DATE_TWO);
    const result = await dao.commitSuccess({
      runId: run.id,
      rows: [],
      asinRows: [],
      sourceAsOf: undefined,
    });
    expect(result).toEqual({ rowsWritten: 0 });

    const summaryCount = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(dailySummary)
      .where(inArray(dailySummary.date, TEST_DATES));
    expect(summaryCount[0]?.count).toBe(0);

    const productRevenueCount = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(dailyProductRevenue)
      .where(inArray(dailyProductRevenue.productSlug, TEST_PRODUCTS));
    expect(productRevenueCount[0]?.count).toBe(0);

    // Invalidation is guarded by `rows.length > 0`, so a run that wrote no
    // revenue must leave the month descriptors cached.
    expect(readAmazonRevenueMonthDescriptorCache(Date.now())).not.toBeNull();

    const runs = await db
      .select({
        status: ingestRuns.status,
        rowsWritten: ingestRuns.rowsWritten,
        sourceAsOf: ingestRuns.sourceAsOf,
      })
      .from(ingestRuns)
      .where(eq(ingestRuns.id, run.id));
    expect(runs).toEqual([
      { status: "succeeded", rowsWritten: 0, sourceAsOf: null },
    ]);
  });

  it("records failures and resolves the timed-out Data Kiosk query from the newest run", async () => {
    const dao = createAmazonIngestDao(db, silentLogger);
    const query = {
      source: SOURCE,
      windowStart: DATE_ONE,
      windowEnd: DATE_ONE,
    };
    expect(await dao.findLatestTimedOutDataKioskQuery(query)).toBeNull();

    const timedOutRun = await startRun(DATE_ONE, DATE_ONE);
    await dao.commitFailure({
      runId: timedOutRun.id,
      errorMessage:
        "Data Kiosk query db_test_kiosk_query_1 did not finish within 900s.",
    });
    // started_at defaults to now(); pin both runs so "newest" is decided by
    // the column under test rather than by clock resolution.
    await db
      .update(ingestRuns)
      .set({ startedAt: new Date("2100-09-01T01:00:00.000Z") })
      .where(eq(ingestRuns.id, timedOutRun.id));

    const failedRuns = await db
      .select({
        status: ingestRuns.status,
        rowsWritten: ingestRuns.rowsWritten,
        errorMessage: ingestRuns.errorMessage,
      })
      .from(ingestRuns)
      .where(eq(ingestRuns.id, timedOutRun.id));
    expect(failedRuns).toEqual([
      {
        status: "failed",
        rowsWritten: 0,
        errorMessage:
          "Data Kiosk query db_test_kiosk_query_1 did not finish within 900s.",
      },
    ]);
    expect(await dao.findLatestTimedOutDataKioskQuery(query)).toBe(
      "db_test_kiosk_query_1",
    );

    // A different window shares the source but must not see that run.
    expect(
      await dao.findLatestTimedOutDataKioskQuery({
        source: SOURCE,
        windowStart: DATE_TWO,
        windowEnd: DATE_TWO,
      }),
    ).toBeNull();

    // A newer failure without a query id in its message wins over the older
    // timed-out run rather than falling back to it.
    const laterRun = await startRun(DATE_ONE, DATE_ONE);
    await dao.commitFailure({
      runId: laterRun.id,
      errorMessage: "SP-API refresh token rejected",
    });
    await db
      .update(ingestRuns)
      .set({ startedAt: new Date("2100-09-01T02:00:00.000Z") })
      .where(eq(ingestRuns.id, laterRun.id));
    expect(await dao.findLatestTimedOutDataKioskQuery(query)).toBeNull();

    // And a newer succeeded run clears it too.
    const succeededRun = await startRun(DATE_ONE, DATE_ONE);
    await dao.commitSuccess({
      runId: succeededRun.id,
      rows: [],
      asinRows: [],
      sourceAsOf: undefined,
    });
    await db
      .update(ingestRuns)
      .set({ startedAt: new Date("2100-09-01T03:00:00.000Z") })
      .where(eq(ingestRuns.id, succeededRun.id));
    expect(await dao.findLatestTimedOutDataKioskQuery(query)).toBeNull();
  });
});
