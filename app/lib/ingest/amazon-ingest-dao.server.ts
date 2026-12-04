import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { Database } from "../db";
import {
  dailyProductRevenue,
  dailySummary,
  dailyUnitSales,
  ingestRuns,
  productExternalIds,
  salesChannels,
} from "../db/schema";
import { AMAZON_SALES_CHANNEL_ROW } from "../db/sales-channel-seeds";
import { invalidateAmazonRevenueMonthDescriptorCache } from "../months/month-descriptor-cache.server";
import { dayOfWeekForDate } from "./amazon-ingest-date";
import { SOURCE, type AmazonIngestDao } from "./amazon-ingest.types";
import { extractTimedOutDataKioskQueryId } from "./amazon-data-kiosk-timeout";
import {
  aggregateMappedAsinRows,
  aggregateMappedUnitSalesRows,
  type DailyProductRevenueWriteRow,
  type DailyUnitSalesWriteRow,
} from "./amazon-product-revenue";
import type {
  DailyAmazonAsinRevenueRow,
  DailyAmazonRevenueRow,
} from "./amazon-transform.types";

const AMAZON_CHILD_ASIN_SOURCE = "amazon_child_asin";
const AMAZON_SALES_CHANNEL_SLUG = "amazon";
const UPSERT_BATCH_SIZE = 500;

/**
 * Default DAO that wires the orchestrator to the real Neon-backed
 * Drizzle client. The `commitSuccess` path chunks upserts into
 * bounded `db.batch` calls so large backfills stay below Neon's
 * per-batch statement-count limits. The final batch carries the
 * `ingest_runs` finalize so a run flips to `succeeded` only after the
 * last write succeeds.
 */
export function createAmazonIngestDao(
  db: Database,
  logger: Pick<Console, "log" | "warn"> = console,
): AmazonIngestDao {
  return {
    async startRun({ source, windowStart, windowEnd }) {
      const inserted = await db
        .insert(ingestRuns)
        .values({
          source,
          windowStart,
          windowEnd,
          status: "running",
        })
        .returning({ id: ingestRuns.id });
      const row = inserted[0];
      if (row === undefined) {
        throw new Error(
          "ingest_runs insert returned no rows; cannot proceed without a run id.",
        );
      }
      return { id: row.id };
    },

    async listMappedChildAsins() {
      const rows = await db
        .select({ externalId: productExternalIds.externalId })
        .from(productExternalIds)
        .where(eq(productExternalIds.source, AMAZON_CHILD_ASIN_SOURCE));
      return rows.map((row) => row.externalId).sort();
    },

    async findLatestTimedOutDataKioskQuery({ source, windowStart, windowEnd }) {
      const rows = await db
        .select({
          status: ingestRuns.status,
          errorMessage: ingestRuns.errorMessage,
        })
        .from(ingestRuns)
        .where(
          and(
            eq(ingestRuns.source, source),
            eq(ingestRuns.windowStart, windowStart),
            eq(ingestRuns.windowEnd, windowEnd),
          ),
        )
        .orderBy(desc(ingestRuns.startedAt))
        .limit(1);
      const latest = rows[0];
      if (
        latest === undefined ||
        latest.status !== "failed" ||
        latest.errorMessage === null
      ) {
        return null;
      }
      return extractTimedOutDataKioskQueryId(latest.errorMessage);
    },

    async commitSuccess({ runId, rows, asinRows, sourceAsOf }) {
      const { productRows, unitRows } = await mapAsinRowsToProductWrites(
        db,
        asinRows,
        logger,
      );
      logger.log(
        `[amazon-ingest] mapped ${asinRows.length} child-ASIN revenue rows into ${productRows.length} daily_product_revenue rows`,
      );
      logger.log(
        `[amazon-ingest] mapped ${asinRows.length} child-ASIN unit rows into ${unitRows.length} daily_unit_sales rows`,
      );
      const { upserts, rowsWritten } = buildAmazonIngestSuccessWritePlan(db, {
        rows,
        productRows,
        unitRows,
      });
      const finalize = db
        .update(ingestRuns)
        .set({
          status: "succeeded",
          rowsWritten,
          finishedAt: new Date(),
          sourceAsOf: sourceAsOf !== undefined ? new Date(sourceAsOf) : null,
          errorMessage: null,
        })
        .where(eq(ingestRuns.id, runId));

      if (rowsWritten === 0) {
        await finalize;
        return { rowsWritten: 0 };
      }

      const chunks = chunkAmazonIngestUpserts(upserts);

      for (let i = 0; i < chunks.length - 1; i += 1) {
        const chunk = chunks[i];
        if (chunk === undefined || chunk.length === 0) continue;
        const [first, ...rest] = chunk;
        if (first === undefined) continue;
        await db.batch([first, ...rest]);
      }

      const last = chunks[chunks.length - 1];
      if (last === undefined || last.length === 0) {
        await finalize;
        return { rowsWritten };
      }
      const [firstLast, ...restLast] = last;
      if (firstLast === undefined) {
        await finalize;
        return { rowsWritten };
      }
      await db.batch([firstLast, ...restLast, finalize]);
      if (rows.length > 0) {
        invalidateAmazonRevenueMonthDescriptorCache();
      }
      return { rowsWritten };
    },

    async commitFailure({ runId, errorMessage }) {
      await db
        .update(ingestRuns)
        .set({
          status: "failed",
          finishedAt: new Date(),
          errorMessage,
        })
        .where(eq(ingestRuns.id, runId));
    },
  };
}

/**
 * Builds the per-day upsert. Exposed so the SQL shape is testable in
 * isolation: it must only ever touch `total_amazon_revenue` and
 * `day_of_week` on conflict - never `notes`, `total_ad_spend`,
 * `contribution_margin`, `mer`, or `asin_diff_vs_overall`, all of
 * which are managed elsewhere.
 *
 * `day_of_week` uses `COALESCE(existing, excluded)` so newly-inserted
 * rows get a value but pre-existing rows keep whatever was already
 * there.
 */
export function buildDailySummaryUpsert(
  db: Database,
  row: DailyAmazonRevenueRow,
): ReturnType<
  ReturnType<ReturnType<Database["insert"]>["values"]>["onConflictDoUpdate"]
> {
  return db
    .insert(dailySummary)
    .values({
      date: row.date,
      dayOfWeek: dayOfWeekForDate(row.date),
      totalAmazonRevenue: row.totalAmazonRevenue,
    })
    .onConflictDoUpdate({
      target: dailySummary.date,
      set: {
        totalAmazonRevenue: sql`excluded.total_amazon_revenue`,
        dayOfWeek: sql`COALESCE(${dailySummary.dayOfWeek}, excluded.day_of_week)`,
      },
    });
}

export function buildDailyProductRevenueUpsert(
  db: Database,
  row: DailyProductRevenueWriteRow,
): ReturnType<
  ReturnType<ReturnType<Database["insert"]>["values"]>["onConflictDoUpdate"]
> {
  return db
    .insert(dailyProductRevenue)
    .values({
      date: row.date,
      productSlug: row.productSlug,
      revenue: row.revenue,
    })
    .onConflictDoUpdate({
      target: [dailyProductRevenue.date, dailyProductRevenue.productSlug],
      set: {
        revenue: sql`excluded.revenue`,
      },
    });
}

export function buildDailyUnitSalesUpsert(
  db: Database,
  row: DailyUnitSalesWriteRow,
): ReturnType<
  ReturnType<ReturnType<Database["insert"]>["values"]>["onConflictDoUpdate"]
> {
  return db
    .insert(dailyUnitSales)
    .values({
      date: row.date,
      productSlug: row.productSlug,
      salesChannelSlug: row.salesChannelSlug,
      unitsSold: row.unitsSold,
      source: row.source,
    })
    .onConflictDoUpdate({
      target: [
        dailyUnitSales.date,
        dailyUnitSales.productSlug,
        dailyUnitSales.salesChannelSlug,
      ],
      set: {
        unitsSold: sql`excluded.units_sold`,
        source: sql`excluded.source`,
        updatedAt: sql`now()`,
      },
    });
}

export function buildAmazonSalesChannelSeedUpsert(
  db: Database,
): ReturnType<
  ReturnType<ReturnType<Database["insert"]>["values"]>["onConflictDoNothing"]
> {
  return db
    .insert(salesChannels)
    .values(AMAZON_SALES_CHANNEL_ROW)
    .onConflictDoNothing();
}

export type AmazonIngestUpsert =
  | ReturnType<typeof buildDailySummaryUpsert>
  | ReturnType<typeof buildDailyProductRevenueUpsert>
  | ReturnType<typeof buildAmazonSalesChannelSeedUpsert>
  | ReturnType<typeof buildDailyUnitSalesUpsert>;

export function buildAmazonIngestSuccessWritePlan(
  db: Database,
  input: {
    rows: readonly DailyAmazonRevenueRow[];
    productRows: readonly DailyProductRevenueWriteRow[];
    unitRows: readonly DailyUnitSalesWriteRow[];
  },
): { upserts: AmazonIngestUpsert[]; rowsWritten: number } {
  const summaryUpserts = input.rows.map((row) =>
    buildDailySummaryUpsert(db, row),
  );
  const productUpserts = input.productRows.map((row) =>
    buildDailyProductRevenueUpsert(db, row),
  );
  const unitUpserts = input.unitRows.map((row) =>
    buildDailyUnitSalesUpsert(db, row),
  );
  const salesChannelUpserts =
    input.unitRows.length > 0 ? [buildAmazonSalesChannelSeedUpsert(db)] : [];

  return {
    upserts: [
      ...salesChannelUpserts,
      ...summaryUpserts,
      ...productUpserts,
      ...unitUpserts,
    ],
    rowsWritten:
      input.rows.length + input.productRows.length + input.unitRows.length,
  };
}

export function chunkAmazonIngestUpserts(
  upserts: readonly AmazonIngestUpsert[],
): AmazonIngestUpsert[][] {
  const chunks: AmazonIngestUpsert[][] = [];
  for (let i = 0; i < upserts.length; i += UPSERT_BATCH_SIZE) {
    chunks.push([...upserts.slice(i, i + UPSERT_BATCH_SIZE)]);
  }
  return chunks;
}

async function mapAsinRowsToProductWrites(
  db: Database,
  asinRows: readonly DailyAmazonAsinRevenueRow[],
  logger: Pick<Console, "log" | "warn">,
): Promise<{
  productRows: DailyProductRevenueWriteRow[];
  unitRows: DailyUnitSalesWriteRow[];
}> {
  if (asinRows.length === 0) return { productRows: [], unitRows: [] };

  const childAsins = [...new Set(asinRows.map((row) => row.childAsin))];
  const mappings = await db
    .select({
      externalId: productExternalIds.externalId,
      productSlug: productExternalIds.productSlug,
    })
    .from(productExternalIds)
    .where(
      and(
        eq(productExternalIds.source, AMAZON_CHILD_ASIN_SOURCE),
        inArray(productExternalIds.externalId, childAsins),
      ),
    );

  logProductMappingStats({ asinRows, mappings, logger });
  return {
    productRows: aggregateMappedAsinRows(asinRows, mappings),
    unitRows: aggregateMappedUnitSalesRows(asinRows, mappings, {
      salesChannelSlug: AMAZON_SALES_CHANNEL_SLUG,
      source: SOURCE,
    }),
  };
}

function logProductMappingStats(input: {
  asinRows: readonly DailyAmazonAsinRevenueRow[];
  mappings: readonly { externalId: string; productSlug: string }[];
  logger: Pick<Console, "log" | "warn">;
}): void {
  const observedAsins = [
    ...new Set(input.asinRows.map((row) => row.childAsin)),
  ].sort();
  const mappedAsins = new Set(input.mappings.map((row) => row.externalId));
  const mappedProducts = [
    ...new Set(input.mappings.map((row) => row.productSlug)),
  ].sort();
  input.logger.log(
    `[amazon-ingest] verified ${input.mappings.length}/${observedAsins.length} Data Kiosk child-ASIN mappings across ${mappedProducts.length} products (${formatRangeList(mappedProducts)})`,
  );
  const unmappedAsins = observedAsins.filter(
    (childAsin) => !mappedAsins.has(childAsin),
  );
  if (unmappedAsins.length > 0) {
    input.logger.warn(
      `[amazon-ingest] WARN ${unmappedAsins.length}/${observedAsins.length} Data Kiosk child ASINs had no product mapping and will not write daily_product_revenue or daily_unit_sales: ${formatRangeList(unmappedAsins)}`,
    );
  }
}

function formatRangeList(values: readonly string[]): string {
  if (values.length === 0) return "none";
  if (values.length === 1) return values[0] ?? "none";
  return `${values[0]}..${values[values.length - 1]}`;
}
