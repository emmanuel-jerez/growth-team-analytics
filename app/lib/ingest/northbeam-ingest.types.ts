import type { IngestSource } from "./ingest.types";
import type { NorthbeamAttributionOptions } from "./northbeam-client.types";
import type { IngestWindow } from "./ingest-lifecycle.types";

export const NORTHBEAM_SOURCE: IngestSource = "northbeam";

/**
 * The metric set this ingest requests, and the CSV column each one lands in.
 *
 * Northbeam names CSV columns after a metric's default label rather than its
 * id, so the two differ (`revAttributed` arrives as `attributed_rev`,
 * `impressions` as `imprs`). Both sides are pinned here so a rename upstream
 * fails loudly in the transform instead of silently nulling a column.
 *
 * No ROAS or CAC metric is requested: invariant 1 keeps ratios out of fact
 * tables, and both are derivable from the components below.
 */
export const NORTHBEAM_METRICS = [
  { id: "spend", column: "spend", field: "spend" },
  { id: "revAttributed", column: "attributed_rev", field: "attributedRevenue" },
  { id: "txns", column: "transactions", field: "transactions" },
  { id: "visits", column: "visits", field: "visits" },
  { id: "impressions", column: "imprs", field: "impressions" },
] as const satisfies ReadonlyArray<{
  id: string;
  column: string;
  field: string;
}>;

export const NORTHBEAM_METRIC_IDS: readonly string[] = NORTHBEAM_METRICS.map(
  (metric) => metric.id,
);

/** Identity columns the export always carries at `level: ad`. */
export const NORTHBEAM_IDENTITY_COLUMNS: readonly string[] = [
  "date",
  "campaign_name",
  "campaign_id",
  "adset_name",
  "adset_id",
  "ad_name",
  "ad_id",
  "kind",
  "platform",
  "status",
  "accounting_mode",
  "attribution_model",
  "attribution_window",
];

export interface NorthbeamPerformanceRow {
  readonly date: string;
  readonly platform: string;
  readonly campaignId: string;
  readonly campaignName: string;
  readonly adSetId: string;
  readonly adSetName: string;
  readonly adId: string;
  readonly adName: string;
  readonly kind: string;
  readonly status: string;
  readonly attributionModel: string;
  readonly attributionWindowDays: number;
  readonly accountingMode: string;
  /**
   * All five metrics are decimal strings, not numbers: Northbeam attributes
   * fractionally, so counts arrive fractional too, and a string keeps
   * Postgres numeric's precision intact end to end.
   */
  readonly spend: string | null;
  readonly attributedRevenue: string | null;
  readonly transactions: string | null;
  readonly visits: string | null;
  readonly impressions: string | null;
}

export interface TransformNorthbeamCsvResult {
  readonly rows: NorthbeamPerformanceRow[];
  /** Rows collapsed because the export repeated an identical natural key. */
  readonly duplicatesCollapsed: number;
}

export interface NorthbeamIngestDao {
  startRun(input: {
    source: IngestSource;
    windowStart: string;
    windowEnd: string;
  }): Promise<{ id: string }>;
  commitSuccess(input: {
    runId: string;
    /** Drives the replace, so a day that now has no rows is still cleared. */
    window: IngestWindow;
    attribution: NorthbeamAttributionOptions;
    rows: readonly NorthbeamPerformanceRow[];
    /** Stamped on every fact row: when this run read Northbeam. */
    fetchedAt: Date;
    /** `ingest_runs.source_as_of` — how far the data itself reaches. */
    sourceAsOf: Date;
  }): Promise<{ rowsWritten: number }>;
  commitFailure(input: { runId: string; errorMessage: string }): Promise<void>;
}

export interface NorthbeamIngestClient {
  fetchCsvParts(input: {
    window: IngestWindow;
    attribution: NorthbeamAttributionOptions;
  }): Promise<string[]>;
}

export interface RunNorthbeamIngestInput {
  readonly dao: NorthbeamIngestDao;
  readonly client: NorthbeamIngestClient;
  readonly window: IngestWindow;
  readonly attribution: NorthbeamAttributionOptions;
  readonly now: Date;
  readonly logger?: Pick<Console, "log" | "warn">;
}

export interface RunNorthbeamIngestResult {
  readonly ingestRunId: string;
  readonly status: "succeeded";
  readonly window: IngestWindow;
  readonly rowsWritten: number;
  readonly duplicatesCollapsed: number;
}

export interface RunNorthbeamIngestWithDefaultsInput {
  readonly window?: IngestWindow;
  readonly attribution?: NorthbeamAttributionOptions;
  readonly now?: Date;
  readonly dao?: NorthbeamIngestDao;
  readonly client?: NorthbeamIngestClient;
  readonly logger?: Pick<Console, "log" | "warn">;
  readonly deadlineAtMs?: number;
  readonly databaseUrl?: string;
  readonly target?: string;
  readonly unattended?: boolean;
  readonly isTty?: boolean;
  readonly prompt?: (question: string) => Promise<string>;
  readonly prodHosts?: readonly string[];
}

export class NorthbeamIngestError extends Error {
  readonly ingestRunId: string;

  constructor(message: string, ingestRunId: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "NorthbeamIngestError";
    this.ingestRunId = ingestRunId;
  }
}
