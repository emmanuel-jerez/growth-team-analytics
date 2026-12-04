/**
 * Shared request/retry types for Amazon LWA-backed ingest clients.
 */

export interface AmazonRetryEvent {
  attempt: number;
  maxAttempts: number;
  delayMs: number;
  status: number | "network";
  retryAfterHeader: string | null;
  rateLimitHeader: string | null;
  path: string;
  requestId: string | null;
}

export interface AmazonRequestRuntime {
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  randomJitterMs: () => number;
}

export interface AmazonRequestOptions {
  body?: unknown | undefined;
  query?: Record<string, string> | undefined;
  onRetry?: ((event: AmazonRetryEvent) => void) | undefined;
  runtime?: AmazonRequestRuntime | undefined;
}
