import { z } from "zod";
import type {
  IntelligemsRequestOptions,
  IntelligemsResponseEvent,
  IntelligemsRetryEvent,
  ListIntelligemsExperiencesInput,
  ResolvedIntelligemsEnv,
  IntelligemsRuntime,
} from "./intelligems-client.types";

const DEFAULT_BASE_URL = "https://api.intelligems.io";
const API_VERSION_PATH = "/v25-10-beta";
const RETRYABLE_STATUS = 429;
const MAX_RETRIES = 1;
const DEFAULT_RETRY_DELAY_MS = 60_000;

const envSchema = z.object({
  INTELLIGEMS_ACCESS_TOKEN: z.string().min(1),
  INTELLIGEMS_API_BASE_URL: z.string().url().optional(),
});

const unixTimestampSchema = z.number().int().nonnegative().nullish();

const queryParamSchema = z
  .object({
    key: z.string(),
    value: z.string(),
  })
  .passthrough();

export const intelligemsRedirectSchema = z
  .object({
    id: z.string().uuid(),
    group: z.number().int(),
    variationId: z.string().uuid(),
    originUrl: z.string(),
    destinationUrl: z.string().nullish(),
    queryParams: z.array(queryParamSchema),
    skip: z.boolean(),
    redirectOnce: z.boolean(),
    filter: z.enum([
      "matchesExactly",
      "contains",
      "endsWith",
      "matchesRegex",
      "none",
    ]),
    redirectType: z.enum(["fullReplacement", "partialReplacement"]),
  })
  .passthrough();

export const intelligemsVariationSchema = z
  .object({
    id: z.string().uuid(),
    experienceId: z.string().uuid(),
    name: z.string(),
    percentage: z.number().nullish(),
    isControl: z.boolean().nullish(),
    order: z.number().int().nullish(),
    redirects: z.array(intelligemsRedirectSchema).nullish(),
  })
  .passthrough();

const intelligemsBaseExperienceSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string(),
    type: z.string(),
    category: z.enum(["experiment", "personalization"]),
    status: z.enum(["pending", "started", "ended", "paused"]),
    startedAtTs: unixTimestampSchema,
    pausedAtTs: unixTimestampSchema,
    endedAtTs: unixTimestampSchema,
    lastUpdateTs: unixTimestampSchema,
    variations: z.array(intelligemsVariationSchema).nullish(),
  })
  .passthrough();

export const intelligemsExperienceListItemSchema =
  intelligemsBaseExperienceSchema;

export const intelligemsExperienceSchema = intelligemsBaseExperienceSchema;

const intelligemsListResponseSchema = z
  .object({
    experiencesList: z.array(intelligemsExperienceListItemSchema),
    page: z.number().int().positive().optional(),
  })
  .passthrough();

const intelligemsExperienceDetailResponseSchema = z
  .object({
    experience: intelligemsExperienceSchema,
  })
  .passthrough();

type IntelligemsListResponse = z.infer<typeof intelligemsListResponseSchema>;
type IntelligemsExperienceDetailResponse = z.infer<
  typeof intelligemsExperienceDetailResponseSchema
>;

const DEFAULT_RUNTIME: IntelligemsRuntime = {
  fetch: (input, init) => fetch(input, init),
  sleep: async (ms) => {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, ms);
    });
  },
};

export class IntelligemsApiError extends Error {
  readonly status: number;
  readonly retryAfterHeader: string | null;

  constructor(
    message: string,
    status: number,
    retryAfterHeader: string | null,
  ) {
    super(message);
    this.name = "IntelligemsApiError";
    this.status = status;
    this.retryAfterHeader = retryAfterHeader;
  }
}

export function resolveIntelligemsEnv(
  env: NodeJS.ProcessEnv = process.env,
): ResolvedIntelligemsEnv {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue: z.ZodIssue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(
      `Missing or invalid Intelligems env vars — ${issues}. Run with BWS-backed INTELLIGEMS_ACCESS_TOKEN; never put the token in repo files.`,
    );
  }
  return {
    baseUrl: parsed.data.INTELLIGEMS_API_BASE_URL ?? DEFAULT_BASE_URL,
    accessToken: parsed.data.INTELLIGEMS_ACCESS_TOKEN,
  };
}

export async function listIntelligemsExperiences(
  env: ResolvedIntelligemsEnv,
  input: ListIntelligemsExperiencesInput = {},
  options: IntelligemsRequestOptions = {},
): Promise<IntelligemsListResponse> {
  const searchParams = new URLSearchParams();
  appendSearchParam(searchParams, "category", input.category);
  appendSearchParam(searchParams, "status", input.status);
  appendSearchParam(searchParams, "limit", input.limit);
  appendSearchParam(searchParams, "page", input.page);
  appendSearchParam(searchParams, "random", input.random);
  const query = searchParams.toString();
  const path = `${API_VERSION_PATH}/experiences-list${query.length > 0 ? `?${query}` : ""}`;
  return fetchIntelligemsJson(
    env,
    path,
    intelligemsListResponseSchema,
    options,
  );
}

export async function fetchIntelligemsExperience(
  env: ResolvedIntelligemsEnv,
  experienceId: string,
  options: IntelligemsRequestOptions = {},
): Promise<IntelligemsExperienceDetailResponse> {
  const path = `${API_VERSION_PATH}/experiences/${encodeURIComponent(experienceId)}`;
  return fetchIntelligemsJson(
    env,
    path,
    intelligemsExperienceDetailResponseSchema,
    options,
  );
}

async function fetchIntelligemsJson<T>(
  env: ResolvedIntelligemsEnv,
  path: string,
  schema: z.ZodType<T>,
  options: IntelligemsRequestOptions,
): Promise<T> {
  const runtime = options.runtime ?? DEFAULT_RUNTIME;
  for (let attempt = 1; ; attempt += 1) {
    assertBeforeDeadline(options.deadlineAtMs, runtime.now);
    const url = new URL(path, env.baseUrl);
    const response = await fetchBeforeDeadline(
      runtime,
      url,
      {
        method: "GET",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
          "intelligems-access-token": env.accessToken,
        },
      },
      options.deadlineAtMs,
    );
    const event = buildResponseEvent(path, response);
    options.onResponse?.(event);

    if (response.ok) {
      const json: unknown = await response.json();
      return parseResponse(schema, json, path);
    }

    if (response.status === RETRYABLE_STATUS && attempt <= MAX_RETRIES) {
      const delayMs = retryDelayMs(response.headers.get("retry-after"));
      assertRetryFitsDeadline(options.deadlineAtMs, delayMs, runtime.now);
      const retryEvent: IntelligemsRetryEvent = {
        ...event,
        attempt,
        maxAttempts: MAX_RETRIES,
        delayMs,
      };
      options.onRetry?.(retryEvent);
      await runtime.sleep(delayMs);
      continue;
    }

    throw new IntelligemsApiError(
      buildHttpErrorMessage(path, response.status),
      response.status,
      response.headers.get("retry-after"),
    );
  }
}

async function fetchBeforeDeadline(
  runtime: IntelligemsRuntime,
  url: URL,
  init: RequestInit,
  deadlineAtMs: number | undefined,
): Promise<Response> {
  if (deadlineAtMs === undefined) return runtime.fetch(url, init);

  const remainingMs = deadlineAtMs - (runtime.now ?? Date.now)();
  if (remainingMs <= 0) {
    throw new Error("Intelligems sync deadline exceeded before request.");
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), remainingMs);
  try {
    return await runtime.fetch(url, { ...init, signal: controller.signal });
  } catch (error: unknown) {
    if (controller.signal.aborted) {
      throw new Error("Intelligems sync deadline exceeded during request.", {
        cause: error,
      });
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function assertBeforeDeadline(
  deadlineAtMs: number | undefined,
  now: (() => number) | undefined,
): void {
  if (deadlineAtMs === undefined) return;
  if ((now ?? Date.now)() >= deadlineAtMs) {
    throw new Error("Intelligems sync deadline exceeded before request.");
  }
}

function assertRetryFitsDeadline(
  deadlineAtMs: number | undefined,
  delayMs: number,
  now: (() => number) | undefined,
): void {
  if (deadlineAtMs === undefined) return;
  if ((now ?? Date.now)() + delayMs >= deadlineAtMs) {
    throw new Error(
      "Intelligems sync deadline would be exceeded by rate-limit retry.",
    );
  }
}

function appendSearchParam(
  searchParams: URLSearchParams,
  key: string,
  value: string | number | boolean | undefined,
): void {
  if (value === undefined) return;
  searchParams.set(key, String(value));
}

function parseResponse<T>(
  schema: z.ZodType<T>,
  json: unknown,
  path: string,
): T {
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw new Error(
      `Intelligems response for ${path} did not match expected shape: ${parsed.error.message}`,
    );
  }
  return parsed.data;
}

function buildHttpErrorMessage(path: string, status: number): string {
  return `Intelligems request ${path} failed with HTTP ${status}.`;
}

function buildResponseEvent(
  path: string,
  response: Response,
): IntelligemsResponseEvent {
  return {
    path,
    status: response.status,
    retryAfterHeader: response.headers.get("retry-after"),
    rateLimitLimit: rateLimitHeader(response.headers, "limit"),
    rateLimitRemaining: rateLimitHeader(response.headers, "remaining"),
    rateLimitReset: rateLimitHeader(response.headers, "reset"),
  };
}

function rateLimitHeader(headers: Headers, name: string): string | null {
  return (
    headers.get(`x-ratelimit-${name}`) ??
    headers.get(`x-rate-limit-${name}`) ??
    headers.get(`ratelimit-${name}`)
  );
}

function retryDelayMs(retryAfterHeader: string | null): number {
  if (retryAfterHeader === null) return DEFAULT_RETRY_DELAY_MS;
  const seconds = Number.parseInt(retryAfterHeader, 10);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const retryDateMs = Date.parse(retryAfterHeader);
  if (Number.isFinite(retryDateMs)) {
    const delayMs = retryDateMs - Date.now();
    return delayMs > 0 ? delayMs : 0;
  }
  return DEFAULT_RETRY_DELAY_MS;
}
