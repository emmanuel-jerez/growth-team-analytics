/**
 * Public types for the Amazon Attribution → `daily_attribution_performance`
 * ingest orchestrator (`attribution-ingest.server.ts`).
 *
 * Mirrors the SP-API ingest types (`amazon-ingest.types.ts`) so the
 * two ingest paths share vocabulary (window shape, run lifecycle).
 * Kept in a sibling `.types.ts` file so the orchestrator and its test
 * (which mocks the Attribution client and DB DAO) can share the seam
 * vocabulary without either file pulling in the other's
 * implementation surface.
 */

import type { Database } from "../db";
import type {
  AttributionReportRow,
  AttributionRetryEvent,
  ResolvedAttributionEnv,
} from "./attribution-client.types";
import type { AttributionPerformanceRow } from "./attribution-transform.types";
import type {
  AssertProdSafetyInput,
  IngestWindow,
} from "./amazon-ingest.types";
import type { IngestSource } from "./ingest.types";
import type {
  CommitIngestRunFailureInput,
  StartIngestRunInput,
} from "./ingest-lifecycle.types";

export const ATTRIBUTION_SOURCE: IngestSource = "amazon_attribution";

export type FetchAttributionReport = (
  window: IngestWindow,
) => Promise<AttributionReportRow[]>;

export type { StartIngestRunInput };

export interface CommitAttributionSuccessInput {
  runId: string;
  rows: AttributionPerformanceRow[];
  sourceAsOf: string | undefined;
}

export type { CommitIngestRunFailureInput };

/**
 * Database access object used by the orchestrator. The default
 * implementation in `attribution-ingest.server.ts` wraps the row
 * upserts + `ingest_runs` finalize in a single Neon HTTP batch
 * (server-side transaction). Tests inject a fake DAO and assert
 * the call shape.
 *
 * `startRun` is intentionally _outside_ the success/failure pair so
 * the `ingest_runs` row exists on disk even when the report fetch
 * itself fails — i.e. there is always an audit trail for an
 * attempted run.
 */
export interface AttributionIngestDao {
  startRun: (input: StartIngestRunInput) => Promise<{ id: string }>;
  commitSuccess: (
    input: CommitAttributionSuccessInput,
  ) => Promise<{ rowsWritten: number }>;
  commitFailure: (input: CommitIngestRunFailureInput) => Promise<void>;
}

export interface RunAttributionIngestInput {
  window: IngestWindow;
  fetchReport: FetchAttributionReport;
  dao: AttributionIngestDao;
  logger?: Pick<Console, "log" | "warn">;
}

export interface RunAttributionIngestResult {
  ingestRunId: string;
  status: "succeeded" | "failed";
  rowsWritten: number;
  droppedUnstructured: number;
  /**
   * Count of API rows the orchestrator dropped because `publisher`
   * was null/undefined/empty. The Attribution API returns these for
   * untagged traffic; they can't be persisted because
   * `(date, ad_group_id, publisher)` is the PK of
   * `daily_attribution_performance`.
   */
  droppedNullPublisher: number;
  window: IngestWindow;
}

export class AttributionIngestError extends Error {
  readonly ingestRunId: string;
  override readonly cause: unknown;
  constructor(message: string, ingestRunId: string, cause: unknown) {
    super(message);
    this.name = "AttributionIngestError";
    this.ingestRunId = ingestRunId;
    this.cause = cause;
  }
}

/**
 * Inputs to `runAttributionIngestWithDefaults` — shared composition
 * used by the CLI bootstrap and any future cron route. Wires
 * `resolveAttributionEnv` → window resolution → `assertProdSafety` →
 * DAO + fetcher → `runAttributionIngest`.
 *
 * The optional seams (`resolveEnv`, `createFetchReport`, `loadDb`)
 * exist purely so tests can drive the helper without hitting the
 * Attribution API or a real database.
 */
export interface RunAttributionIngestWithDefaultsInput {
  databaseUrl: string;
  target: string;
  unattended: boolean;
  isTty: boolean;
  prompt: (question: string) => Promise<string>;
  now?: Date;
  explicitWindow?: IngestWindow | null;
  logger?: Pick<Console, "log" | "warn">;
  resolveEnv?: () => ResolvedAttributionEnv;
  createFetchReport?: (
    env: ResolvedAttributionEnv,
    logger: Pick<Console, "log" | "warn">,
  ) => FetchAttributionReport;
  loadDb?: () => Promise<Database>;
  dao?: AttributionIngestDao;
  prodHosts?: readonly string[];
  /** Forwarded to the Attribution client for retry-event logging. */
  onRetry?: (event: AttributionRetryEvent) => void;
}

export type { AssertProdSafetyInput };
