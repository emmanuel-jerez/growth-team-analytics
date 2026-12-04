import { gunzipSync } from "node:zlib";
import { z } from "zod";
import { AmazonHttpError, amazonRequest } from "./amazon-request-layer.server";
import type { AmazonRetryClass } from "./amazon-request-layer.server";
import {
  fetchAccessToken,
  type ResolvedSpApiEnv,
} from "./amazon-spapi-client.server";
import type {
  DataKioskAsinTrendRow,
  DataKioskDailySummaryTrendRow,
  DataKioskDocumentLink,
  DataKioskQuery,
  DataKioskRequestOptions,
} from "./amazon-data-kiosk-client.types";

const DATA_KIOSK_API_VERSION = "2023-11-15";
const POLL_INITIAL_DELAY_MS = 3_000;
const POLL_MAX_DELAY_MS = 30_000;
const DEFAULT_POLL_TIMEOUT_MS = 10 * 60 * 1_000;
const POLL_BACKOFF_FACTOR = 1.5;

const createQueryResponseSchema = z.object({
  queryId: z.string(),
});

const dataKioskQuerySchema = z
  .object({
    queryId: z.string(),
    processingStatus: z.string(),
    createdTime: z.string().optional(),
    processingStartTime: z.string().optional(),
    processingEndTime: z.string().optional(),
    dataDocumentId: z.string().optional(),
    errorDocumentId: z.string().optional(),
  })
  .passthrough();

const dataKioskDocumentSchema = z.object({
  documentId: z.string().optional(),
  dataDocumentId: z.string().optional(),
  errorDocumentId: z.string().optional(),
  url: z.string().url().optional(),
  documentUrl: z.string().url().optional(),
  compressionAlgorithm: z.literal("GZIP").optional(),
});

const dataKioskErrorSchema = z.object({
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

export class DataKioskError extends AmazonHttpError {
  constructor(input: {
    message: string;
    status: number;
    code: string | undefined;
    requestId?: string | null | undefined;
    retryAfterHeader?: string | null | undefined;
    rateLimitHeader?: string | null | undefined;
  }) {
    super({
      message: input.message,
      name: "DataKioskError",
      status: input.status,
      code: input.code,
      requestId: input.requestId,
      retryAfterHeader: input.retryAfterHeader,
      rateLimitHeader: input.rateLimitHeader,
    });
  }
}

export function buildSalesAndTrafficTrendsQuery(input: {
  since: string;
  until: string;
  marketplaceId: string;
  childAsins: readonly string[];
}): string {
  const asins = input.childAsins.map((asin) => `"${asin}"`).join(", ");
  return [
    "{",
    "analytics_salesAndTraffic_2024_04_24 {",
    `salesAndTrafficTrends(startDate: "${input.since}" endDate: "${input.until}" dateAggregation: DAY asinAggregation: CHILD filters: { marketplaceId: "${input.marketplaceId}" asins: [${asins}] }) {`,
    "startDate",
    "endDate",
    "marketplaceId",
    "parentAsin",
    "childAsin",
    "sales {",
    "orderedProductSales { amount currencyCode }",
    "orderedProductSalesB2B { amount currencyCode }",
    "unitsOrdered",
    "unitsOrderedB2B",
    "}",
    "}",
    "}",
    "}",
  ].join(" ");
}

export function buildDailySummarySalesAndTrafficTrendsQuery(input: {
  since: string;
  until: string;
  marketplaceId: string;
  childAsins: readonly string[];
}): string {
  const asins = input.childAsins.map((asin) => `"${asin}"`).join(", ");
  return [
    "{",
    "analytics_salesAndTraffic_2024_04_24 {",
    `salesAndTrafficTrends(startDate: "${input.since}" endDate: "${input.until}" dateAggregation: DAY asinAggregation: CHILD filters: { marketplaceId: "${input.marketplaceId}" asins: [${asins}] }) {`,
    "startDate",
    "endDate",
    "marketplaceId",
    "childAsin",
    "sales {",
    "orderedProductSales { amount currencyCode }",
    "orderedProductSalesB2B { amount currencyCode }",
    "}",
    "}",
    "}",
    "}",
  ].join(" ");
}

export async function createDataKioskQuery(
  env: ResolvedSpApiEnv,
  query: string,
  options: DataKioskRequestOptions = {},
): Promise<string> {
  const body = await dataKioskRequest(
    env,
    "POST",
    `/dataKiosk/${DATA_KIOSK_API_VERSION}/queries`,
    { body: { query }, onRetry: options.onRetry, runtime: options.runtime },
  );
  const parsed = createQueryResponseSchema.parse(body);
  return parsed.queryId;
}

export async function getDataKioskQuery(
  env: ResolvedSpApiEnv,
  queryId: string,
  options: DataKioskRequestOptions = {},
): Promise<DataKioskQuery> {
  const body = await dataKioskRequest(
    env,
    "GET",
    `/dataKiosk/${DATA_KIOSK_API_VERSION}/queries/${encodeURIComponent(queryId)}`,
    { onRetry: options.onRetry, runtime: options.runtime },
  );
  const parsed = dataKioskQuerySchema.parse(body);
  return {
    queryId: parsed.queryId,
    processingStatus: parsed.processingStatus,
    ...(parsed.createdTime !== undefined
      ? { createdTime: parsed.createdTime }
      : {}),
    ...(parsed.processingStartTime !== undefined
      ? { processingStartTime: parsed.processingStartTime }
      : {}),
    ...(parsed.processingEndTime !== undefined
      ? { processingEndTime: parsed.processingEndTime }
      : {}),
    ...(parsed.dataDocumentId !== undefined
      ? { dataDocumentId: parsed.dataDocumentId }
      : {}),
    ...(parsed.errorDocumentId !== undefined
      ? { errorDocumentId: parsed.errorDocumentId }
      : {}),
  };
}

export interface AwaitDataKioskQueryOptions extends DataKioskRequestOptions {
  onPoll?: ((query: DataKioskQuery, elapsedMs: number) => void) | undefined;
}

export async function awaitDataKioskQuery(
  env: ResolvedSpApiEnv,
  queryId: string,
  options: AwaitDataKioskQueryOptions = {},
): Promise<DataKioskQuery> {
  const runtime = options.runtime ?? {
    now: () => Date.now(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    randomJitterMs: () => Math.floor(Math.random() * 1_000),
  };
  const startedAt = runtime.now();
  const pollTimeoutMs = options.pollTimeoutMs ?? DEFAULT_POLL_TIMEOUT_MS;
  let delayMs = POLL_INITIAL_DELAY_MS;

  while (true) {
    const elapsedMs = runtime.now() - startedAt;
    if (elapsedMs > pollTimeoutMs) {
      throw new Error(
        `Data Kiosk query ${queryId} did not finish within ${pollTimeoutMs / 1000}s.`,
      );
    }

    const query = await getDataKioskQuery(env, queryId, options);
    if (isSucceededStatus(query.processingStatus)) return query;
    if (isFailedStatus(query.processingStatus)) {
      throw new Error(
        `Data Kiosk query ${queryId} ended in terminal status ${query.processingStatus}.`,
      );
    }
    if (options.onPoll !== undefined) {
      options.onPoll(query, elapsedMs);
    }
    await runtime.sleep(delayMs);
    delayMs = Math.min(
      POLL_MAX_DELAY_MS,
      Math.round(delayMs * POLL_BACKOFF_FACTOR),
    );
  }
}

export async function getDataKioskDocumentLink(
  env: ResolvedSpApiEnv,
  documentId: string,
  options: DataKioskRequestOptions = {},
): Promise<DataKioskDocumentLink> {
  const body = await dataKioskRequest(
    env,
    "GET",
    `/dataKiosk/${DATA_KIOSK_API_VERSION}/documents/${encodeURIComponent(documentId)}`,
    { onRetry: options.onRetry, runtime: options.runtime },
  );
  const parsed = dataKioskDocumentSchema.parse(body);
  const url = parsed.url ?? parsed.documentUrl;
  if (url === undefined) {
    throw new Error(
      `Data Kiosk document ${documentId} metadata did not include url or documentUrl.`,
    );
  }
  return {
    documentId:
      parsed.documentId ??
      parsed.dataDocumentId ??
      parsed.errorDocumentId ??
      documentId,
    url,
    ...(parsed.compressionAlgorithm !== undefined
      ? { compressionAlgorithm: parsed.compressionAlgorithm }
      : {}),
  };
}

export async function fetchDataKioskDocumentJson(
  env: ResolvedSpApiEnv,
  documentId: string,
  options: DataKioskRequestOptions = {},
): Promise<unknown> {
  const link = await getDataKioskDocumentLink(env, documentId, options);
  const response = await fetch(link.url);
  if (!response.ok) {
    throw new Error(
      `Failed to download Data Kiosk document: HTTP ${response.status}`,
    );
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  const text =
    link.compressionAlgorithm === "GZIP"
      ? gunzipSync(buffer).toString("utf8")
      : buffer.toString("utf8");
  return parseDocumentText(text);
}

export function extractDataKioskAsinTrendRows(
  document: unknown,
): DataKioskAsinTrendRow[] {
  const rawRows = findTrendLikeRows(document);
  return rawRows.map(toAsinTrendRow).filter((row) => row !== null);
}

export function extractDataKioskDailySummaryTrendRows(
  document: unknown,
): DataKioskDailySummaryTrendRow[] {
  const rawRows = findTrendLikeRows(document);
  return rawRows.map(toDailySummaryTrendRow).filter((row) => row !== null);
}

async function dataKioskRequest(
  env: ResolvedSpApiEnv,
  method: "GET" | "POST",
  path: string,
  options: DataKioskRequestOptions = {},
): Promise<unknown> {
  return amazonRequest(
    {
      baseUrl: env.baseUrl,
      getAccessToken: () => fetchAccessToken(env),
      buildHeaders: (accessToken, hasBody) => ({
        "x-amz-access-token": accessToken,
        ...(hasBody ? { "Content-Type": "application/json" } : {}),
      }),
      parseError: parseDataKioskError,
      classifyHttpError: (error) => classifyForRetry(error.status, error.code),
      defaultDelayMs: () => 5_000,
      maxAttempts: maxAttemptsForClass,
    },
    method,
    path,
    options,
  );
}

function parseDataKioskError(input: {
  status: number;
  text: string;
  json: unknown;
  headers: Headers;
}): DataKioskError {
  const requestId = input.headers.get("x-amzn-requestid");
  const retryAfter = input.headers.get("retry-after");
  const rateLimit = input.headers.get("x-amzn-ratelimit-limit");
  const parsed = dataKioskErrorSchema.safeParse(input.json);
  if (parsed.success) {
    const first = parsed.data.errors[0];
    if (first !== undefined) {
      return new DataKioskError({
        message: `Data Kiosk error: HTTP ${input.status} ${first.message} (code=${first.code ?? "?"}, details=${first.details ?? "?"})`,
        status: input.status,
        code: first.code,
        requestId,
        retryAfterHeader: retryAfter,
        rateLimitHeader: rateLimit,
      });
    }
  }
  return new DataKioskError({
    message: `Data Kiosk error: HTTP ${input.status} - ${input.text.slice(0, 200)}`,
    status: input.status,
    code: undefined,
    requestId,
    retryAfterHeader: retryAfter,
    rateLimitHeader: rateLimit,
  });
}

function classifyForRetry(
  status: number,
  code: string | undefined,
): AmazonRetryClass {
  if (status === 429) return "retry-throttle";
  if (status === 503) return "retry-transient";
  if (status === 500 && (code === "InternalFailure" || code === undefined)) {
    return "retry-transient";
  }
  return "fail";
}

function maxAttemptsForClass(retryClass: AmazonRetryClass): number {
  switch (retryClass) {
    case "retry-throttle":
      return 3;
    case "retry-transient":
      return 2;
    case "retry-network":
      return 2;
    case "fail":
      return 0;
  }
}

function isSucceededStatus(status: string): boolean {
  return status === "DONE" || status === "SUCCEEDED";
}

function isFailedStatus(status: string): boolean {
  return status === "CANCELLED" || status === "FATAL" || status === "FAILED";
}

function parseDocumentText(text: string): unknown {
  const trimmed = text.trim();
  if (trimmed.length === 0) return [];
  try {
    return JSON.parse(trimmed);
  } catch {
    return trimmed
      .split(/\r?\n/)
      .filter((line) => line.trim().length > 0)
      .map((line) => JSON.parse(line));
  }
}

function findTrendLikeRows(value: unknown): unknown[] {
  if (Array.isArray(value)) {
    return value.flatMap((entry) => findTrendLikeRows(entry));
  }
  if (!isRecord(value)) return [];

  const sales = value["sales"];
  const marketplaceId = value["marketplaceId"];
  const date = dateFromTrendRow(value);
  if (typeof marketplaceId === "string" && date !== null && isRecord(sales)) {
    return [value];
  }

  return Object.values(value).flatMap((entry) => findTrendLikeRows(entry));
}

function toAsinTrendRow(value: unknown): DataKioskAsinTrendRow | null {
  if (!isRecord(value)) return null;
  const childAsin = value["childAsin"];
  const marketplaceId = value["marketplaceId"];
  const date = dateFromTrendRow(value);
  const sales = value["sales"];
  if (
    typeof childAsin !== "string" ||
    typeof marketplaceId !== "string" ||
    date === null ||
    !isRecord(sales)
  ) {
    return null;
  }

  const b2c = moneyFromValue(sales["orderedProductSales"]);
  const b2b = moneyFromValue(sales["orderedProductSalesB2B"]);
  if (b2c === null) return null;
  const unitsOrdered = unitCountFromValue({
    value: sales["unitsOrdered"],
    field: "unitsOrdered",
    date,
    childAsin,
  });
  const unitsOrderedB2B = unitCountFromValue({
    value: sales["unitsOrderedB2B"],
    field: "unitsOrderedB2B",
    date,
    childAsin,
  });

  return {
    date,
    childAsin,
    marketplaceId,
    orderedProductSalesAmount: b2c.amount,
    unitsOrdered,
    currencyCode: b2c.currencyCode,
    ...(b2b !== null
      ? {
          orderedProductSalesB2BAmount: b2b.amount,
          b2bCurrencyCode: b2b.currencyCode,
        }
      : {}),
    ...(unitsOrderedB2B !== 0 ? { unitsOrderedB2B } : {}),
  };
}

function toDailySummaryTrendRow(
  value: unknown,
): DataKioskDailySummaryTrendRow | null {
  if (!isRecord(value)) return null;
  const marketplaceId = value["marketplaceId"];
  const date = dateFromTrendRow(value);
  const sales = value["sales"];
  if (typeof marketplaceId !== "string" || date === null || !isRecord(sales)) {
    return null;
  }

  const b2c = moneyFromValue(sales["orderedProductSales"]);
  const b2b = moneyFromValue(sales["orderedProductSalesB2B"]);
  if (b2c === null) return null;

  return {
    date,
    marketplaceId,
    orderedProductSalesAmount: b2c.amount,
    currencyCode: b2c.currencyCode,
    ...(b2b !== null
      ? {
          orderedProductSalesB2BAmount: b2b.amount,
          b2bCurrencyCode: b2b.currencyCode,
        }
      : {}),
  };
}

function dateFromTrendRow(value: Record<string, unknown>): string | null {
  const date = value["date"];
  if (typeof date === "string") return date;
  const startDate = value["startDate"];
  const endDate = value["endDate"];
  if (typeof startDate === "string" && startDate === endDate) return startDate;
  if (typeof startDate === "string" && endDate === undefined) return startDate;
  return null;
}

function moneyFromValue(
  value: unknown,
): { amount: number; currencyCode: string } | null {
  if (!isRecord(value)) return null;
  const amount = value["amount"];
  const currencyCode = value["currencyCode"];
  if (typeof amount !== "number" || typeof currencyCode !== "string") {
    return null;
  }
  return { amount, currencyCode };
}

function unitCountFromValue(input: {
  value: unknown;
  field: "unitsOrdered" | "unitsOrderedB2B";
  date: string;
  childAsin: string;
}): number {
  if (input.value === undefined || input.value === null) return 0;
  if (
    typeof input.value === "number" &&
    Number.isSafeInteger(input.value) &&
    input.value >= 0
  ) {
    return input.value;
  }
  throw new Error(
    `Data Kiosk ASIN row for ${input.date} child ASIN ${input.childAsin} returned invalid ${input.field}; expected a nonnegative safe integer, null, or omitted.`,
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
