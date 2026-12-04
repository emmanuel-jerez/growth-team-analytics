/**
 * Shared SP-API client for the Amazon ingest path.
 *
 * Owns the token exchange, request signer, report request/poll, and
 * document download so every caller (today the ingest orchestrator
 * `amazon-ingest.server.ts`, which writes `daily_summary`) shares one
 * copy of the wire-format details. It was extracted from the original
 * read-only exploration spike, which has since been removed.
 *
 * No DB imports. Network only. Auth model is LWA refresh-token; the
 * human-side credential setup lives in `docs/secrets.md`.
 */

import { gunzipSync } from "node:zlib";
import { z } from "zod";
import {
  AmazonHttpError,
  amazonRequest,
  createLwaTokenCache,
  DEFAULT_AMAZON_REQUEST_RUNTIME,
  fetchLwaAccessToken,
} from "./amazon-request-layer.server";
import type {
  SpApiRequestOptions,
  SpApiRetryEvent,
  SpApiRuntime,
} from "./amazon-spapi-client.types";

export type {
  SpApiRetryEvent,
  SpApiRuntime,
} from "./amazon-spapi-client.types";

const REGION_HOSTS: Record<"na" | "eu" | "fe", string> = {
  na: "https://sellingpartnerapi-na.amazon.com",
  eu: "https://sellingpartnerapi-eu.amazon.com",
  fe: "https://sellingpartnerapi-fe.amazon.com",
};

/**
 * Map between Amazon's stable per-storefront marketplace IDs and our
 * internal `country_code` values (lookup PK in the `countries`
 * table). Only the marketplaces we actively touch are listed; adding
 * more is one line.
 */
export const MARKETPLACE_TO_COUNTRY: Record<string, "USA" | "CAN"> = {
  ATVPDKIKX0DER: "USA",
  A2EUQ1WTGCTBG2: "CAN",
};

/**
 * Polling cadence for report status. The Sales & Traffic report
 * usually completes in 30–90s, but Amazon's queue can spike to
 * several minutes during peak hours. Bail after MAX so a developer
 * terminal does not hang forever.
 */
const POLL_INITIAL_DELAY_MS = 3_000;
const POLL_MAX_DELAY_MS = 30_000;
const POLL_BACKOFF_FACTOR = 1.5;
const DEFAULT_POLL_TIMEOUT_MS = 10 * 60 * 1_000;

const RETRY_MAX_THROTTLE = 3;
const RETRY_MAX_TRANSIENT = 2;
const RETRY_MAX_NETWORK = 2;

/**
 * Per-operation default wait (ms) when `Retry-After` is absent. Keyed
 * by path-prefix match against the SP-API endpoint.
 */
const OPERATION_RETRY_DEFAULTS: ReadonlyArray<{
  match: (method: string, path: string) => boolean;
  delayMs: number;
}> = [
  {
    match: (method, path) =>
      method === "POST" && path.startsWith("/reports/2021-06-30/reports"),
    delayMs: 60_000,
  },
  {
    match: (_method, path) => path.startsWith("/reports/2021-06-30/documents/"),
    delayMs: 60_000,
  },
  {
    match: (_method, path) =>
      path.match(/^\/reports\/2021-06-30\/reports\/[^/]+$/) !== null,
    delayMs: 2_000,
  },
  { match: () => true, delayMs: 5_000 },
];

type RetryClass =
  "retry-throttle" | "retry-transient" | "retry-network" | "fail";

function classifyForRetry(
  status: number,
  code: string | undefined,
): RetryClass {
  if (status === 429) return "retry-throttle";
  if (status === 503) return "retry-transient";
  if (status === 500 && (code === "InternalFailure" || code === undefined)) {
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

function operationDefaultDelay(method: string, path: string): number {
  for (const rule of OPERATION_RETRY_DEFAULTS) {
    if (rule.match(method, path)) return rule.delayMs;
  }
  return 5_000;
}

const DEFAULT_RUNTIME: SpApiRuntime = DEFAULT_AMAZON_REQUEST_RUNTIME;

const envSchema = z.object({
  AMAZON_SP_API_REGION: z.enum(["na", "eu", "fe"]),
  AMAZON_SP_API_BASE_URL: z.string().url().optional(),
  AMAZON_LWA_CLIENT_ID: z.string().min(1),
  AMAZON_LWA_CLIENT_SECRET: z.string().min(1),
  AMAZON_LWA_REFRESH_TOKEN: z.string().min(1),
  AMAZON_SP_API_MARKETPLACE_IDS: z
    .string()
    .min(1)
    .describe(
      "Comma-separated marketplace IDs, e.g. ATVPDKIKX0DER,A2EUQ1WTGCTBG2",
    ),
});

export interface ResolvedSpApiEnv {
  region: "na" | "eu" | "fe";
  baseUrl: string;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  marketplaceIds: string[];
}

export const marketplaceParticipationSchema = z.object({
  marketplace: z.object({
    id: z.string(),
    name: z.string().optional(),
    countryCode: z.string().optional(),
    defaultCurrencyCode: z.string().optional(),
    defaultLanguageCode: z.string().optional(),
    domainName: z.string().optional(),
  }),
  participation: z
    .object({
      isParticipating: z.boolean().optional(),
      hasSuspendedListings: z.boolean().optional(),
    })
    .optional(),
});

const marketplaceParticipationsResponseSchema = z.object({
  payload: z.array(marketplaceParticipationSchema).optional(),
});

const createReportResponseSchema = z.object({
  reportId: z.string(),
});

const reportStatusSchema = z.enum([
  "IN_QUEUE",
  "IN_PROGRESS",
  "DONE",
  "CANCELLED",
  "FATAL",
]);

const reportSchema = z.object({
  reportId: z.string(),
  reportType: z.string(),
  dataStartTime: z.string().optional(),
  dataEndTime: z.string().optional(),
  createdTime: z.string().optional(),
  processingStartTime: z.string().optional(),
  processingEndTime: z.string().optional(),
  processingStatus: reportStatusSchema,
  reportDocumentId: z.string().optional(),
  marketplaceIds: z.array(z.string()).optional(),
});

export type SpApiReport = z.infer<typeof reportSchema>;

const reportDocumentSchema = z.object({
  reportDocumentId: z.string(),
  url: z.string().url(),
  compressionAlgorithm: z.literal("GZIP").optional(),
});

const spApiErrorSchema = z.object({
  errors: z
    .array(
      z.object({
        code: z.string().optional(),
        message: z.string(),
        details: z.string().optional(),
      }),
    )
    .min(1),
});

/**
 * Loose schema for the report payload — Amazon's Sales & Traffic JSON
 * is verbose. The transform layer reads only the
 * `salesAndTrafficByDate` subset; passthrough preserves everything
 * else for downstream consumers (e.g. the spike's ASIN summary).
 */
const moneySchema = z.object({
  amount: z.number(),
  currencyCode: z.string(),
});

const salesByAsinSchema = z
  .object({
    orderedProductSales: moneySchema.optional(),
    orderedProductSalesB2B: moneySchema.optional(),
    unitsOrdered: z.number().optional(),
    unitsOrderedB2B: z.number().optional(),
    totalOrderItems: z.number().optional(),
    totalOrderItemsB2B: z.number().optional(),
  })
  .passthrough();

export const salesAndTrafficByAsinRowSchema = z
  .object({
    parentAsin: z.string().optional(),
    childAsin: z.string().optional(),
    sku: z.string().optional(),
    salesByAsin: salesByAsinSchema.optional(),
    trafficByAsin: z.unknown().optional(),
  })
  .passthrough();

export const salesAndTrafficByDateRowSchema = z
  .object({
    date: z.string(),
    salesByDate: z
      .object({
        orderedProductSales: moneySchema.optional(),
        orderedProductSalesB2B: moneySchema.optional(),
        unitsOrdered: z.number().optional(),
        unitsOrderedB2B: z.number().optional(),
        totalOrderItems: z.number().optional(),
        totalOrderItemsB2B: z.number().optional(),
      })
      .passthrough()
      .optional(),
    trafficByDate: z.unknown().optional(),
  })
  .passthrough();

export const salesAndTrafficReportSchema = z
  .object({
    reportSpecification: z.unknown().optional(),
    salesAndTrafficByDate: z.array(salesAndTrafficByDateRowSchema).optional(),
    salesAndTrafficByAsin: z.array(salesAndTrafficByAsinRowSchema).optional(),
  })
  .passthrough();

export type SalesAndTrafficReportPayload = z.infer<
  typeof salesAndTrafficReportSchema
>;

export class SpApiError extends AmazonHttpError {
  constructor(
    message: string,
    status: number,
    code: string | undefined,
    requestId?: string | null,
    retryAfterHeader?: string | null,
    rateLimitHeader?: string | null,
  ) {
    super({
      message,
      name: "SpApiError",
      status,
      code,
      requestId,
      retryAfterHeader,
      rateLimitHeader,
    });
  }
}

export class LwaTokenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LwaTokenError";
  }
}

export function resolveEnv(): ResolvedSpApiEnv {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(
      `Missing or invalid Amazon SP-API env vars — ${issues}. Run via a script that loads .env.local and injects BWS secrets (e.g. \`bws run -- pnpm amazon:ingest\`); see docs/secrets.md for the env layout.`,
    );
  }
  const marketplaceIds = parsed.data.AMAZON_SP_API_MARKETPLACE_IDS.split(",")
    .map((id) => id.trim())
    .filter((id) => id.length > 0);
  if (marketplaceIds.length === 0) {
    throw new Error(
      "AMAZON_SP_API_MARKETPLACE_IDS must contain at least one marketplace ID.",
    );
  }
  const baseUrl =
    parsed.data.AMAZON_SP_API_BASE_URL ??
    REGION_HOSTS[parsed.data.AMAZON_SP_API_REGION];
  return {
    region: parsed.data.AMAZON_SP_API_REGION,
    baseUrl,
    clientId: parsed.data.AMAZON_LWA_CLIENT_ID,
    clientSecret: parsed.data.AMAZON_LWA_CLIENT_SECRET,
    refreshToken: parsed.data.AMAZON_LWA_REFRESH_TOKEN,
    marketplaceIds,
  };
}

const tokenCache = createLwaTokenCache();

/**
 * Test seam: clear the in-memory LWA token cache. Production callers
 * should never need this; tests use it to isolate cases.
 */
export function __resetTokenCacheForTests(): void {
  tokenCache.reset();
}

export async function fetchAccessToken(env: ResolvedSpApiEnv): Promise<string> {
  return fetchLwaAccessToken({
    credentials: env,
    cache: tokenCache,
    createError: (message) => new LwaTokenError(message),
    failureMessage: (status, json) =>
      `LWA token exchange failed: HTTP ${status} — ${JSON.stringify(json)}`,
    invalidShapeMessage: (message) =>
      `LWA token response did not match expected shape: ${message}`,
  });
}

async function spApiRequest(
  env: ResolvedSpApiEnv,
  method: "GET" | "POST",
  path: string,
  options: SpApiRequestOptions = {},
): Promise<unknown> {
  return amazonRequest(
    {
      baseUrl: env.baseUrl,
      getAccessToken: () => fetchAccessToken(env),
      buildHeaders: (accessToken, hasBody) => ({
        "x-amz-access-token": accessToken,
        ...(hasBody ? { "Content-Type": "application/json" } : {}),
      }),
      parseError: parseSpApiError,
      classifyHttpError: (error) => classifyForRetry(error.status, error.code),
      defaultDelayMs: ({
        retryClass,
        method: requestMethod,
        path: requestPath,
      }) =>
        retryClass === "retry-network"
          ? Math.min(operationDefaultDelay(requestMethod, requestPath), 5_000)
          : operationDefaultDelay(requestMethod, requestPath),
      maxAttempts: maxAttemptsForClass,
    },
    method,
    path,
    options,
  );
}

function parseSpApiError(input: {
  status: number;
  text: string;
  json: unknown;
  headers: Headers;
}): SpApiError {
  const requestId = input.headers.get("x-amzn-requestid");
  const rateLimit = input.headers.get("x-amzn-ratelimit-limit");
  const retryAfter = input.headers.get("retry-after");
  const suffixParts: string[] = [];
  if (requestId !== null) {
    suffixParts.push(`requestId=${requestId}`);
  }
  if (rateLimit !== null) {
    suffixParts.push(`rateLimit=${rateLimit}`);
  }
  const suffix = suffixParts.length > 0 ? ` [${suffixParts.join(", ")}]` : "";
  const errParsed = spApiErrorSchema.safeParse(input.json);
  if (errParsed.success) {
    const first = errParsed.data.errors[0];
    if (first === undefined) {
      return new SpApiError(
        `SP-API error: HTTP ${input.status} (no error details)${suffix}`,
        input.status,
        undefined,
        requestId,
        retryAfter,
        rateLimit,
      );
    }
    return new SpApiError(
      `SP-API error: HTTP ${input.status} ${first.message} (code=${first.code ?? "?"}, details=${first.details ?? "?"})${suffix}`,
      input.status,
      first.code,
      requestId,
      retryAfter,
      rateLimit,
    );
  }
  return new SpApiError(
    `SP-API error: HTTP ${input.status} — ${input.text.slice(0, 200)}${suffix}`,
    input.status,
    undefined,
    requestId,
    retryAfter,
    rateLimit,
  );
}

export interface SpApiCallOptions {
  onRetry?: ((event: SpApiRetryEvent) => void) | undefined;
  runtime?: SpApiRuntime | undefined;
  pollTimeoutMs?: number | undefined;
}

export async function fetchMarketplaceParticipations(
  env: ResolvedSpApiEnv,
  options: SpApiCallOptions = {},
): Promise<z.infer<typeof marketplaceParticipationSchema>[]> {
  const body = await spApiRequest(
    env,
    "GET",
    "/sellers/v1/marketplaceParticipations",
    { onRetry: options.onRetry, runtime: options.runtime },
  );
  const parsed = marketplaceParticipationsResponseSchema.parse(body);
  return parsed.payload ?? [];
}

export interface CreateSalesAndTrafficReportInput {
  marketplaceId: string;
  /** Inclusive marketplace-local calendar date, `YYYY-MM-DD`. */
  since: string;
  /** Inclusive marketplace-local calendar date, `YYYY-MM-DD`. */
  until: string;
}

export async function createSalesAndTrafficReport(
  env: ResolvedSpApiEnv,
  input: CreateSalesAndTrafficReportInput,
  options: SpApiCallOptions = {},
): Promise<string> {
  const body = {
    reportType: "GET_SALES_AND_TRAFFIC_REPORT",
    dataStartTime: `${input.since}T00:00:00Z`,
    dataEndTime: `${input.until}T23:59:59Z`,
    marketplaceIds: [input.marketplaceId],
    reportOptions: {
      dateGranularity: "DAY",
      asinGranularity: "CHILD",
    },
  };
  const response = await spApiRequest(
    env,
    "POST",
    "/reports/2021-06-30/reports",
    { body, onRetry: options.onRetry, runtime: options.runtime },
  );
  const parsed = createReportResponseSchema.parse(response);
  return parsed.reportId;
}

export interface AwaitReportOptions extends SpApiCallOptions {
  /**
   * Optional logger for status pings during the poll loop. Defaults
   * to a no-op so tests stay quiet; the spike + ingest pass a real
   * `console.log`-shaped function with their own prefix.
   */
  onPoll?: (status: SpApiReport["processingStatus"], elapsedMs: number) => void;
}

export async function awaitReport(
  env: ResolvedSpApiEnv,
  reportId: string,
  options: AwaitReportOptions = {},
): Promise<SpApiReport> {
  const runtime = options.runtime ?? DEFAULT_RUNTIME;
  const startedAt = runtime.now();
  const pollTimeoutMs = options.pollTimeoutMs ?? DEFAULT_POLL_TIMEOUT_MS;
  let delay = POLL_INITIAL_DELAY_MS;
  while (true) {
    const elapsed = runtime.now() - startedAt;
    if (elapsed > pollTimeoutMs) {
      throw new Error(
        `Report ${reportId} did not finish within ${pollTimeoutMs / 1000}s. Try again later or shrink the window.`,
      );
    }
    const body = await spApiRequest(
      env,
      "GET",
      `/reports/2021-06-30/reports/${encodeURIComponent(reportId)}`,
      { onRetry: options.onRetry, runtime: options.runtime },
    );
    const report = reportSchema.parse(body);
    if (report.processingStatus === "DONE") return report;
    if (
      report.processingStatus === "CANCELLED" ||
      report.processingStatus === "FATAL"
    ) {
      throw new Error(
        `Report ${reportId} ended in terminal status ${report.processingStatus}.`,
      );
    }
    if (options.onPoll !== undefined) {
      options.onPoll(report.processingStatus, elapsed);
    }
    await runtime.sleep(delay);
    delay = Math.min(
      POLL_MAX_DELAY_MS,
      Math.round(delay * POLL_BACKOFF_FACTOR),
    );
  }
}

export async function fetchReportDocument(
  env: ResolvedSpApiEnv,
  reportDocumentId: string,
  options: SpApiCallOptions = {},
): Promise<SalesAndTrafficReportPayload> {
  const meta = await spApiRequest(
    env,
    "GET",
    `/reports/2021-06-30/documents/${encodeURIComponent(reportDocumentId)}`,
    { onRetry: options.onRetry, runtime: options.runtime },
  );
  const parsedMeta = reportDocumentSchema.parse(meta);
  const docResponse = await fetch(parsedMeta.url);
  if (!docResponse.ok) {
    throw new Error(
      `Failed to download report document: HTTP ${docResponse.status}`,
    );
  }
  const buffer = Buffer.from(await docResponse.arrayBuffer());
  const decoded =
    parsedMeta.compressionAlgorithm === "GZIP"
      ? gunzipSync(buffer).toString("utf8")
      : buffer.toString("utf8");
  const json: unknown = JSON.parse(decoded);
  return salesAndTrafficReportSchema.parse(json);
}
