/**
 * Ingest health for the agent tools: recent `ingest_runs`, Meta token
 * health, and Meta URL-spend coverage diagnostics. Agents must consult this
 * before trusting or narrating numbers from the other tools.
 */

import { and, desc, eq, gte, ne, or, sql } from "drizzle-orm";

import type { Database } from "~/lib/db";
import { SPEND_RECONCILIATION_SOURCE } from "~/lib/attribution/daily-spend-reconciliation";
import { ingestRuns, metaUrlSpendCoverageDiagnostics } from "~/lib/db/schema";
import {
  MetaTokenManualRotationRequiredError,
  runMetaTokenHealthCheck,
} from "~/lib/ingest/meta-token-health.server";
import {
  fetchAttributionProductsIngestHealth,
  type AttributionProductsIngestHealth,
} from "~/lib/ingest/ingest-health.server";
import { parseNullableNumber } from "~/lib/formatting/metrics";

export const INGEST_HEALTH_DEFAULT_LOOKBACK_DAYS = 7;
export const INGEST_HEALTH_MAX_LOOKBACK_DAYS = 30;
export const FAILED_RUNS_RESPONSE_BOUND = 50;

export interface IngestRunSummary {
  source: string;
  status: string;
  windowStart: string;
  windowEnd: string;
  startedAt: string;
  finishedAt: string | null;
  rowsWritten: number;
}

export interface MetaTokenHealthSummary {
  status: "valid" | "manual_rotation_required" | "unavailable";
  expiresInSeconds: number | null;
}

export interface MetaUrlSpendCoverageStatusSummary {
  matchStatus: string;
  rows: number;
  adSpend: number;
}

export interface MetaUrlSpendCoverageSummary {
  /**
   * When the diagnosed ingest run recorded its diagnostics. The latest
   * diagnosed run may predate the report's lookback window — agents must
   * check this before treating the coverage numbers as current.
   */
  asOf: string | null;
  byMatchStatus: ReadonlyArray<MetaUrlSpendCoverageStatusSummary>;
}

export interface IngestRunSummaries {
  /** Most recent run per ingest source within the lookback window. */
  latestRunsBySource: ReadonlyArray<IngestRunSummary>;
  /**
   * Failed runs and unexpected partial runs within the lookback window,
   * newest first. A partial spend-reconciliation run is expected while its
   * range has trailing uncovered days, so it remains visible only in the
   * source's latest-run summary.
   */
  problemRuns: ReadonlyArray<IngestRunSummary>;
}

export interface IngestHealthReport extends IngestRunSummaries {
  lookbackDays: number;
  attributionProducts: AttributionProductsIngestHealth;
  metaToken: MetaTokenHealthSummary;
  /**
   * Coverage diagnostics for the most recent Meta URL-spend ingest run that
   * produced diagnostics; empty with a null `asOf` when none exist.
   */
  metaUrlSpendCoverage: MetaUrlSpendCoverageSummary;
}

export interface IngestRunQueryRow {
  source: string;
  status: string;
  windowStart: string;
  windowEnd: string;
  startedAt: Date;
  finishedAt: Date | null;
  rowsWritten: number;
}

export async function fetchIngestHealthReport(
  lookbackDays: number,
  database?: Database,
): Promise<IngestHealthReport> {
  const now = new Date();
  const lookbackStart = new Date(now.getTime() - lookbackDays * 86_400_000);
  const resolvedDatabase: Database = database ?? (await import("~/lib/db")).db;

  const [runSummaries, attributionProducts, metaToken, metaUrlSpendCoverage] =
    await Promise.all([
      fetchIngestRunSummaries(lookbackStart, resolvedDatabase),
      fetchAttributionProductsIngestHealth({
        now,
        database: resolvedDatabase,
      }),
      checkMetaTokenHealth(),
      fetchLatestCoverageDiagnostics(resolvedDatabase),
    ]);

  return {
    lookbackDays,
    ...runSummaries,
    attributionProducts,
    metaToken,
    metaUrlSpendCoverage,
  };
}

export async function fetchIngestRunSummaries(
  lookbackStart: Date,
  database?: Database,
): Promise<IngestRunSummaries> {
  const resolvedDatabase: Database = database ?? (await import("~/lib/db")).db;
  const runColumns = {
    source: ingestRuns.source,
    status: ingestRuns.status,
    windowStart: ingestRuns.windowStart,
    windowEnd: ingestRuns.windowEnd,
    startedAt: ingestRuns.startedAt,
    finishedAt: ingestRuns.finishedAt,
    rowsWritten: ingestRuns.rowsWritten,
  };

  // DISTINCT ON keeps every source's latest run visible regardless of how
  // many runs other sources produced in the window — a bounded newest-first
  // scan could silently drop a low-frequency source.
  const [latestRows, problemRows] = await Promise.all([
    resolvedDatabase
      .selectDistinctOn([ingestRuns.source], runColumns)
      .from(ingestRuns)
      .where(gte(ingestRuns.startedAt, lookbackStart))
      .orderBy(ingestRuns.source, desc(ingestRuns.startedAt)),
    resolvedDatabase
      .select(runColumns)
      .from(ingestRuns)
      .where(
        and(
          gte(ingestRuns.startedAt, lookbackStart),
          or(
            eq(ingestRuns.status, "failed"),
            // `partial` means degraded for every ingest, but the spend
            // reconciliation writes it whenever any day in its window is
            // uncovered — the normal outcome for a window with trailing dates.
            // Reporting that as a problem run would train the health watchdog to
            // cry wolf; its real completeness evidence is in
            // `daily_spend_coverage`. A `failed` reconciliation run still counts.
            and(
              eq(ingestRuns.status, "partial"),
              ne(ingestRuns.source, SPEND_RECONCILIATION_SOURCE),
            ),
          ),
        ),
      )
      .orderBy(desc(ingestRuns.startedAt))
      .limit(FAILED_RUNS_RESPONSE_BOUND),
  ]);

  return {
    latestRunsBySource: latestRows.map(toIngestRunSummary),
    problemRuns: problemRows.map(toIngestRunSummary),
  };
}

export function toIngestRunSummary(row: IngestRunQueryRow): IngestRunSummary {
  return {
    source: row.source,
    status: row.status,
    windowStart: row.windowStart,
    windowEnd: row.windowEnd,
    startedAt: row.startedAt.toISOString(),
    finishedAt: row.finishedAt === null ? null : row.finishedAt.toISOString(),
    rowsWritten: row.rowsWritten,
  };
}

/**
 * Read-only Meta token check. Failures are reported, never thrown: the rest
 * of the health report is still useful when Meta's API is unreachable.
 */
async function checkMetaTokenHealth(): Promise<MetaTokenHealthSummary> {
  try {
    const result = await runMetaTokenHealthCheck();
    return {
      status: "valid",
      expiresInSeconds: result.expiresInSeconds,
    };
  } catch (error: unknown) {
    if (error instanceof MetaTokenManualRotationRequiredError) {
      return { status: "manual_rotation_required", expiresInSeconds: null };
    }
    const message: string =
      error instanceof Error ? error.message : String(error);
    console.error(`[agent-tools] meta token health unavailable: ${message}`);
    return { status: "unavailable", expiresInSeconds: null };
  }
}

export async function fetchLatestCoverageDiagnostics(
  database?: Database,
): Promise<MetaUrlSpendCoverageSummary> {
  const resolvedDatabase: Database = database ?? (await import("~/lib/db")).db;
  const latest = await resolvedDatabase
    .select({
      ingestRunId: metaUrlSpendCoverageDiagnostics.ingestRunId,
      createdAt: metaUrlSpendCoverageDiagnostics.createdAt,
    })
    .from(metaUrlSpendCoverageDiagnostics)
    .orderBy(desc(metaUrlSpendCoverageDiagnostics.createdAt))
    .limit(1);

  const latestRow = latest[0];
  if (latestRow === undefined) {
    return { asOf: null, byMatchStatus: [] };
  }

  const rows = await resolvedDatabase
    .select({
      matchStatus: metaUrlSpendCoverageDiagnostics.matchStatus,
      rows: sql<string | null>`count(*)`,
      adSpend: sql<
        string | null
      >`sum(${metaUrlSpendCoverageDiagnostics.adSpend})`,
    })
    .from(metaUrlSpendCoverageDiagnostics)
    .where(
      and(
        eq(metaUrlSpendCoverageDiagnostics.ingestRunId, latestRow.ingestRunId),
      ),
    )
    .groupBy(metaUrlSpendCoverageDiagnostics.matchStatus);

  return {
    asOf: latestRow.createdAt.toISOString(),
    byMatchStatus: rows
      .map((row) => ({
        matchStatus: row.matchStatus,
        rows: parseNullableNumber(row.rows) ?? 0,
        adSpend: parseNullableNumber(row.adSpend) ?? 0,
      }))
      .sort((a, b) => a.matchStatus.localeCompare(b.matchStatus)),
  };
}
