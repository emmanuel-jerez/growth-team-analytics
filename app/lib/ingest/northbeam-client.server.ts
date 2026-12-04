import { z } from "zod";
import type {
  NorthbeamExportRequest,
  NorthbeamExportResult,
  NorthbeamRequestOptions,
  NorthbeamRuntime,
  ResolvedNorthbeamEnv,
} from "./northbeam-client.types";

const DEFAULT_BASE_URL = "https://api.northbeam.io";
const CREATE_PATH = "/v1/exports/data-export";
const RESULT_PATH = "/v1/exports/data-export/result";
const RATE_LIMIT_STATUS = 429;
const MAX_RETRIES = 3;
const DEFAULT_RETRY_DELAY_MS = 5_000;
/** Northbeam documents 100 result-poll requests/sec; 1s is a courtesy floor. */
const DEFAULT_POLL_INTERVAL_MS = 1_000;
/**
 * About twenty minutes of polling, and a backstop rather than the real bound.
 *
 * Export latency belongs to Northbeam and does not track the size of the
 * request: the same fourteen-day window took 4m09s on one run and 12s on the
 * next, and a three-month backfill came back in 44s. The old 300-poll ceiling
 * was five minutes, which left the slow run about fifty seconds of slack — near
 * enough that an ordinarily busy morning upstream would have failed a job whose
 * data was fine. Callers that must finish by a certain moment pass
 * `deadlineAtMs`, which binds first; this only stops an unattended loop from
 * polling forever.
 */
const DEFAULT_MAX_POLLS = 1_200;
const ERROR_BODY_MAX_CHARS = 400;

const envSchema = z.object({
  NORTHBEAM_API_KEY: z.string().min(1),
  NORTHBEAM_DATA_CLIENT_ID: z.string().min(1),
  NORTHBEAM_API_BASE_URL: z.string().url().optional(),
});

const createResponseSchema = z.object({ id: z.string().min(1) }).passthrough();

/**
 * `result` is an array of pre-signed CSV URLs once `status` is SUCCESS, and is
 * absent or empty while the job is PENDING.
 */
const resultResponseSchema = z
  .object({
    status: z.string().min(1),
    result: z.array(z.string().url()).nullish(),
  })
  .passthrough();

const DEFAULT_RUNTIME: NorthbeamRuntime = {
  fetch: (input, init) => fetch(input, init),
  sleep: async (ms) => {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, ms);
    });
  },
};

export class NorthbeamApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "NorthbeamApiError";
    this.status = status;
  }
}

export class NorthbeamExportFailedError extends Error {
  readonly exportId: string;

  constructor(message: string, exportId: string) {
    super(message);
    this.name = "NorthbeamExportFailedError";
    this.exportId = exportId;
  }
}

/**
 * The run ran out of time, rather than Northbeam failing.
 *
 * Its own class because it is the one failure a retry must never touch: the
 * retry loop below cannot tell a dead socket from an aborted one by inspection,
 * and retrying past the deadline would spend a scheduled invocation's remaining
 * budget re-issuing requests that are guaranteed to be cut off.
 */
export class NorthbeamDeadlineError extends Error {
  constructor(message: string, options?: { cause: unknown }) {
    super(message, options);
    this.name = "NorthbeamDeadlineError";
  }
}

export function resolveNorthbeamEnv(
  env: NodeJS.ProcessEnv = process.env,
): ResolvedNorthbeamEnv {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue: z.ZodIssue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(
      `Missing or invalid Northbeam env vars — ${issues}. Run with BWS-backed NORTHBEAM_API_KEY and NORTHBEAM_DATA_CLIENT_ID; never put them in repo files.`,
    );
  }
  return {
    baseUrl: parsed.data.NORTHBEAM_API_BASE_URL ?? DEFAULT_BASE_URL,
    apiKey: parsed.data.NORTHBEAM_API_KEY,
    dataClientId: parsed.data.NORTHBEAM_DATA_CLIENT_ID,
  };
}

/**
 * Builds the export request body.
 *
 * `export_aggregation: DATE` is what puts a per-day `date` column in the CSV;
 * without it a multi-day window collapses into one undated row per ad.
 *
 * The FIXED period includes the end timestamp's own day, but Northbeam
 * rejects a period whose end is not strictly after its start — so a
 * single-day window cannot use midnight for both. Ending at 23:59:59 on the
 * final day satisfies both rules: `since == until` is a legal one-day export,
 * and a multi-day range still stops on `until` rather than spilling into the
 * next day.
 */
export function buildExportRequestBody(
  request: NorthbeamExportRequest,
): Record<string, unknown> {
  return {
    level: "ad",
    time_granularity: "DAILY",
    period_type: "FIXED",
    period_options: {
      period_starting_at: `${request.since}T00:00:00Z`,
      period_ending_at: `${request.until}T23:59:59Z`,
    },
    metrics: request.metricIds.map((id) => ({ id })),
    attribution_options: {
      attribution_models: [request.attribution.model],
      attribution_windows: [String(request.attribution.windowDays)],
      accounting_modes: [request.attribution.accountingMode],
    },
    options: {
      export_aggregation: "DATE",
      include_ids: true,
      include_kind_and_platform: true,
      remove_zero_spend: false,
    },
  };
}

export async function createNorthbeamExport(
  env: ResolvedNorthbeamEnv,
  request: NorthbeamExportRequest,
  options: NorthbeamRequestOptions = {},
): Promise<string> {
  const json = await fetchNorthbeamJson(
    env,
    CREATE_PATH,
    createResponseSchema,
    options,
    {
      method: "POST",
      body: JSON.stringify(buildExportRequestBody(request)),
    },
  );
  return json.id;
}

/**
 * Polls until the export reports SUCCESS, then returns every CSV shard URL.
 */
export async function awaitNorthbeamExport(
  env: ResolvedNorthbeamEnv,
  exportId: string,
  options: NorthbeamRequestOptions = {},
): Promise<NorthbeamExportResult> {
  const runtime = options.runtime ?? DEFAULT_RUNTIME;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const maxPolls = options.maxPolls ?? DEFAULT_MAX_POLLS;

  for (let attempt = 1; attempt <= maxPolls; attempt += 1) {
    await runtime.sleep(pollIntervalMs);
    const json = await fetchNorthbeamJson(
      env,
      `${RESULT_PATH}/${encodeURIComponent(exportId)}`,
      resultResponseSchema,
      options,
    );
    options.onPoll?.({ exportId, attempt, status: json.status });

    if (json.status === "SUCCESS") {
      const downloadUrls = json.result ?? [];
      if (downloadUrls.length === 0) {
        throw new NorthbeamExportFailedError(
          `Northbeam export ${exportId} reported SUCCESS with no CSV download URLs.`,
          exportId,
        );
      }
      return { exportId, downloadUrls };
    }
    if (json.status === "ERROR") {
      throw new NorthbeamExportFailedError(
        `Northbeam export ${exportId} finished with status ERROR.`,
        exportId,
      );
    }
  }

  throw new NorthbeamExportFailedError(
    `Northbeam export ${exportId} did not finish within ${maxPolls} polls.`,
    exportId,
  );
}

/**
 * Downloads every CSV shard and returns their texts in order. The URLs are
 * pre-signed, so they carry no auth headers of ours.
 */
export async function downloadNorthbeamCsvParts(
  result: NorthbeamExportResult,
  options: NorthbeamRequestOptions = {},
): Promise<string[]> {
  const runtime = options.runtime ?? DEFAULT_RUNTIME;
  const parts: string[] = [];
  for (const url of result.downloadUrls) {
    const response = await fetchWithTransientRetry(
      runtime,
      url,
      { method: "GET" },
      options,
    );
    if (!response.ok) {
      throw new NorthbeamApiError(
        `Northbeam CSV download for export ${result.exportId} failed with HTTP ${response.status}.`,
        response.status,
      );
    }
    parts.push(await response.text());
  }
  return parts;
}

async function fetchNorthbeamJson<T>(
  env: ResolvedNorthbeamEnv,
  path: string,
  schema: z.ZodType<T>,
  options: NorthbeamRequestOptions,
  init: { method: "GET" | "POST"; body?: string } = { method: "GET" },
): Promise<T> {
  const runtime = options.runtime ?? DEFAULT_RUNTIME;
  const response = await fetchWithTransientRetry(
    runtime,
    new URL(path, env.baseUrl),
    {
      method: init.method,
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        authorization: env.apiKey,
        "data-client-id": env.dataClientId,
      },
      ...(init.body === undefined ? {} : { body: init.body }),
    },
    options,
  );

  if (!response.ok) {
    // Northbeam returns a field-level validation error body on 4xx. Including
    // a bounded slice of it turns "HTTP 422" into an actionable message; the
    // body echoes request fields, never our request headers.
    throw new NorthbeamApiError(
      `Northbeam request ${path} failed with HTTP ${response.status}: ${truncate(
        await safeBodyText(response),
        ERROR_BODY_MAX_CHARS,
      )}`,
      response.status,
    );
  }

  const json: unknown = await response.json();
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw new Error(
      `Northbeam response for ${path} did not match expected shape: ${parsed.error.message}`,
    );
  }
  return parsed.data;
}

/**
 * Issues one request, retrying only what a second attempt could plausibly fix.
 *
 * Retry breadth is a scheduling decision, not a taste one. While runs were
 * manual an operator saw the failure and re-ran; on a nightly cron the same
 * blip becomes an overnight gap and a Slack alert, so a transient upstream
 * failure has to be absorbed here rather than reported. Three shapes qualify:
 * HTTP 429, a 5xx from Northbeam, and a network-level failure — all of which a
 * later attempt can succeed at. Everything else (401, 403, 404, the 422 that
 * says the request itself was wrong) is deterministic and is returned
 * immediately, because retrying it only delays a failure that will not change.
 *
 * A retried export creation can leave an abandoned job behind upstream when the
 * first POST actually landed. That is harmless: the id we act on is the one
 * returned, the window is replaced wholesale by whichever export we read, and
 * an extra creation is nothing against a 60/minute limit.
 *
 * The final response comes back whether or not it is an error, because the
 * caller owns the message — a failed JSON call and a failed CSV download read
 * nothing alike.
 */
async function fetchWithTransientRetry(
  runtime: NorthbeamRuntime,
  url: URL | string,
  init: RequestInit,
  options: NorthbeamRequestOptions,
): Promise<Response> {
  for (let attempt = 1; ; attempt += 1) {
    assertBeforeDeadline(options.deadlineAtMs, runtime.now);

    let response: Response;
    try {
      response = await fetchBeforeDeadline(
        runtime,
        url,
        init,
        options.deadlineAtMs,
      );
    } catch (error: unknown) {
      if (error instanceof NorthbeamDeadlineError || attempt > MAX_RETRIES) {
        throw error;
      }
      await sleepBeforeRetry(runtime, options, DEFAULT_RETRY_DELAY_MS);
      continue;
    }

    if (!isTransientStatus(response.status) || attempt > MAX_RETRIES) {
      return response;
    }
    await sleepBeforeRetry(
      runtime,
      options,
      response.status === RATE_LIMIT_STATUS
        ? retryDelayMs(response.headers.get("retry-after"))
        : DEFAULT_RETRY_DELAY_MS,
    );
  }
}

function isTransientStatus(status: number): boolean {
  return status === RATE_LIMIT_STATUS || status >= 500;
}

async function sleepBeforeRetry(
  runtime: NorthbeamRuntime,
  options: NorthbeamRequestOptions,
  delayMs: number,
): Promise<void> {
  assertRetryFitsDeadline(options.deadlineAtMs, delayMs, runtime.now);
  await runtime.sleep(delayMs);
}

async function safeBodyText(response: Response): Promise<string> {
  try {
    return (await response.text()).replace(/\s+/g, " ").trim();
  } catch {
    return "<unreadable response body>";
  }
}

function truncate(value: string, maxChars: number): string {
  return value.length <= maxChars ? value : `${value.slice(0, maxChars)}…`;
}

async function fetchBeforeDeadline(
  runtime: NorthbeamRuntime,
  url: URL | string,
  init: RequestInit,
  deadlineAtMs: number | undefined,
): Promise<Response> {
  if (deadlineAtMs === undefined) return runtime.fetch(url, init);

  const remainingMs = deadlineAtMs - (runtime.now ?? Date.now)();
  if (remainingMs <= 0) {
    throw new NorthbeamDeadlineError(
      "Northbeam ingest deadline exceeded before request.",
    );
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), remainingMs);
  try {
    return await runtime.fetch(url, { ...init, signal: controller.signal });
  } catch (error: unknown) {
    if (controller.signal.aborted) {
      throw new NorthbeamDeadlineError(
        "Northbeam ingest deadline exceeded during request.",
        { cause: error },
      );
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
    throw new NorthbeamDeadlineError(
      "Northbeam ingest deadline exceeded before request.",
    );
  }
}

function assertRetryFitsDeadline(
  deadlineAtMs: number | undefined,
  delayMs: number,
  now: (() => number) | undefined,
): void {
  if (deadlineAtMs === undefined) return;
  if ((now ?? Date.now)() + delayMs >= deadlineAtMs) {
    throw new NorthbeamDeadlineError(
      "Northbeam ingest deadline would be exceeded by a retry.",
    );
  }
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
