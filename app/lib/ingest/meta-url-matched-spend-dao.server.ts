import { and, eq, gt, inArray, lt, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db";
import {
  dailyAdGroupPerformance,
  dailyAdPerformance,
  destinationUrlMappings,
  ingestRuns,
  metaAdGroupUrlMappings,
  metaAdCreativeUrlCache,
  metaUrlSpendCoverageDiagnostics,
} from "../db/schema";
import type {
  MetaAdGroupSpendPerformanceRow,
  MetaSpendIngestDao,
  MetaSpendPerformanceRow,
  MetaStaleAdGroupCleanupRow,
  MetaUrlCoverageDiagnosticRow,
} from "./meta-url-matched-spend.types";

const DIAGNOSTIC_INSERT_BATCH_SIZE = 250;
const DIAGNOSTIC_STATEMENTS_PER_BATCH = 10;
export const META_CREATIVE_CACHE_BATCH_SIZE = 500;
export const META_URL_COVERAGE_RETENTION_DAYS = 90;
export const META_URL_COVERAGE_RUNS_PER_DATE = 2;
const creativeCacheSchema = z.array(
  z.object({ id: z.string(), name: z.string().nullish() }).passthrough(),
);

export function createMetaUrlMatchedSpendIngestDao(
  db: Database,
): MetaSpendIngestDao {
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

    async listDestinationUrlMappings() {
      return db
        .select()
        .from(destinationUrlMappings)
        .where(eq(destinationUrlMappings.status, "active"));
    },

    async listMetaAdGroupUrlMappings() {
      return db.select().from(metaAdGroupUrlMappings);
    },

    async listFreshCreativeCache(adIds, freshAfter) {
      if (adIds.length === 0) return [];
      const rows = (
        await Promise.all(
          chunkWrites(adIds, META_CREATIVE_CACHE_BATCH_SIZE).map((adIdBatch) =>
            db
              .select()
              .from(metaAdCreativeUrlCache)
              .where(
                and(
                  inArray(metaAdCreativeUrlCache.adId, adIdBatch),
                  gt(metaAdCreativeUrlCache.fetchedAt, freshAfter),
                ),
              ),
          ),
        )
      ).flat();
      return rows.map((row) => ({
        adId: row.adId,
        creatives: creativeCacheSchema.parse(row.creatives),
        fetchedAt: row.fetchedAt,
      }));
    },

    async upsertCreativeCache(entries, pruneBefore) {
      for (const entryBatch of chunkWrites(
        entries,
        META_CREATIVE_CACHE_BATCH_SIZE,
      )) {
        await db
          .insert(metaAdCreativeUrlCache)
          .values(entryBatch)
          .onConflictDoUpdate({
            target: metaAdCreativeUrlCache.adId,
            set: {
              creatives: sql`excluded.creatives`,
              fetchedAt: sql`excluded.fetched_at`,
              updatedAt: new Date(),
            },
          });
      }
      await db
        .delete(metaAdCreativeUrlCache)
        .where(lt(metaAdCreativeUrlCache.fetchedAt, pruneBefore));
    },

    async commitSuccess({
      runId,
      rows,
      adGroupRows,
      staleAdGroupCleanupRows,
      coverageDiagnostics,
      sourceAsOf,
    }) {
      const finalize = db
        .update(ingestRuns)
        .set({
          status: "succeeded",
          rowsWritten: rows.length,
          finishedAt: new Date(),
          sourceAsOf: sourceAsOf !== undefined ? new Date(sourceAsOf) : null,
          errorMessage: null,
        })
        .where(eq(ingestRuns.id, runId));

      if (
        rows.length === 0 &&
        adGroupRows.length === 0 &&
        staleAdGroupCleanupRows.length === 0 &&
        coverageDiagnostics.length === 0
      ) {
        await finalize;
        return {
          rowsWritten: 0,
          adGroupRowsWritten: 0,
          staleAdGroupCleanupTargets: 0,
          coverageDiagnosticsWritten: 0,
        };
      }

      const staleAdGroupDeletes = staleAdGroupCleanupRows.map(
        (row: MetaStaleAdGroupCleanupRow) =>
          buildDailyAdGroupPerformanceCleanupDelete(db, row),
      );
      const upserts = rows.map((row: MetaSpendPerformanceRow) =>
        buildDailyAdPerformanceUpsert(db, row),
      );
      const adGroupUpserts = adGroupRows.map(
        (row: MetaAdGroupSpendPerformanceRow) =>
          buildDailyAdGroupPerformanceUpsert(db, row),
      );
      const diagnosticInserts = buildMetaUrlSpendCoverageDiagnosticsInserts(
        db,
        runId,
        coverageDiagnostics,
      );

      for (const statementBatch of chunkWrites(
        diagnosticInserts,
        DIAGNOSTIC_STATEMENTS_PER_BATCH,
      )) {
        const [firstStatement, ...remainingStatements] = statementBatch;
        if (firstStatement !== undefined) {
          await db.batch([firstStatement, ...remainingStatements]);
        }
      }

      const factWrites = [
        ...staleAdGroupDeletes,
        ...upserts,
        ...adGroupUpserts,
      ];
      const [firstFactWrite, ...restFactWrites] = factWrites;
      if (firstFactWrite === undefined) {
        await finalize;
        await tryPruneMetaUrlCoverageDiagnostics(db, runId, new Date());
        return {
          rowsWritten: rows.length,
          adGroupRowsWritten: adGroupRows.length,
          staleAdGroupCleanupTargets: staleAdGroupCleanupRows.length,
          coverageDiagnosticsWritten: coverageDiagnostics.length,
        };
      }

      await db.batch([firstFactWrite, ...restFactWrites, finalize]);
      await tryPruneMetaUrlCoverageDiagnostics(db, runId, new Date());
      return {
        rowsWritten: rows.length,
        adGroupRowsWritten: adGroupRows.length,
        staleAdGroupCleanupTargets: staleAdGroupCleanupRows.length,
        coverageDiagnosticsWritten: coverageDiagnostics.length,
      };
    },

    async commitFailure({ runId, errorMessage }) {
      await db
        .delete(metaUrlSpendCoverageDiagnostics)
        .where(eq(metaUrlSpendCoverageDiagnostics.ingestRunId, runId));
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

export async function pruneMetaUrlCoverageDiagnostics(
  db: Database,
  currentRunId: string,
  now: Date,
): Promise<void> {
  const cutoff = new Date(now);
  cutoff.setUTCDate(cutoff.getUTCDate() - META_URL_COVERAGE_RETENTION_DAYS);

  await db
    .delete(metaUrlSpendCoverageDiagnostics)
    .where(lt(metaUrlSpendCoverageDiagnostics.createdAt, cutoff));

  const currentRunDates = db
    .selectDistinct({ date: metaUrlSpendCoverageDiagnostics.date })
    .from(metaUrlSpendCoverageDiagnostics)
    .where(eq(metaUrlSpendCoverageDiagnostics.ingestRunId, currentRunId));
  const candidateRuns = await db
    .select({
      date: metaUrlSpendCoverageDiagnostics.date,
      ingestRunId: metaUrlSpendCoverageDiagnostics.ingestRunId,
      status: ingestRuns.status,
    })
    .from(metaUrlSpendCoverageDiagnostics)
    .innerJoin(
      ingestRuns,
      eq(metaUrlSpendCoverageDiagnostics.ingestRunId, ingestRuns.id),
    )
    .where(
      sql`${metaUrlSpendCoverageDiagnostics.date} in (${currentRunDates})
        and ${ingestRuns.source} = 'meta_ads'
        and (${ingestRuns.status} = 'succeeded' or ${ingestRuns.status} = 'running')`,
    )
    .groupBy(
      metaUrlSpendCoverageDiagnostics.date,
      metaUrlSpendCoverageDiagnostics.ingestRunId,
      ingestRuns.startedAt,
      ingestRuns.id,
    )
    .orderBy(
      metaUrlSpendCoverageDiagnostics.date,
      sql`${ingestRuns.startedAt} desc`,
      sql`${ingestRuns.id} desc`,
    );

  const candidatesByDate = Map.groupBy(candidateRuns, (row) => row.date);
  for (const [date, dateCandidates] of candidatesByDate) {
    const runningRunIds = dateCandidates
      .filter((row) => row.status === "running")
      .map((row) => row.ingestRunId);
    const succeededRunIds = dateCandidates
      .filter((row) => row.status === "succeeded")
      .slice(0, META_URL_COVERAGE_RUNS_PER_DATE)
      .map((row) => row.ingestRunId);
    const retainedRunIds = [...runningRunIds, ...succeededRunIds];
    if (retainedRunIds.length === 0) continue;
    await db
      .delete(metaUrlSpendCoverageDiagnostics)
      .where(
        and(
          eq(metaUrlSpendCoverageDiagnostics.date, date),
          notInArray(
            metaUrlSpendCoverageDiagnostics.ingestRunId,
            retainedRunIds,
          ),
        ),
      );
  }
}

async function tryPruneMetaUrlCoverageDiagnostics(
  db: Database,
  currentRunId: string,
  now: Date,
): Promise<void> {
  try {
    await pruneMetaUrlCoverageDiagnostics(db, currentRunId, now);
  } catch (error: unknown) {
    console.error(
      `[meta-url-spend-ingest] coverage retention cleanup failed for run ${currentRunId}`,
      error,
    );
  }
}

function buildMetaUrlSpendCoverageDiagnosticsInserts(
  db: Database,
  runId: string,
  rows: MetaUrlCoverageDiagnosticRow[],
): Array<ReturnType<ReturnType<Database["insert"]>["values"]>> {
  return chunkWrites(rows, DIAGNOSTIC_INSERT_BATCH_SIZE).map(
    (
      chunk: MetaUrlCoverageDiagnosticRow[],
    ): ReturnType<ReturnType<Database["insert"]>["values"]> =>
      db.insert(metaUrlSpendCoverageDiagnostics).values(
        chunk.map((row: MetaUrlCoverageDiagnosticRow) => ({
          ingestRunId: runId,
          date: row.date,
          normalizedDestinationUrl: row.normalizedDestinationUrl,
          rawDestinationUrlSample: row.rawDestinationUrlSample,
          destinationUrlIndex: row.destinationUrlIndex,
          destinationUrlCount: row.destinationUrlCount,
          campaignId: row.campaignId,
          campaignName: row.campaignName,
          adSetId: row.adSetId,
          adSetName: row.adSetName,
          adId: row.adId,
          adName: row.adName,
          adSpend: row.adSpend,
          impressions: row.impressions,
          clicks: row.clicks,
          outboundClicks: row.outboundClicks,
          landingPageViews: row.landingPageViews,
          matchStatus: row.matchStatus,
          matchedChannelSlug: row.matchedChannelSlug,
          matchedCountryCode: row.matchedCountryCode,
          matchedProductSlug: row.matchedProductSlug,
          matchedCanonicalAdGroupKey: row.matchedCanonicalAdGroupKey,
          productMatchCandidates: row.productMatchCandidates,
          adGroupMatchCandidates: row.adGroupMatchCandidates,
          reviewReason: row.reviewReason,
        })),
      ),
  );
}

function chunkWrites<T>(rows: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < rows.length; i += size) {
    chunks.push(rows.slice(i, i + size));
  }
  return chunks;
}

export function buildDailyAdGroupPerformanceUpsert(
  db: Database,
  row: MetaAdGroupSpendPerformanceRow,
): ReturnType<
  ReturnType<ReturnType<Database["insert"]>["values"]>["onConflictDoUpdate"]
> {
  return db
    .insert(dailyAdGroupPerformance)
    .values({
      date: row.date,
      channelSlug: row.channelSlug,
      canonicalAdGroupKey: row.canonicalAdGroupKey,
      adSpend: row.adSpend,
      impressions: row.impressions,
      clicks: row.clicks,
    })
    .onConflictDoUpdate({
      target: [
        dailyAdGroupPerformance.date,
        dailyAdGroupPerformance.channelSlug,
        dailyAdGroupPerformance.canonicalAdGroupKey,
      ],
      set: {
        adSpend: sql`excluded.ad_spend`,
        impressions: sql`excluded.impressions`,
        clicks: sql`excluded.clicks`,
      },
    });
}

export function buildDailyAdGroupPerformanceCleanupDelete(
  db: Database,
  row: MetaStaleAdGroupCleanupRow,
): ReturnType<ReturnType<Database["delete"]>["where"]> {
  return db
    .delete(dailyAdGroupPerformance)
    .where(
      and(
        eq(dailyAdGroupPerformance.date, row.date),
        eq(dailyAdGroupPerformance.channelSlug, row.channelSlug),
        eq(
          dailyAdGroupPerformance.canonicalAdGroupKey,
          row.canonicalAdGroupKey,
        ),
      ),
    );
}

export function buildDailyAdPerformanceUpsert(
  db: Database,
  row: MetaSpendPerformanceRow,
): ReturnType<
  ReturnType<ReturnType<Database["insert"]>["values"]>["onConflictDoUpdate"]
> {
  return db
    .insert(dailyAdPerformance)
    .values({
      date: row.date,
      channelSlug: row.channelSlug,
      countryCode: row.countryCode,
      productSlug: row.productSlug,
      adSpend: row.adSpend,
      impressions: row.impressions,
      clicks: row.clicks,
    })
    .onConflictDoUpdate({
      target: [
        dailyAdPerformance.date,
        dailyAdPerformance.channelSlug,
        dailyAdPerformance.countryCode,
        dailyAdPerformance.productSlug,
      ],
      set: {
        adSpend: sql`excluded.ad_spend`,
        impressions: sql`excluded.impressions`,
        clicks: sql`excluded.clicks`,
      },
    });
}
