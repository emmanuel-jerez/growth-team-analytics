/**
 * Public types for the SP-API client retry/throttle layer.
 *
 * Kept in a sibling `.types.ts` file so the client, its tests, and
 * callers (ingest orchestrator, explore script) can share the retry
 * callback shape without pulling the client's implementation surface.
 */

/**
 * Event emitted on each retry attempt. Callers (CLI, orchestrator)
 * use this to log visibility into throttle waits.
 */
export interface SpApiRetryEvent extends AmazonRetryEvent {
  /** 1-based attempt number about to execute (i.e. 1 = first retry). */
  attempt: number;
  /** Total allowed retries for this error class. */
  maxAttempts: number;
  /** Milliseconds we will sleep before the retry fires. */
  delayMs: number;
  /** HTTP status that triggered the retry, or `"network"` for fetch failures. */
  status: number | "network";
  /** Raw `Retry-After` header value if present, else `null`. */
  retryAfterHeader: string | null;
  /** SP-API endpoint path (e.g. `/reports/2021-06-30/reports`). */
  path: string;
  /** `x-amzn-requestid` from the failed response, if available. */
  requestId: string | null;
}

/**
 * Injectable runtime dependencies for the SP-API client. Allows tests
 * to control time, sleep, and jitter deterministically.
 */
export interface SpApiRuntime extends AmazonRequestRuntime {
  /** Returns current epoch milliseconds (like `Date.now()`). */
  now: () => number;
  /** Async sleep for the given milliseconds. */
  sleep: (ms: number) => Promise<void>;
  /** Returns a random jitter value in `[0, 1000)` ms. */
  randomJitterMs: () => number;
}

/**
 * Options accepted by `spApiRequest` and threaded through public
 * helpers.
 */
export interface SpApiRequestOptions extends AmazonRequestOptions {
  onRetry?: ((event: SpApiRetryEvent) => void) | undefined;
  runtime?: SpApiRuntime | undefined;
  pollTimeoutMs?: number | undefined;
}
import type {
  AmazonRequestOptions,
  AmazonRequestRuntime,
  AmazonRetryEvent,
} from "./amazon-request-layer.types";
