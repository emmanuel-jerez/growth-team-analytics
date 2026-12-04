/**
 * Amazon Attribution API client.
 *
 * Network-only — no DB imports. Same retry/throttle shape as
 * `amazon-spapi-client.server.ts`, but Attribution lives at a
 * different host (`advertising-api.amazon.com`), uses a different LWA
 * app, and requires two extra headers on every call:
 *
 *   - `Amazon-Advertising-API-ClientId`: the Ads LWA client ID
 *   - `Amazon-Advertising-API-Scope`: the advertising profile ID
 *
 * Auth model: LWA refresh-token. Wire-format gotchas: every metric
 * value is returned as a string (including decimals); responses are
 * single-page despite `count: 5000`.
 */

import { z } from "zod";
import {
  AmazonHttpError,
  amazonRequest,
  createLwaTokenCache,
  fetchLwaAccessToken,
} from "./amazon-request-layer.server";
import type {
  AttributionAdvertiser,
  AttributionRequestOptions,
  AttributionReportRow,
  AttributionCallOptions,
  FetchAttributionReportInput,
  ResolvedAttributionEnv,
} from "./attribution-client.types";

export type {
  AttributionRetryEvent,
  AttributionRuntime,
  AttributionCallOptions,
  AttributionReportRow,
  FetchAttributionReportInput,
  ResolvedAttributionEnv,
} from "./attribution-client.types";

const DEFAULT_BASE_URL = "https://advertising-api.amazon.com";

/**
 * US seller profile for Beauty Co. Ingest is restricted to this single
 * profile — Canada and any other profile are explicitly out of scope.
 * Pinned as a Zod literal so a misconfigured env (e.g. a Canada
 * profile, or a typo) fails fast at env-resolution time rather than
 * silently ingesting the wrong account.
 */
export const US_PROFILE_ID = "2923890892108124";

const PAGE_COUNT = 5000;
const RETRY_MAX_THROTTLE = 3;
const RETRY_MAX_TRANSIENT = 2;
const RETRY_MAX_NETWORK = 2;
const THROTTLE_DEFAULT_DELAY_MS = 60_000;
const TRANSIENT_DEFAULT_DELAY_MS = 5_000;
const NETWORK_DEFAULT_DELAY_MS = 5_000;

type RetryClass =
  "retry-throttle" | "retry-transient" | "retry-network" | "fail";

function classifyForRetry(
  status: number,
  code: string | undefined,
): RetryClass {
  if (status === 429) return "retry-throttle";
  if (status === 503) return "retry-transient";
  if (status === 500 && (code === undefined || code === "ServerError")) {
    return "retry-transient";
  }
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

const envSchema = z.object({
  AMAZON_ADS_BASE_URL: z.string().url().optional(),
  AMAZON_ADS_CLIENT_ID: z.string().min(1),
  AMAZON_ADS_CLIENT_SECRET: z.string().min(1),
  AMAZON_ADS_REFRESH_TOKEN: z.string().min(1),
  AMAZON_ADS_PROFILE_ID: z.literal(US_PROFILE_ID),
});

const attributionReportEntrySchema = z
  .object({
    date: z.string(),
    campaignId: z.string(),
    adGroupId: z.string().nullish(),
    creativeId: z.string().nullish(),
    publisher: z.string().nullish(),
    advertiserName: z.string().nullish(),
  })
  .passthrough();

const attributionReportResponseSchema = z.object({
  reports: z.array(attributionReportEntrySchema),
  size: z.number().optional(),
  cursorId: z.string().nullish(),
});

const attributionAdvertisersResponseSchema = z.object({
  advertisers: z.array(
    z.object({
      advertiserId: z.string(),
      name: z.string().optional(),
    }),
  ),
});

const attributionErrorSchema = z.object({
  code: z.string().optional(),
  message: z.string().optional(),
  details: z.string().optional(),
});

export class AttributionApiError extends AmazonHttpError {
  constructor(
    message: string,
    status: number,
    code: string | undefined,
    retryAfterHeader?: string | null,
  ) {
    super({
      message,
      name: "AttributionApiError",
      status,
      code,
      retryAfterHeader,
    });
  }
}

export class AttributionLwaTokenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AttributionLwaTokenError";
  }
}

export function resolveAttributionEnv(): ResolvedAttributionEnv {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues: string = parsed.error.issues
      .map((issue: z.ZodIssue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(
      `Missing or invalid Amazon Ads env vars — ${issues}. Run via a script that loads .env.local; AMAZON_ADS_PROFILE_ID is pinned to the US seller profile (${US_PROFILE_ID}).`,
    );
  }
  const baseUrl: string = parsed.data.AMAZON_ADS_BASE_URL ?? DEFAULT_BASE_URL;
  return {
    baseUrl,
    clientId: parsed.data.AMAZON_ADS_CLIENT_ID,
    clientSecret: parsed.data.AMAZON_ADS_CLIENT_SECRET,
    refreshToken: parsed.data.AMAZON_ADS_REFRESH_TOKEN,
    profileId: parsed.data.AMAZON_ADS_PROFILE_ID,
  };
}

const tokenCache = createLwaTokenCache();

/**
 * Test seam: clear the in-memory LWA token cache. Production callers
 * never need this; tests use it to isolate cases. Distinct from the
 * SP-API token cache — Attribution uses a different LWA app.
 */
export function __resetAttributionTokenCacheForTests(): void {
  tokenCache.reset();
}

export async function fetchAttributionAccessToken(
  env: ResolvedAttributionEnv,
): Promise<string> {
  return fetchLwaAccessToken({
    credentials: env,
    cache: tokenCache,
    createError: (message) => new AttributionLwaTokenError(message),
    failureMessage: (status, json) =>
      `Ads LWA token exchange failed: HTTP ${status} — ${JSON.stringify(json)}. Note: a refresh token from a different LWA app than the configured client returns 500 ServerError, not 400.`,
    invalidShapeMessage: (message) =>
      `Ads LWA token response did not match expected shape: ${message}`,
  });
}

async function attributionRequest(
  env: ResolvedAttributionEnv,
  method: "GET" | "POST",
  path: string,
  options: AttributionRequestOptions = {},
): Promise<unknown> {
  return amazonRequest(
    {
      baseUrl: env.baseUrl,
      getAccessToken: () => fetchAttributionAccessToken(env),
      buildHeaders: (accessToken, hasBody) => ({
        "Amazon-Advertising-API-ClientId": env.clientId,
        "Amazon-Advertising-API-Scope": env.profileId,
        Authorization: `Bearer ${accessToken}`,
        ...(hasBody ? { "Content-Type": "application/json" } : {}),
      }),
      parseError: parseAttributionError,
      classifyHttpError: (error) => classifyForRetry(error.status, error.code),
      defaultDelayMs: ({ retryClass }) => defaultDelayForClass(retryClass),
      maxAttempts: maxAttemptsForClass,
    },
    method,
    path,
    options,
  );
}

function parseAttributionError(input: {
  status: number;
  text: string;
  json: unknown;
  headers: Headers;
}): AttributionApiError {
  const retryAfter: string | null = input.headers.get("retry-after");
  const errParsed = attributionErrorSchema.safeParse(input.json);
  const code: string | undefined = errParsed.success
    ? errParsed.data.code
    : undefined;
  const message: string = errParsed.success
    ? (errParsed.data.message ?? `HTTP ${input.status}`)
    : `HTTP ${input.status} — ${input.text.slice(0, 200)}`;
  return new AttributionApiError(
    `Attribution API error: ${message} (status=${input.status}, code=${code ?? "?"})`,
    input.status,
    code,
    retryAfter,
  );
}

/**
 * Calls `POST /attribution/report` and paginates until the API
 * returns no further `cursorId`. Spike showed a 1636-row response
 * coming back in a single page despite `count: 5000`, so the
 * termination condition is "empty/missing `cursorId`" — not page
 * size.
 */
export async function fetchAttributionReport(
  env: ResolvedAttributionEnv,
  input: FetchAttributionReportInput,
  options: AttributionCallOptions = {},
): Promise<AttributionReportRow[]> {
  const path: string = "/attribution/report";
  const accumulated: AttributionReportRow[] = [];
  const seenCursors: Set<string> = new Set();
  let cursorId: string = "";

  while (true) {
    const requestBody: Record<string, unknown> = {
      reportType: input.reportType,
      startDate: input.startDate,
      endDate: input.endDate,
      metrics: input.metrics,
      count: PAGE_COUNT,
      cursorId,
    };
    if (input.groupBy !== undefined) {
      requestBody["groupBy"] = input.groupBy;
    }
    if (input.advertiserIds !== undefined) {
      requestBody["advertiserIds"] = input.advertiserIds;
    }

    const raw: unknown = await attributionRequest(env, "POST", path, {
      body: requestBody,
      onRetry: options.onRetry,
      runtime: options.runtime,
    });
    const parsed = attributionReportResponseSchema.parse(raw);
    for (const row of parsed.reports) {
      accumulated.push(row);
    }

    const nextCursor: string | null | undefined = parsed.cursorId;
    if (
      nextCursor === undefined ||
      nextCursor === null ||
      nextCursor.length === 0
    ) {
      return accumulated;
    }
    if (seenCursors.has(nextCursor)) {
      throw new Error(
        `Attribution report pagination repeated cursorId after ${accumulated.length} rows.`,
      );
    }
    seenCursors.add(nextCursor);
    cursorId = nextCursor;
  }
}

export async function fetchAttributionAdvertisers(
  env: ResolvedAttributionEnv,
  options: AttributionCallOptions = {},
): Promise<AttributionAdvertiser[]> {
  const raw: unknown = await attributionRequest(
    env,
    "GET",
    "/attribution/advertisers",
    { onRetry: options.onRetry, runtime: options.runtime },
  );
  const parsed = attributionAdvertisersResponseSchema.parse(raw);
  return parsed.advertisers;
}
