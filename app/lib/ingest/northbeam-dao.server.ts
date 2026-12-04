import { and, eq, gte, lte } from "drizzle-orm";
import type { Database } from "../db";
import { dailyNorthbeamAdPerformance, ingestRuns } from "../db/schema";
import type { NorthbeamIngestDao } from "./northbeam-ingest.types";

/** Rows per INSERT statement, to stay well inside parameter limits. */
const INSERT_BATCH_SIZE = 250;
/**
 * INSERT statements per `db.batch` round trip.
 *
 * `db.batch` is one HTTP request on the Neon serverless driver, and Neon
 * rejects a request over 64 MB. A three-month backfill is ~147k rows, which
 * comfortably exceeds that when sent as a single batch, so the inserts are
 * spread across several round trips instead.
 */
const STATEMENTS_PER_BATCH = 8;

export function createNorthbeamIngestDao(db: Database): NorthbeamIngestDao {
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

    /**
     * Replaces the fetched window rather than upserting row by row.
     *
     * Northbeam restates recent days, and a restatement can drop an ad that
     * previously had rows as well as change one, so a plain upsert would leave
     * orphans behind forever. The delete is scoped to the requested window and
     * to this run's attribution tuple, so a second model or window ingested
     * later is not collateral damage — and it is driven by the window rather
     * than by the returned rows, so a day Northbeam now reports as empty is
     * cleared instead of keeping stale numbers.
     *
     * Large windows span several round trips, so a mid-run failure can leave
     * the window partially replaced. That state is not silent: the run is
     * marked `failed`, and re-running the same window restores it.
     */
    async commitSuccess({
      runId,
      window,
      attribution,
      rows,
      fetchedAt,
      sourceAsOf,
    }) {
      await db.batch([
        db
          .delete(dailyNorthbeamAdPerformance)
          .where(
            and(
              gte(dailyNorthbeamAdPerformance.date, window.since),
              lte(dailyNorthbeamAdPerformance.date, window.until),
              eq(
                dailyNorthbeamAdPerformance.attributionModel,
                attribution.model,
              ),
              eq(
                dailyNorthbeamAdPerformance.attributionWindowDays,
                attribution.windowDays,
              ),
              eq(
                dailyNorthbeamAdPerformance.accountingMode,
                attribution.accountingMode,
              ),
            ),
          ),
      ]);

      const inserts = chunk(rows, INSERT_BATCH_SIZE).map((rowChunk) =>
        db.insert(dailyNorthbeamAdPerformance).values(
          rowChunk.map((row) => ({
            ...row,
            ingestRunId: runId,
            fetchedAt,
          })),
        ),
      );
      for (const group of chunk(inserts, STATEMENTS_PER_BATCH)) {
        const [head, ...tail] = group;
        if (head !== undefined) await db.batch([head, ...tail]);
      }

      await db
        .update(ingestRuns)
        .set({
          status: "succeeded",
          rowsWritten: rows.length,
          finishedAt: new Date(),
          sourceAsOf,
          errorMessage: null,
        })
        .where(eq(ingestRuns.id, runId));

      return { rowsWritten: rows.length };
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

function chunk<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push([...items.slice(index, index + size)]);
  }
  return chunks;
}
