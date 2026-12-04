/**
 * Meta Marketing API client (campaign-level insights).
 *
 * Network-only — no DB imports. Same retry/throttle shape as
 * `attribution-client.server.ts`, but Meta lives at `graph.facebook.com`,
 * uses a long-lived system-user token (no refresh flow), and paginates
 * via `paging.next` URLs returned in the body.
 *
 * Auth model: `Authorization: Bearer ${META_ACCESS_TOKEN}`. The production
 * system-user token is manually managed and non-expiring; if Meta revokes it
 * or permissions change, Meta returns 401/190 and the request fails loudly.
 */

import { z } from "zod";
import type {
  FetchInsightsInput,
  MetaAdCreative,
  MetaAdInsightsRow,
  MetaBusinessUseCaseUsage,
  MetaBusinessUseCaseUsageEntry,
  MetaCallOptions,
  MetaInsightsRow,
  MetaRequestOptions,
  MetaRetryEvent,
  MetaRuntime,
  MetaTokenDebugStatus,
  ResolvedMetaEnv,
  ResolvedMetaTokenDebugEnv,
} from "./meta-marketing-client.types";

export type {
  FetchInsightsInput,
  MetaAdInsightsRow,
  MetaAdCreative,
  MetaCallOptions,
  MetaInsightsRow,
  MetaRetryEvent,
  MetaRuntime,
  MetaTokenDebugStatus,
  ResolvedMetaEnv,
  ResolvedMetaTokenDebugEnv,
} from "./meta-marketing-client.types";

const DEFAULT_BASE_URL = "https://graph.facebook.com";
const DEFAULT_API_VERSION = "v23.0";
const INSIGHTS_FIELDS =
  "campaign_id,campaign_name,spend,impressions,clicks,date_start,account_currency";
const AD_INSIGHTS_FIELDS =
  "ad_id,ad_name,adset_id,adset_name,campaign_id,campaign_name,spend,impressions,clicks,date_start,date_stop,account_currency";
const AD_CREATIVE_FIELDS =
  "id,name,object_story_spec,asset_feed_spec,template_url,object_url,url_tags";

const RETRY_MAX_DELAY_MS = 90_000;
const RETRY_MAX_THROTTLE = 3;
const RETRY_MAX_TRANSIENT = 2;
const RETRY_MAX_NETWORK = 2;
const THROTTLE_DEFAULT_DELAY_MS = 60_000;
const TRANSIENT_DEFAULT_DELAY_MS = 5_000;
const NETWORK_DEFAULT_DELAY_MS = 5_000;

type RetryClass =
  "retry-throttle" | "retry-transient" | "retry-network" | "fail";

function classifyForRetry(status: number): RetryClass {
  if (status === 429) return "retry-throttle";
  if (status === 503) return "retry-transient";
  if (status === 500) return "retry-transient";
  return "fail";
}

function maxAttemptsForClass(retryClass: RetryClass): number {
  switch (retryClass) {
    case "retry-throttle":
      return RETRY_MAX_THROTTLE;
    case "retry-transient":
      return RETRY_MAX_TRANSIENT;
    case "retry-network":
      return RETRY_MAX_NETWORK;
    case "fail":
      return 0;
  }
}

function defaultDelayForClass(retryClass: RetryClass): number {
  switch (retryClass) {
    case "retry-throttle":
      return THROTTLE_DEFAULT_DELAY_MS;
    case "retry-transient":
      return TRANSIENT_DEFAULT_DELAY_MS;
    case "retry-network":
      return NETWORK_DEFAULT_DELAY_MS;
    case "fail":
      return 0;
  }
}

function parseRetryAfter(
  headerValue: string | null,
  fallbackMs: number,
): number {
  if (headerValue === null) return Math.min(fallbackMs, RETRY_MAX_DELAY_MS);
  const asSeconds: number = Number.parseInt(headerValue, 10);
  if (!Number.isNaN(asSeconds) && asSeconds >= 0) {
    return Math.min(asSeconds * 1_000, RETRY_MAX_DELAY_MS);
  }
  const asDate: number = Date.parse(headerValue);
  if (!Number.isNaN(asDate)) {
    const deltaMs: number = Math.max(0, asDate - Date.now());
    return Math.min(deltaMs, RETRY_MAX_DELAY_MS);
  }
  return Math.min(fallbackMs, RETRY_MAX_DELAY_MS);
}

const DEFAULT_RUNTIME: MetaRuntime = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((res) => setTimeout(res, ms)),
  randomJitterMs: () => Math.floor(Math.random() * 1_000),
};

const envSchema = z.object({
  META_BASE_URL: z.string().url().optional(),
  META_API_VERSION: z.string().min(1).optional(),
  META_ACCESS_TOKEN: z.string().min(1),
  META_AD_ACCOUNT_ID: z
    .string()
    .min(1)
    .refine((value: string) => value.startsWith("act_"), {
      message: "must start with 'act_' prefix",
    }),
});

const tokenDebugEnvSchema = z.object({
  META_BASE_URL: z.string().url().optional(),
  META_API_VERSION: z.string().min(1).optional(),
  META_ACCESS_TOKEN: z.string().min(1),
  META_APP_ID: z.string().min(1),
  META_APP_SECRET: z.string().min(1),
});

const insightsRowSchema = z
  .object({
    campaign_id: z.string(),
    campaign_name: z.string(),
    spend: z.string(),
    impressions: z.string().nullish(),
    clicks: z.string().nullish(),
    date_start: z.string(),
    date_stop: z.string().optional(),
    account_currency: z.string(),
  })
  .passthrough();

const adInsightsRowSchema = z
  .object({
    ad_id: z.string(),
    ad_name: z.string(),
    adset_id: z.string(),
    adset_name: z.string(),
    campaign_id: z.string(),
    campaign_name: z.string(),
    spend: z.string(),
    impressions: z.string().nullish(),
    clicks: z.string().nullish(),
    date_start: z.string(),
    date_stop: z.string().optional(),
    account_currency: z.string(),
  })
  .passthrough();

const insightsResponseSchema = z.object({
  data: z.array(insightsRowSchema),
  paging: z
    .object({
      next: z.string().optional(),
      cursors: z
        .object({
          before: z.string().optional(),
          after: z.string().optional(),
        })
        .optional(),
    })
    .optional(),
});

const adInsightsResponseSchema = z.object({
  data: z.array(adInsightsRowSchema),
  paging: z
    .object({
      next: z.string().optional(),
      cursors: z
        .object({
          before: z.string().optional(),
          after: z.string().optional(),
        })
        .optional(),
    })
    .optional(),
});

const adCreativeSchema = z
  .object({
    id: z.string(),
    name: z.string().nullish(),
  })
  .passthrough();

const adCreativesResponseSchema = z.object({
  data: z.array(adCreativeSchema),
});

const debugTokenValidResponseSchema = z.object({
  data: z.object({
    app_id: z.string(),
    application: z.string(),
    expires_at: z.number(),
    is_valid: z.literal(true),
    issued_at: z.number(),
    scopes: z.array(z.string()).default([]),
    type: z.string(),
    user_id: z.string(),
  }),
});

const debugTokenInvalidResponseSchema = z.object({
  data: z
    .object({
      app_id: z.string().optional(),
      application: z.string().optional(),
      error: z
        .object({
          message: z.string().optional(),
        })
        .optional(),
      expires_at: z.number().optional(),
      is_valid: z.literal(false),
      issued_at: z.number().optional(),
      scopes: z.array(z.string()).default([]),
      type: z.string().optional(),
      user_id: z.string().optional(),
    })
    .passthrough(),
});

const debugTokenResponseSchema = z.union([
  debugTokenValidResponseSchema,
  debugTokenInvalidResponseSchema,
]);

/**
 * Meta error envelope: `{ error: { message, type, code, ... } }`.
 */
const metaErrorSchema = z.object({
  error: z
    .object({
      message: z.string().optional(),
      type: z.string().optional(),
      code: z.number().optional(),
      error_subcode: z.number().optional(),
      fbtrace_id: z.string().optional(),
    })
    .optional(),
});

export class MetaApiError extends Error {
  readonly status: number;
  readonly code: number | undefined;
  readonly retryAfterHeader: string | null;
  readonly businessUseCaseUsage: MetaBusinessUseCaseUsage | null;
  constructor(
    message: string,
    status: number,
    code: number | undefined,
    retryAfterHeader?: string | null,
    businessUseCaseUsage?: MetaBusinessUseCaseUsage | null,
  ) {
    super(message);
    this.name = "MetaApiError";
    this.status = status;
    this.code = code;
    this.retryAfterHeader = retryAfterHeader ?? null;
    this.businessUseCaseUsage = businessUseCaseUsage ?? null;
  }
}

export function resolveMetaEnv(): ResolvedMetaEnv {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues: string = parsed.error.issues
      .map((issue: z.ZodIssue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(
      `Missing or invalid Meta Marketing env vars — ${issues}. Run via a script that loads .env.local; META_AD_ACCOUNT_ID must include the 'act_' prefix.`,
    );
  }
  const baseUrl: string = parsed.data.META_BASE_URL ?? DEFAULT_BASE_URL;
  const apiVersion: string =
    parsed.data.META_API_VERSION ?? DEFAULT_API_VERSION;
  return {
    baseUrl,
    apiVersion,
    accessToken: parsed.data.META_ACCESS_TOKEN,
    adAccountId: parsed.data.META_AD_ACCOUNT_ID,
  };
}

export function resolveMetaTokenDebugEnv(): ResolvedMetaTokenDebugEnv {
  const parsed = tokenDebugEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues: string = parsed.error.issues
      .map((issue: z.ZodIssue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(
      `Missing or invalid Meta token health env vars — ${issues}. META_ACCESS_TOKEN, META_APP_ID, and META_APP_SECRET are required to check a system-user token. Locally, run via \`bws run -- pnpm meta:token:check\`; in Vercel, configure the same values as project environment variables.`,
    );
  }
  const baseUrl: string = parsed.data.META_BASE_URL ?? DEFAULT_BASE_URL;
  const apiVersion: string =
    parsed.data.META_API_VERSION ?? DEFAULT_API_VERSION;
  return {
    baseUrl,
    apiVersion,
    accessToken: parsed.data.META_ACCESS_TOKEN,
    appId: parsed.data.META_APP_ID,
    appSecret: parsed.data.META_APP_SECRET,
  };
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

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readStringProperty(
  value: Record<string, unknown>,
  key: string,
): string | null {
  const property: unknown = value[key];
  return typeof property === "string" ? property : null;
}

function readNumberProperty(
  value: Record<string, unknown>,
  key: string,
): number | null {
  const property: unknown = value[key];
  return typeof property === "number" && Number.isFinite(property)
    ? property
    : null;
}

function parseBusinessUseCaseUsage(
  headerValue: string | null,
): MetaBusinessUseCaseUsage | null {
  if (headerValue === null || headerValue.trim().length === 0) return null;
  const json: unknown = safeJsonParse(headerValue);
  if (!isPlainRecord(json)) {
    return { rawHeader: headerValue, entries: [] };
  }

  const entries: MetaBusinessUseCaseUsageEntry[] = [];
  for (const [businessObjectId, usageItems] of Object.entries(json)) {
    if (!Array.isArray(usageItems)) continue;
    for (const usageItem of usageItems) {
      if (!isPlainRecord(usageItem)) continue;
      const usage = usageItem;
      entries.push({
        businessObjectId,
        type: readStringProperty(usage, "type"),
        callCount: readNumberProperty(usage, "call_count"),
        totalCpuTime: readNumberProperty(usage, "total_cputime"),
        totalTime: readNumberProperty(usage, "total_time"),
        estimatedTimeToRegainAccess: readNumberProperty(
          usage,
          "estimated_time_to_regain_access",
        ),
        adsApiAccessTier: readStringProperty(usage, "ads_api_access_tier"),
      });
    }
  }

  return { rawHeader: headerValue, entries };
}

async function metaRequestOnce(
  env: ResolvedMetaEnv,
  url: string,
  options: MetaRequestOptions = {},
): Promise<unknown> {
  const target: URL = new URL(url);
  if (options.query !== undefined) {
    for (const [key, value] of Object.entries(options.query)) {
      target.searchParams.set(key, value);
    }
  }
  const headers: Record<string, string> = {
    Authorization: `Bearer ${env.accessToken}`,
  };
  const response: Response = await fetch(target.toString(), {
    method: "GET",
    headers,
  });
  const text: string = await response.text();
  const json: unknown = text.length > 0 ? safeJsonParse(text) : null;
  if (!response.ok) {
    const retryAfter: string | null = response.headers.get("retry-after");
    const businessUseCaseUsage = parseBusinessUseCaseUsage(
      response.headers.get("x-business-use-case-usage"),
    );
    const errParsed = metaErrorSchema.safeParse(json);
    const code: number | undefined =
      errParsed.success && errParsed.data.error !== undefined
        ? errParsed.data.error.code
        : undefined;
    const message: string =
      errParsed.success && errParsed.data.error?.message !== undefined
        ? errParsed.data.error.message
        : `HTTP ${response.status} — ${text.slice(0, 200)}`;
    throw new MetaApiError(
      `Meta API error: ${message} (status=${response.status}, code=${code ?? "?"})`,
      response.status,
      code,
      retryAfter,
      businessUseCaseUsage,
    );
  }
  return json;
}

async function metaRequest(
  env: ResolvedMetaEnv,
  url: string,
  options: MetaRequestOptions = {},
): Promise<unknown> {
  const runtime: MetaRuntime = options.runtime ?? DEFAULT_RUNTIME;
  const onRetry: ((event: MetaRetryEvent) => void) | undefined =
    options.onRetry;
  let lastError: MetaApiError | null = null;
  let attempt: number = 0;
  const path: string = new URL(url).pathname;

  while (true) {
    attempt += 1;
    try {
      const result: unknown = await metaRequestOnce(env, url, options);
      return result;
    } catch (error: unknown) {
      if (error instanceof MetaApiError) {
        const retryClass: RetryClass = classifyForRetry(error.status);
        const maxAttempts: number = maxAttemptsForClass(retryClass);

        if (retryClass === "fail" || attempt > maxAttempts) {
          throw lastError ?? error;
        }

        lastError = lastError ?? error;
        const fallback: number = defaultDelayForClass(retryClass);
        const baseDelay: number = parseRetryAfter(
          error.retryAfterHeader,
          fallback,
        );
        const delayMs: number = baseDelay + runtime.randomJitterMs();

        if (onRetry !== undefined) {
          const event: MetaRetryEvent = {
            attempt,
            maxAttempts,
            delayMs,
            status: error.status,
            retryAfterHeader: error.retryAfterHeader,
            businessUseCaseUsage: error.businessUseCaseUsage,
            path,
          };
          onRetry(event);
        }

        await runtime.sleep(delayMs);
        continue;
      }

      if (isNetworkError(error)) {
        const maxAttempts: number = maxAttemptsForClass("retry-network");
        if (attempt > maxAttempts) {
          throw error;
        }

        const delayMs: number =
          defaultDelayForClass("retry-network") + runtime.randomJitterMs();

        if (onRetry !== undefined) {
          const event: MetaRetryEvent = {
            attempt,
            maxAttempts,
            delayMs,
            status: "network",
            retryAfterHeader: null,
            businessUseCaseUsage: null,
            path,
          };
          onRetry(event);
        }

        await runtime.sleep(delayMs);
        continue;
      }

      throw error;
    }
  }
}

export async function debugMetaAccessToken(
  env: ResolvedMetaTokenDebugEnv,
): Promise<MetaTokenDebugStatus> {
  const target: URL = new URL(`${env.baseUrl}/${env.apiVersion}/debug_token`);
  target.searchParams.set("input_token", env.accessToken);
  target.searchParams.set("access_token", `${env.appId}|${env.appSecret}`);

  const response: Response = await fetch(target.toString(), {
    method: "GET",
  });
  const text: string = await response.text();
  const json: unknown = text.length > 0 ? safeJsonParse(text) : null;
  if (!response.ok) {
    const errParsed = metaErrorSchema.safeParse(json);
    const code: number | undefined =
      errParsed.success && errParsed.data.error !== undefined
        ? errParsed.data.error.code
        : undefined;
    const message: string =
      errParsed.success && errParsed.data.error?.message !== undefined
        ? errParsed.data.error.message
        : `HTTP ${response.status} — ${text.slice(0, 200)}`;
    throw new MetaApiError(
      `Meta token debug failed: ${message} (status=${response.status}, code=${code ?? "?"})`,
      response.status,
      code,
      response.headers.get("retry-after"),
    );
  }

  const parsed = debugTokenResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new Error(
      `Meta token debug response did not match expected shape: ${parsed.error.message}`,
    );
  }

  if (!parsed.data.data.is_valid) {
    return {
      appId: parsed.data.data.app_id ?? null,
      application: parsed.data.data.application ?? null,
      errorMessage: parsed.data.data.error?.message ?? null,
      expiresAt: parsed.data.data.expires_at ?? null,
      isValid: false,
      issuedAt: parsed.data.data.issued_at ?? null,
      scopes: parsed.data.data.scopes,
      type: parsed.data.data.type ?? null,
      userId: parsed.data.data.user_id ?? null,
    };
  }

  return {
    appId: parsed.data.data.app_id,
    application: parsed.data.data.application,
    expiresAt: parsed.data.data.expires_at,
    isValid: parsed.data.data.is_valid,
    issuedAt: parsed.data.data.issued_at,
    scopes: parsed.data.data.scopes,
    type: parsed.data.data.type,
    userId: parsed.data.data.user_id,
  };
}

/**
 * Calls `GET /{version}/act_{id}/insights` at `level=campaign,
 * time_increment=1` and paginates by following `paging.next` URLs
 * verbatim until the field is absent. The `next` URL already carries
 * the cursor + original query params, so we re-fetch it as-is.
 */
export async function fetchInsights(
  env: ResolvedMetaEnv,
  input: FetchInsightsInput,
  options: MetaCallOptions = {},
): Promise<MetaInsightsRow[]> {
  const accumulated: MetaInsightsRow[] = [];
  const firstUrl: string = `${env.baseUrl}/${env.apiVersion}/${env.adAccountId}/insights`;
  const query: Record<string, string> = {
    level: "campaign",
    time_increment: "1",
    fields: INSIGHTS_FIELDS,
    time_range: JSON.stringify({ since: input.since, until: input.until }),
    limit: "500",
  };

  let url: string = firstUrl;
  let nextOptions: MetaRequestOptions = {
    query,
    onRetry: options.onRetry,
    runtime: options.runtime,
  };

  while (true) {
    const raw: unknown = await metaRequest(env, url, nextOptions);
    const parsed = insightsResponseSchema.parse(raw);
    for (const row of parsed.data) {
      accumulated.push(row);
    }

    const next: string | undefined = parsed.paging?.next;
    if (next === undefined || next.length === 0) {
      return accumulated;
    }
    url = next;
    // `paging.next` already carries query params + access cursor; do
    // not re-apply our `query` on top of it.
    nextOptions = { onRetry: options.onRetry, runtime: options.runtime };
  }
}

/**
 * Calls `GET /{version}/act_{id}/insights` at `level=ad,
 * time_increment=1` for an explicit date window. This is the ad-grain
 * read path used by URL matching so downstream ingest can inspect each
 * spend-bearing ad's creative URLs before aggregating.
 */
export async function fetchAdInsights(
  env: ResolvedMetaEnv,
  input: FetchInsightsInput,
  options: MetaCallOptions = {},
): Promise<MetaAdInsightsRow[]> {
  const accumulated: MetaAdInsightsRow[] = [];
  const firstUrl: string = `${env.baseUrl}/${env.apiVersion}/${env.adAccountId}/insights`;
  const query: Record<string, string> = {
    level: "ad",
    time_increment: "1",
    fields: AD_INSIGHTS_FIELDS,
    time_range: JSON.stringify({ since: input.since, until: input.until }),
    limit: "500",
  };

  let url: string = firstUrl;
  let nextOptions: MetaRequestOptions = {
    query,
    onRetry: options.onRetry,
    runtime: options.runtime,
  };

  while (true) {
    const raw: unknown = await metaRequest(env, url, nextOptions);
    const parsed = adInsightsResponseSchema.parse(raw);
    for (const row of parsed.data) {
      accumulated.push(row);
    }

    const next: string | undefined = parsed.paging?.next;
    if (next === undefined || next.length === 0) {
      return accumulated;
    }
    url = next;
    nextOptions = { onRetry: options.onRetry, runtime: options.runtime };
  }
}

export async function fetchAdCreatives(
  env: ResolvedMetaEnv,
  adId: string,
  options: MetaCallOptions = {},
): Promise<MetaAdCreative[]> {
  const url: string = `${env.baseUrl}/${env.apiVersion}/${adId}/adcreatives`;
  const raw: unknown = await metaRequest(env, url, {
    query: { fields: AD_CREATIVE_FIELDS, limit: "50" },
    onRetry: options.onRetry,
    runtime: options.runtime,
  });
  const parsed = adCreativesResponseSchema.parse(raw);
  return parsed.data;
}
