/**
 * Public types for the Amazon Data Kiosk → `daily_summary` ingest
 * orchestrator (`amazon-ingest.server.ts`).
 *
 * Kept in a sibling `.types.ts` file so the orchestrator and its test
 * (which mocks the SP-API client and DB DAO) can share the seam
 * vocabulary without either file pulling in the other's implementation
 * surface.
 */

import type {
  ResolvedSpApiEnv,
  SalesAndTrafficReportPayload,
} from "./amazon-spapi-client.server";
import type { Database } from "../db";
import type {
  DailyAmazonAsinRevenueRow,
  DailyAmazonRevenueRow,
} from "./amazon-transform.types";
import type { IngestSource } from "./ingest.types";
import type {
  CommitIngestRunFailureInput,
  IngestWindow,
  StartIngestRunInput,
} from "./ingest-lifecycle.types";

export const SOURCE: IngestSource = "amazon_spapi";

export type { IngestWindow };

export interface FetchUsSalesAndTrafficReportResult {
  payload: SalesAndTrafficReportPayload;
  /**
   * `processingEndTime` from the SP-API report metadata when present,
   * else `undefined`. Captured into `ingest_runs.source_as_of` so
   * reconciliation later can ask "when did Amazon finish computing
   * this data?" rather than "when did we finish writing it?".
   */
  processingEndTime: string | undefined;
}

/**
 * Seam used by the non-writing comparison mode to fetch the legacy Reports API
 * total for parity checks against Data Kiosk mapped-ASIN totals.
 */
export type FetchUsSalesAndTrafficReport = (
  window: IngestWindow,
) => Promise<FetchUsSalesAndTrafficReportResult>;

export type FetchUsDailyAsinRevenueRows = (
  window: IngestWindow,
  childAsins: readonly string[],
) => Promise<DailyAmazonAsinRevenueRow[]>;

export type FetchUsDailySummaryRowsFromDataKiosk = (
  window: IngestWindow,
  childAsins: readonly string[],
) => Promise<DailyAmazonRevenueRow[]>;

export type { StartIngestRunInput };

export interface CommitIngestRunSuccessInput {
  runId: string;
  rows: DailyAmazonRevenueRow[];
  asinRows: DailyAmazonAsinRevenueRow[];
  sourceAsOf: string | undefined;
}

export type { CommitIngestRunFailureInput };

export interface FindTimedOutDataKioskQueryInput {
  source: IngestSource;
  windowStart: string;
  windowEnd: string;
}

/**
 * Database access object used by the orchestrator. The default
 * implementation in `amazon-ingest.server.ts` wraps the row writes +
 * `ingest_runs` finalize in a single Neon HTTP batch (which Neon
 * executes inside a server-side transaction). Tests inject a fake
 * DAO and assert the call shape.
 *
 * `startRun` is intentionally _outside_ the success/failure pair so
 * the `ingest_runs` row exists on disk even when the report fetch
 * itself fails — i.e. there is always an audit trail for an
 * attempted run.
 */
export interface AmazonIngestDao {
  startRun: (input: StartIngestRunInput) => Promise<{ id: string }>;
  listMappedChildAsins: () => Promise<string[]>;
  findLatestTimedOutDataKioskQuery: (
    input: FindTimedOutDataKioskQueryInput,
  ) => Promise<string | null>;
  commitSuccess: (
    input: CommitIngestRunSuccessInput,
  ) => Promise<{ rowsWritten: number }>;
  commitFailure: (input: CommitIngestRunFailureInput) => Promise<void>;
}

export interface RunAmazonIngestInput {
  window: IngestWindow;
  fetchAsinRows: FetchUsDailyAsinRevenueRows;
  fetchDataKioskSummaryRows: FetchUsDailySummaryRowsFromDataKiosk;
  dao: AmazonIngestDao;
  /**
   * Logger seam. Defaults to `console` when omitted; tests pass a
   * silent logger to keep the suite output clean.
   */
  logger?: Pick<Console, "log" | "warn">;
}

export interface RunAmazonIngestResult {
  ingestRunId: string;
  status: "succeeded" | "failed";
  rowsWritten: number;
  window: IngestWindow;
}

export interface AmazonDailySummaryComparisonRow {
  date: string;
  reportsApiRevenue: string | null;
  dataKioskRevenue: string | null;
  difference: string | null;
  matches: boolean;
}

export interface RunAmazonDailySummaryComparisonInput {
  window: IngestWindow;
  fetchReport: FetchUsSalesAndTrafficReport;
  fetchDataKioskRows: FetchUsDailySummaryRowsFromDataKiosk;
  childAsins: readonly string[];
  logger?: Pick<Console, "log" | "warn">;
}

export interface RunAmazonDailySummaryComparisonResult {
  status: "succeeded";
  window: IngestWindow;
  rowsCompared: number;
  mismatchCount: number;
  dataKioskChildAsinCount: number;
  rows: AmazonDailySummaryComparisonRow[];
}

/**
 * Errors thrown by `runAmazonIngest` carry the `ingest_runs.id` of
 * the failed run so the caller (CLI or future caller) can report it
 * for grep-ability without parsing the message.
 */
/**
 * Inputs to `assertProdSafety`. Pure: no `process.env` access happens
 * inside the function — the caller (CLI bootstrap or test) is
 * responsible for wiring `target`, `unattended`, `isTty`, and `prompt`.
 *
 * `prompt` is invoked once and only when stdin is a TTY targeting a
 * prod host. Tests inject a fake; the CLI builds one from
 * `node:readline/promises`.
 *
 * `prodHosts` is overridable for tests so the unit suite does not
 * have to know the real prod hostname. In production the default
 * (`PROD_DB_HOSTS` from `prod-safety.server.ts`) is used.
 */
export interface AssertProdSafetyInput {
  databaseUrl: string;
  target: string;
  unattended: boolean;
  window: IngestWindow;
  isTty: boolean;
  prompt: (question: string) => Promise<string>;
  log?: (message: string) => void;
  prodHosts?: readonly string[];
  /** `null` means this CLI deliberately has no production-write wrapper. */
  prodCommand?: string | null;
  logPrefix?: string;
}

/**
 * Inputs to `runAmazonIngestWithDefaults` — the shared composition
 * used by both the CLI bootstrap and the Vercel cron route. Wires
 * `resolveEnv` → `ensureUsMarketplace` → window resolution →
 * `assertProdSafety` → DAO + fetcher → `runAmazonIngest`.
 *
 * The optional seams (`resolveEnv`, `createFetchReport`, `loadDb`) exist
 * purely so tests can drive the helper without hitting Amazon APIs or a real
 * database. Production callers (CLI / cron route) leave them undefined and get
 * the real implementations.
 */
export interface RunAmazonIngestWithDefaultsInput {
  databaseUrl: string;
  target: string;
  unattended: boolean;
  isTty: boolean;
  prompt: (question: string) => Promise<string>;
  now?: Date;
  explicitWindow?: IngestWindow | null;
  pollTimeoutMs?: number | undefined;
  logger?: Pick<Console, "log" | "warn">;
  resolveEnv?: () => ResolvedSpApiEnv;
  createFetchReport?: (
    env: ResolvedSpApiEnv,
    logger: Pick<Console, "log" | "warn">,
    options?: { pollTimeoutMs?: number | undefined },
  ) => FetchUsSalesAndTrafficReport;
  createFetchAsinRows?: (
    env: ResolvedSpApiEnv,
    logger: Pick<Console, "log" | "warn">,
    options?: { pollTimeoutMs?: number | undefined },
  ) => FetchUsDailyAsinRevenueRows;
  dataKioskQueryId?: string | null;
  resumeTimedOutDataKioskQuery?: boolean;
  createFetchDataKioskSummaryRows?: (
    env: ResolvedSpApiEnv,
    logger: Pick<Console, "log" | "warn">,
    options?: { pollTimeoutMs?: number | undefined },
  ) => FetchUsDailySummaryRowsFromDataKiosk;
  compareDataKioskSummary?: boolean;
  loadDb?: () => Promise<Database>;
  /**
   * Optional pre-built DAO. When provided, the helper skips
   * `loadDb` + `createAmazonIngestDao` entirely. Tests use this to
   * inject a recording fake without standing up a real Neon client.
   */
  dao?: AmazonIngestDao;
  prodHosts?: readonly string[];
}

export class AmazonIngestError extends Error {
  readonly ingestRunId: string;
  override readonly cause: unknown;
  constructor(message: string, ingestRunId: string, cause: unknown) {
    super(message);
    this.name = "AmazonIngestError";
    this.ingestRunId = ingestRunId;
    this.cause = cause;
  }
}
