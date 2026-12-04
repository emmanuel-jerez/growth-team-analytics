/**
 * Public types for the Meta Marketing API client retry/throttle layer.
 * Mirrors `attribution-client.types.ts` so callers can thread retry
 * callbacks and a fake runtime without pulling the client's
 * implementation surface.
 */

export interface ResolvedMetaEnv {
  baseUrl: string;
  apiVersion: string;
  accessToken: string;
  adAccountId: string;
}

export interface ResolvedMetaTokenDebugEnv {
  baseUrl: string;
  apiVersion: string;
  accessToken: string;
  appId: string;
  appSecret: string;
}

export interface MetaTokenDebugValidStatus {
  appId: string;
  application: string;
  expiresAt: number;
  isValid: true;
  issuedAt: number;
  scopes: string[];
  type: string;
  userId: string;
}

export interface MetaTokenDebugInvalidStatus {
  appId: string | null;
  application: string | null;
  errorMessage: string | null;
  expiresAt: number | null;
  isValid: false;
  issuedAt: number | null;
  scopes: string[];
  type: string | null;
  userId: string | null;
}

export type MetaTokenDebugStatus =
  MetaTokenDebugValidStatus | MetaTokenDebugInvalidStatus;

export interface MetaRetryEvent {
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
  /** Parsed `X-Business-Use-Case-Usage` response header, when Meta includes it. */
  businessUseCaseUsage: MetaBusinessUseCaseUsage | null;
  /** Meta endpoint path (e.g. `/act_xxx/insights`). */
  path: string;
}

export interface MetaBusinessUseCaseUsageEntry {
  businessObjectId: string;
  type: string | null;
  callCount: number | null;
  totalCpuTime: number | null;
  totalTime: number | null;
  estimatedTimeToRegainAccess: number | null;
  adsApiAccessTier: string | null;
}

export interface MetaBusinessUseCaseUsage {
  rawHeader: string;
  entries: MetaBusinessUseCaseUsageEntry[];
}

export interface MetaRuntime {
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  randomJitterMs: () => number;
}

export interface MetaRequestOptions {
  query?: Record<string, string> | undefined;
  onRetry?: ((event: MetaRetryEvent) => void) | undefined;
  runtime?: MetaRuntime | undefined;
}

export interface MetaCallOptions {
  onRetry?: ((event: MetaRetryEvent) => void) | undefined;
  runtime?: MetaRuntime | undefined;
}

export interface FetchInsightsInput {
  /** YYYY-MM-DD. */
  since: string;
  /** YYYY-MM-DD. */
  until: string;
}

/**
 * Single campaign-day insights row from Meta's `/insights` endpoint at
 * `level=campaign&time_increment=1`. Wire format gotchas: numeric
 * metrics come back as strings (e.g. `"42.50"`); the transform layer
 * handles parsing. Unknown fields pass through.
 */
export interface MetaInsightsRow {
  campaign_id: string;
  campaign_name: string;
  spend: string;
  impressions?: string | null | undefined;
  clicks?: string | null | undefined;
  date_start: string;
  date_stop?: string | undefined;
  account_currency: string;
  [extra: string]: unknown;
}

/**
 * Single ad-day insights row from Meta's `/insights` endpoint at
 * `level=ad&time_increment=1`. Numeric metrics come back as strings.
 * Unknown fields pass through.
 */
export interface MetaAdInsightsRow {
  ad_id: string;
  ad_name: string;
  adset_id: string;
  adset_name: string;
  campaign_id: string;
  campaign_name: string;
  spend: string;
  impressions?: string | null | undefined;
  clicks?: string | null | undefined;
  date_start: string;
  date_stop?: string | undefined;
  account_currency: string;
  [extra: string]: unknown;
}

export interface MetaAdCreative {
  id: string;
  name?: string | null | undefined;
  [extra: string]: unknown;
}
