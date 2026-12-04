import { and, desc, eq, isNotNull, sql } from "drizzle-orm";

import type { Database } from "~/lib/db";
import {
  dailyAttributionProductPerformance,
  ingestRuns,
} from "~/lib/db/schema";
import { parseNullableNumber } from "~/lib/formatting/metrics";
import { ATTRIBUTION_PRODUCTS_SOURCE } from "./attribution-products.types";

export const ATTRIBUTION_PRODUCTS_HEALTH_STALE_AFTER_MS = 48 * 60 * 60 * 1_000;

export type AttributionProductsHealthStatus =
  "current" | "stale" | "partial" | "missing";

export interface AttributionProductsHealthRange {
  since: string;
  until: string;
}

export interface AttributionProductsIngestHealth {
  status: AttributionProductsHealthStatus;
  latestRunStatus: string | null;
  lastSuccessAt: string | null;
  sourceAsOf: string | null;
  requestedRange: AttributionProductsHealthRange | null;
  observedRange: AttributionProductsHealthRange | null;
  recordedRowsWritten: number;
  rowCount: number;
  advertiserCount: number;
  campaignCount: number;
}

export interface AttributionProductsHealthRunRow {
  id: string;
  status: string;
  windowStart: string;
  windowEnd: string;
  finishedAt: Date | null;
  sourceAsOf: Date | null;
  rowsWritten: number;
}

export interface AttributionProductsHealthObservedRow {
  observedSince: string | null;
  observedUntil: string | null;
  rowCount: string | null;
  advertiserCount: string | null;
  campaignCount: string | null;
}

export function buildAttributionProductsIngestHealth(input: {
  latestRun: AttributionProductsHealthRunRow | null;
  lastSuccess: AttributionProductsHealthRunRow | null;
  observed: AttributionProductsHealthObservedRow | null;
  now: Date;
}): AttributionProductsIngestHealth {
  const { latestRun, lastSuccess, observed, now } = input;
  if (lastSuccess === null) {
    return {
      status: latestRun === null ? "missing" : "partial",
      latestRunStatus: latestRun?.status ?? null,
      lastSuccessAt: null,
      sourceAsOf: null,
      requestedRange: null,
      observedRange: null,
      recordedRowsWritten: 0,
      rowCount: 0,
      advertiserCount: 0,
      campaignCount: 0,
    };
  }

  const coverageAsOf: Date | null = coverageEnd(lastSuccess.windowEnd);
  const sourceAsOf: Date | null = lastSuccess.sourceAsOf ?? coverageAsOf;
  const freshnessAsOf: Date | null =
    sourceAsOf === null || coverageAsOf === null
      ? null
      : new Date(Math.min(sourceAsOf.getTime(), coverageAsOf.getTime()));
  const rowCount: number = parseHealthCount(observed?.rowCount ?? null);
  const advertiserCount: number = parseHealthCount(
    observed?.advertiserCount ?? null,
  );
  const campaignCount: number = parseHealthCount(
    observed?.campaignCount ?? null,
  );
  const observedRange: AttributionProductsHealthRange | null =
    observed?.observedSince !== null &&
    observed?.observedSince !== undefined &&
    observed.observedUntil !== null
      ? {
          since: observed.observedSince,
          until: observed.observedUntil,
        }
      : null;
  const latestRunIsSuccessful: boolean = latestRun?.status === "succeeded";
  const rowCountIsConsistent: boolean =
    lastSuccess.rowsWritten === rowCount &&
    ((rowCount === 0 && observedRange === null) ||
      (rowCount > 0 && observedRange !== null));

  let status: AttributionProductsHealthStatus;
  if (
    !latestRunIsSuccessful ||
    !rowCountIsConsistent ||
    freshnessAsOf === null
  ) {
    status = "partial";
  } else if (
    now.getTime() - freshnessAsOf.getTime() >
    ATTRIBUTION_PRODUCTS_HEALTH_STALE_AFTER_MS
  ) {
    status = "stale";
  } else {
    status = "current";
  }

  return {
    status,
    latestRunStatus: latestRun?.status ?? null,
    lastSuccessAt:
      lastSuccess.finishedAt === null
        ? null
        : lastSuccess.finishedAt.toISOString(),
    sourceAsOf: sourceAsOf === null ? null : sourceAsOf.toISOString(),
    requestedRange: {
      since: lastSuccess.windowStart,
      until: lastSuccess.windowEnd,
    },
    observedRange,
    recordedRowsWritten: lastSuccess.rowsWritten,
    rowCount,
    advertiserCount,
    campaignCount,
  };
}

export async function fetchAttributionProductsIngestHealth(input?: {
  database?: Database;
  now?: Date;
}): Promise<AttributionProductsIngestHealth> {
  const database: Database = input?.database ?? (await import("~/lib/db")).db;
  const runColumns = {
    id: ingestRuns.id,
    status: ingestRuns.status,
    windowStart: ingestRuns.windowStart,
    windowEnd: ingestRuns.windowEnd,
    finishedAt: ingestRuns.finishedAt,
    sourceAsOf: ingestRuns.sourceAsOf,
    rowsWritten: ingestRuns.rowsWritten,
  };
  const [latestRows, lastSuccessRows] = await Promise.all([
    database
      .select(runColumns)
      .from(ingestRuns)
      .where(eq(ingestRuns.source, ATTRIBUTION_PRODUCTS_SOURCE))
      .orderBy(desc(ingestRuns.startedAt))
      .limit(1),
    database
      .select(runColumns)
      .from(ingestRuns)
      .where(
        and(
          eq(ingestRuns.source, ATTRIBUTION_PRODUCTS_SOURCE),
          eq(ingestRuns.status, "succeeded"),
          isNotNull(ingestRuns.finishedAt),
        ),
      )
      .orderBy(desc(ingestRuns.windowEnd), desc(ingestRuns.startedAt))
      .limit(1),
  ]);

  const latestRun: AttributionProductsHealthRunRow | null =
    latestRows[0] ?? null;
  const lastSuccess: AttributionProductsHealthRunRow | null =
    lastSuccessRows[0] ?? null;
  let observed: AttributionProductsHealthObservedRow | null = null;
  if (lastSuccess !== null) {
    const observedRows = await database
      .select({
        observedSince: sql<
          string | null
        >`min(${dailyAttributionProductPerformance.date})`,
        observedUntil: sql<
          string | null
        >`max(${dailyAttributionProductPerformance.date})`,
        rowCount: sql<string | null>`count(*)`,
        advertiserCount: sql<
          string | null
        >`count(distinct ${dailyAttributionProductPerformance.advertiserName})`,
        campaignCount: sql<
          string | null
        >`count(distinct (${dailyAttributionProductPerformance.advertiserName}, ${dailyAttributionProductPerformance.campaignId}))`,
      })
      .from(dailyAttributionProductPerformance)
      .where(
        eq(dailyAttributionProductPerformance.lastIngestRunId, lastSuccess.id),
      );
    observed = observedRows[0] ?? null;
  }

  return buildAttributionProductsIngestHealth({
    latestRun,
    lastSuccess,
    observed,
    now: input?.now ?? new Date(),
  });
}

function parseHealthCount(value: string | null): number {
  return parseNullableNumber(value) ?? 0;
}

function coverageEnd(windowEnd: string): Date | null {
  const parsed = new Date(`${windowEnd}T23:59:59.999Z`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}
