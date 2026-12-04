import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";
import type { Database } from "../db";
import {
  attributionProductCsvCampaignIngestRuns,
  dailyAttributionProductCsvPerformance,
  ingestRuns,
  productExternalIds,
} from "../db/schema";
import type {
  AttributionProductsCsvImportDao,
  AttributionProductsCsvPerformanceRow,
} from "./attribution-products-csv-import.types";

const AMAZON_CHILD_ASIN_SOURCE = "amazon_child_asin";
const INSERT_BATCH_SIZE = 250;

export function createAttributionProductsCsvImportDao(
  db: Database,
): AttributionProductsCsvImportDao {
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

    async commitSuccess({ runId, window, context, rows, sourceAsOf }) {
      const enrichedRows = await enrichProductSlugs(db, rows);
      const deleteScopedRows = db
        .delete(dailyAttributionProductCsvPerformance)
        .where(
          and(
            eq(
              dailyAttributionProductCsvPerformance.advertiserName,
              context.advertiserName,
            ),
            eq(
              dailyAttributionProductCsvPerformance.campaignId,
              context.campaignId,
            ),
            gte(dailyAttributionProductCsvPerformance.date, window.since),
            lte(dailyAttributionProductCsvPerformance.date, window.until),
          ),
        );
      const inserts = chunkRows(enrichedRows, INSERT_BATCH_SIZE).map((chunk) =>
        db
          .insert(dailyAttributionProductCsvPerformance)
          .values(
            chunk.map((row) => ({
              ...row,
              lastIngestRunId: runId,
            })),
          )
          .onConflictDoUpdate({
            target: [
              dailyAttributionProductCsvPerformance.date,
              dailyAttributionProductCsvPerformance.advertiserName,
              dailyAttributionProductCsvPerformance.campaignId,
              dailyAttributionProductCsvPerformance.productAsin,
            ],
            set: {
              productName: sql`excluded.product_name`,
              productSlug: sql`excluded.product_slug`,
              detailPageViews: sql`excluded.detail_page_views`,
              addToCarts: sql`excluded.add_to_carts`,
              purchases: sql`excluded.purchases`,
              unitsSold: sql`excluded.units_sold`,
              totalProductSales: sql`excluded.total_product_sales`,
              marketplace: sql`excluded.marketplace`,
              currencyCode: sql`excluded.currency_code`,
              sourceTimezone: sql`excluded.source_timezone`,
              sourceFileName: sql`excluded.source_file_name`,
              lastIngestRunId: sql`excluded.last_ingest_run_id`,
            },
          }),
      );
      const finalizeRun = db
        .update(ingestRuns)
        .set({
          status: "succeeded",
          rowsWritten: enrichedRows.length,
          finishedAt: new Date(),
          sourceAsOf: sourceAsOf === undefined ? null : new Date(sourceAsOf),
          errorMessage: null,
        })
        .where(eq(ingestRuns.id, runId));
      const recordCampaignRun = db
        .insert(attributionProductCsvCampaignIngestRuns)
        .values({
          ingestRunId: runId,
          advertiserName: context.advertiserName,
          campaignId: context.campaignId,
        });

      await db.batch([
        deleteScopedRows,
        ...inserts,
        finalizeRun,
        recordCampaignRun,
      ]);
      return { rowsWritten: enrichedRows.length };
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

async function enrichProductSlugs(
  db: Database,
  rows: readonly AttributionProductsCsvPerformanceRow[],
): Promise<AttributionProductsCsvPerformanceRow[]> {
  const asins: string[] = [...new Set(rows.map((row) => row.productAsin))];
  if (asins.length === 0) return [];
  const mappings = await db
    .select({
      externalId: productExternalIds.externalId,
      productSlug: productExternalIds.productSlug,
    })
    .from(productExternalIds)
    .where(
      and(
        eq(productExternalIds.source, AMAZON_CHILD_ASIN_SOURCE),
        inArray(productExternalIds.externalId, asins),
      ),
    );
  const slugByAsin = new Map(
    mappings.map((mapping) => [mapping.externalId, mapping.productSlug]),
  );
  return rows.map((row) => ({
    ...row,
    productSlug: slugByAsin.get(row.productAsin) ?? null,
  }));
}

function chunkRows<T>(rows: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < rows.length; index += size) {
    chunks.push(rows.slice(index, index + size));
  }
  return chunks;
}
