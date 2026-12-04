import { z } from "zod";
import type {
  AmazonRequestOptions,
  AmazonRequestRuntime,
  AmazonRetryEvent,
} from "./amazon-request-layer.types";

export type {
  AmazonRequestOptions,
  AmazonRequestRuntime,
  AmazonRetryEvent,
} from "./amazon-request-layer.types";

const LWA_TOKEN_ENDPOINT = "https://api.amazon.com/auth/o2/token";
const TOKEN_REFRESH_SKEW_MS = 60_000;
const RETRY_MAX_DELAY_MS = 90_000;

export type AmazonRetryClass =
  "retry-throttle" | "retry-transient" | "retry-network" | "fail";

const lwaTokenResponseSchema = z.object({
  access_token: z.string().min(1),
  token_type: z.string(),
  expires_in: z.number(),
});

export const DEFAULT_AMAZON_REQUEST_RUNTIME: AmazonRequestRuntime = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  randomJitterMs: () => Math.floor(Math.random() * 1_000),
};

export interface LwaCredentials {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}

export interface CachedLwaToken {
  accessToken: string;
  expiresAt: number;
}

export interface LwaTokenCache {
  read: () => CachedLwaToken | null;
  write: (token: CachedLwaToken) => void;
  reset: () => void;
}

export interface FetchLwaAccessTokenInput {
  credentials: LwaCredentials;
  cache: LwaTokenCache;
  createError: (message: string) => Error;
  failureMessage: (status: number, json: unknown) => string;
  invalidShapeMessage: (message: string) => string;
}

export class AmazonLwaTokenError extends Error {
  constructor(message: string, name: string) {
    super(message);
    this.name = name;
  }
}

export async function fetchLwaAccessToken(
  input: FetchLwaAccessTokenInput,
): Promise<string> {
  const now = Date.now();
  const cachedToken = input.cache.read();
  if (
    cachedToken !== null &&
    cachedToken.expiresAt > now + TOKEN_REFRESH_SKEW_MS
  ) {
    return cachedToken.accessToken;
  }

  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: input.credentials.refreshToken,
    client_id: input.credentials.clientId,
    client_secret: input.credentials.clientSecret,
  });
  const response = await fetch(LWA_TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  const json: unknown = await response.json();
  if (!response.ok) {
    throw input.createError(input.failureMessage(response.status, json));
  }

  const parsed = lwaTokenResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw input.createError(input.invalidShapeMessage(parsed.error.message));
  }

  const token = {
    accessToken: parsed.data.access_token,
    expiresAt: now + parsed.data.expires_in * 1_000,
  };
  input.cache.write(token);
  return token.accessToken;
}

export function createLwaTokenCache(): LwaTokenCache {
  let cachedToken: CachedLwaToken | null = null;
  return {
    read: () => cachedToken,
    write: (token: CachedLwaToken) => {
      cachedToken = token;
    },
    reset: () => {
      cachedToken = null;
    },
  };
}

export class AmazonHttpError extends Error {
  readonly status: number;
  readonly code: string | undefined;
  readonly retryAfterHeader: string | null;
  readonly rateLimitHeader: string | null;
  readonly requestId: string | null;

  constructor(input: {
    message: string;
    name: string;
    status: number;
    code: string | undefined;
    retryAfterHeader?: string | null | undefined;
    rateLimitHeader?: string | null | undefined;
    requestId?: string | null | undefined;
  }) {
    super(input.message);
    this.name = input.name;
    this.status = input.status;
    this.code = input.code;
    this.retryAfterHeader = input.retryAfterHeader ?? null;
    this.rateLimitHeader = input.rateLimitHeader ?? null;
    this.requestId = input.requestId ?? null;
  }
}

export interface AmazonRequestContext {
  baseUrl: string;
  getAccessToken: () => Promise<string>;
  buildHeaders: (
    accessToken: string,
    hasBody: boolean,
  ) => Record<string, string>;
  parseError: (input: {
    status: number;
    text: string;
    json: unknown;
    headers: Headers;
  }) => AmazonHttpError;
  classifyHttpError: (error: AmazonHttpError) => AmazonRetryClass;
  defaultDelayMs: (input: {
    retryClass: AmazonRetryClass;
    method: "GET" | "POST";
    path: string;
  }) => number;
  maxAttempts: (retryClass: AmazonRetryClass) => number;
}

export async function amazonRequest(
  context: AmazonRequestContext,
  method: "GET" | "POST",
  path: string,
  options: AmazonRequestOptions = {},
): Promise<unknown> {
  const runtime = options.runtime ?? DEFAULT_AMAZON_REQUEST_RUNTIME;
  let lastError: AmazonHttpError | null = null;
  let attempt = 0;

  while (true) {
    attempt += 1;
    try {
      return await amazonRequestOnce(context, method, path, options);
    } catch (error: unknown) {
      if (error instanceof AmazonHttpError) {
        const retryClass = context.classifyHttpError(error);
        const maxAttempts = context.maxAttempts(retryClass);

        if (retryClass === "fail" || attempt > maxAttempts) {
          throw lastError ?? error;
        }

        lastError = lastError ?? error;
        const delayMs =
          parseRetryAfter(
            error.retryAfterHeader,
            context.defaultDelayMs({ retryClass, method, path }),
          ) + runtime.randomJitterMs();

        emitRetry(options.onRetry, {
          attempt,
          maxAttempts,
          delayMs,
          status: error.status,
          retryAfterHeader: error.retryAfterHeader,
          rateLimitHeader: error.rateLimitHeader,
          path,
          requestId: error.requestId,
        });

        await runtime.sleep(delayMs);
        continue;
      }

      if (isNetworkError(error)) {
        const retryClass: AmazonRetryClass = "retry-network";
        const maxAttempts = context.maxAttempts(retryClass);
        if (attempt > maxAttempts) {
          throw error;
        }

        const delayMs =
          context.defaultDelayMs({ retryClass, method, path }) +
          runtime.randomJitterMs();

        emitRetry(options.onRetry, {
          attempt,
          maxAttempts,
          delayMs,
          status: "network",
          retryAfterHeader: null,
          rateLimitHeader: null,
          path,
          requestId: null,
        });

        await runtime.sleep(delayMs);
        continue;
      }

      throw error;
    }
  }
}

async function amazonRequestOnce(
  context: AmazonRequestContext,
  method: "GET" | "POST",
  path: string,
  options: AmazonRequestOptions,
): Promise<unknown> {
  const accessToken = await context.getAccessToken();
  const url = new URL(`${context.baseUrl}${path}`);
  if (options.query !== undefined) {
    for (const [key, value] of Object.entries(options.query)) {
      url.searchParams.set(key, value);
    }
  }

  const init: RequestInit = {
    method,
    headers: context.buildHeaders(accessToken, options.body !== undefined),
  };
  if (options.body !== undefined) {
    init.body = JSON.stringify(options.body);
  }

  const response = await fetch(url.toString(), init);
  const text = await response.text();
  const json: unknown = text.length > 0 ? safeJsonParse(text) : null;
  if (!response.ok) {
    throw context.parseError({
      status: response.status,
      text,
      json,
      headers: response.headers,
    });
  }
  return json;
}

function emitRetry(
  onRetry: ((event: AmazonRetryEvent) => void) | undefined,
  event: AmazonRetryEvent,
): void {
  if (onRetry !== undefined) {
    onRetry(event);
  }
}

function parseRetryAfter(
  headerValue: string | null,
  fallbackMs: number,
): number {
  if (headerValue === null) return Math.min(fallbackMs, RETRY_MAX_DELAY_MS);
  const asSeconds = Number.parseInt(headerValue, 10);
  if (!Number.isNaN(asSeconds) && asSeconds >= 0) {
    return Math.min(asSeconds * 1_000, RETRY_MAX_DELAY_MS);
  }
  const asDate = Date.parse(headerValue);
  if (!Number.isNaN(asDate)) {
    const deltaMs = Math.max(0, asDate - Date.now());
    return Math.min(deltaMs, RETRY_MAX_DELAY_MS);
  }
  return Math.min(fallbackMs, RETRY_MAX_DELAY_MS);
}

function isNetworkError(error: unknown): boolean {
  if (error instanceof TypeError) return true;
  if (error instanceof Error && error.name === "AbortError") return true;
  if (isErrorWithCode(error) && error.code === "ECONNRESET") return true;
  return false;
}

function isErrorWithCode(value: unknown): value is Error & { code: string } {
  return (
    value instanceof Error && "code" in value && typeof value.code === "string"
  );
}

function safeJsonParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
