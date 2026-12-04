import { and, desc, eq } from "drizzle-orm";
import { db } from "../db";
import { ingestRuns } from "../db/schema";
import type { IngestSource } from "./ingest.types";
import type { LastIngestRun } from "./last-ingest-run.types";

export async function getLastSuccessfulIngestRun(
  source: IngestSource,
): Promise<LastIngestRun | null> {
  const rows = await db
    .select({
      finishedAt: ingestRuns.finishedAt,
      sourceAsOf: ingestRuns.sourceAsOf,
    })
    .from(ingestRuns)
    .where(
      and(eq(ingestRuns.source, source), eq(ingestRuns.status, "succeeded")),
    )
    .orderBy(desc(ingestRuns.finishedAt))
    .limit(1);

  const row = rows[0];
  if (row === undefined) return null;
  if (row.finishedAt === null) return null;
  return { finishedAt: row.finishedAt, sourceAsOf: row.sourceAsOf };
}

const LAST_UPDATED_FMT: Intl.DateTimeFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

export function formatLastUpdatedLabel(
  run: LastIngestRun | null,
): string | null {
  if (run === null) return null;
  return `${LAST_UPDATED_FMT.format(run.finishedAt)} PT`;
}
