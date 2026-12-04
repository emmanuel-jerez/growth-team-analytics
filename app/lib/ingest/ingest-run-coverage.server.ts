/**
 * What dates a source has actually covered, read from `ingest_runs`.
 *
 * Separate from `last-ingest-run.server.ts`, which answers a display question
 * ("when did this last update?") in wall-clock terms. These two answer a data
 * question in reporting-date terms, and the operational alerts layer is the
 * caller: it has to know which dates a failed run was reaching for, and which
 * dates already held data before it failed, to say anything true about what the
 * failure cost.
 *
 * Server-only: both read the live database.
 */

import { and, desc, eq } from "drizzle-orm";

import { db } from "../db";
import { ingestRuns } from "../db/schema";
import type { IngestWindow } from "./ingest-lifecycle.types";

/**
 * The window a specific run attempted, successful or not.
 *
 * Every ingest error carries the `ingest_runs.id` of the run that failed, so
 * this reads back exactly the window that run was told to cover rather than
 * recomputing a default and hoping it matches.
 */
export async function getIngestRunWindow(
  runId: string,
): Promise<IngestWindow | null> {
  const rows = await db
    .select({
      since: ingestRuns.windowStart,
      until: ingestRuns.windowEnd,
    })
    .from(ingestRuns)
    .where(eq(ingestRuns.id, runId))
    .limit(1);

  const row = rows[0];
  if (row === undefined) return null;
  return { since: row.since, until: row.until };
}

/**
 * The newest reporting date any successful run of this source has covered.
 *
 * Ordered by `window_end` rather than by time, because the question is coverage
 * and a manual backfill of older dates finishes later while reaching further
 * back. `null` means the source has never completed a run, in which case a
 * failure's hole is the whole window it attempted.
 */
export async function getLatestCoveredIngestDate(
  source: string,
): Promise<string | null> {
  const rows = await db
    .select({ windowEnd: ingestRuns.windowEnd })
    .from(ingestRuns)
    .where(
      and(eq(ingestRuns.source, source), eq(ingestRuns.status, "succeeded")),
    )
    .orderBy(desc(ingestRuns.windowEnd))
    .limit(1);

  const row = rows[0];
  return row?.windowEnd ?? null;
}
