/**
 * Types for the Northbeam Data Export API client.
 *
 * Shapes here mirror what the live API returned on 2026-08-13; see
 * `docs/northbeam-ingest-runbook.md` for the recorded discovery output.
 */

export interface ResolvedNorthbeamEnv {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly dataClientId: string;
}

/** Attribution knobs that form part of a fact row's identity. */
export interface NorthbeamAttributionOptions {
  readonly model: string;
  readonly windowDays: number;
  readonly accountingMode: "cash" | "accrual";
}

export interface NorthbeamExportRequest {
  readonly since: string;
  readonly until: string;
  readonly attribution: NorthbeamAttributionOptions;
  readonly metricIds: readonly string[];
}

export interface NorthbeamRuntime {
  readonly fetch: (
    input: URL | string,
    init?: RequestInit,
  ) => Promise<Response>;
  readonly sleep: (ms: number) => Promise<void>;
  readonly now?: () => number;
}

export interface NorthbeamRequestOptions {
  readonly runtime?: NorthbeamRuntime;
  readonly deadlineAtMs?: number;
  /** Overrides the 1s courtesy interval between result polls. */
  readonly pollIntervalMs?: number;
  readonly maxPolls?: number;
  readonly onPoll?: (event: NorthbeamPollEvent) => void;
}

export interface NorthbeamPollEvent {
  readonly exportId: string;
  readonly attempt: number;
  readonly status: string;
}

export interface NorthbeamExportResult {
  readonly exportId: string;
  /**
   * One pre-signed GCS URL per CSV shard. Northbeam splits large exports, so
   * every entry must be downloaded — reading only the first silently drops
   * rows. The signatures expire an hour after the export finishes.
   */
  readonly downloadUrls: readonly string[];
}
