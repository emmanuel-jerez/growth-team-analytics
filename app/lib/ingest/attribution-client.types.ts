/**
 * Public types for the Amazon Attribution API client retry/throttle
 * layer. Mirrors the SP-API client's `.types.ts` shape so callers can
 * thread retry callbacks and a fake runtime without pulling the
 * client's implementation surface.
 */

export interface ResolvedAttributionEnv {
  baseUrl: string;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  profileId: string;
}

export interface AttributionRetryEvent extends AmazonRetryEvent {
  /** 1-based attempt number that just failed and is about to be retried. */
  attempt: number;
  /** Total allowed retries for this error class. */
  maxAttempts: number;
  /** Milliseconds we will sleep before the retry fires. */
  delayMs: number;
  /** HTTP status that triggered the retry, or `"network"` for fetch failures. */
  status: number | "network";
  /** Raw `Retry-After` header value if present, else `null`. */
  retryAfterHeader: string | null;
  /** Attribution endpoint path (e.g. `/attribution/report`). */
  path: string;
}

export type AttributionRuntime = AmazonRequestRuntime;

export interface AttributionRequestOptions extends AmazonRequestOptions {
  onRetry?: ((event: AttributionRetryEvent) => void) | undefined;
  runtime?: AttributionRuntime | undefined;
}

export interface AttributionCallOptions {
  onRetry?: ((event: AttributionRetryEvent) => void) | undefined;
  runtime?: AttributionRuntime | undefined;
}

export interface FetchAttributionReportInput {
  reportType: "PERFORMANCE" | "PRODUCTS";
  groupBy?: "CAMPAIGN" | "ADGROUP" | "CREATIVE";
  /** YYYYMMDD. */
  startDate: string;
  /** YYYYMMDD. */
  endDate: string;
  /** Comma-delimited metric list. */
  metrics: string;
  advertiserIds?: string;
}

/**
 * Single row from `POST /attribution/report`. Spike confirmed metric
 * values come back as strings (including decimals like `"39.99"`); the
 * transform layer handles parsing. `.passthrough()` on the schema
 * preserves them.
 */
export interface AttributionReportRow {
  date: string;
  campaignId: string;
  adGroupId?: string | null | undefined;
  creativeId?: string | null | undefined;
  publisher?: string | null | undefined;
  advertiserName?: string | null | undefined;
  [metric: string]: unknown;
}

export interface AttributionAdvertiser {
  advertiserId: string;
  name?: string | undefined;
}
import type {
  AmazonRequestOptions,
  AmazonRequestRuntime,
  AmazonRetryEvent,
} from "./amazon-request-layer.types";
