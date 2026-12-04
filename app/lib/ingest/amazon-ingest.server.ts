/**
 * Amazon Data Kiosk → `daily_summary.total_amazon_revenue` and
 * `daily_product_revenue` ingest orchestrator.
 *
 * Flow per invocation:
 *   1. Resolve the marketplace-local window (default trailing 7 days
 *      ending yesterday in `America/Los_Angeles`; overridable via
 *      `--since YYYY-MM-DD --until YYYY-MM-DD`).
 *   2. Insert an `ingest_runs` row with `status='running'` (outside the
 *      success/failure write batch — so the audit trail exists even if
 *      the report fetch itself blows up).
 *   3. Fetch US Sales & Traffic rows from Data Kiosk for the mapped child
 *      ASIN catalog and run them through the pure transforms.
 *   4. On success: upsert one row per day into `daily_summary`
 *      (only touching `total_amazon_revenue` and `day_of_week`) and
 *      upsert mapped product revenue in bounded Neon HTTP batches. The
 *      final batch flips the `ingest_runs` row to `succeeded`.
 *   5. On any failure: flip the `ingest_runs` row to `failed` with a
 *      truncated error message; rethrow.
 *
 * The orchestrator is dependency-injected (`fetchAsinRows`,
 * `fetchDataKioskSummaryRows`, `dao`, `logger`) so the test in
 * `amazon-ingest.server.test.ts` can drive it without any network or DB.
 * The CLI entry composes the real implementations.
 */

import * as readline from "node:readline/promises";
import { pathToFileURL } from "node:url";
import { MARKETPLACE_TIMEZONE } from "../time/marketplace-date.server";
import {
  awaitReport,
  createSalesAndTrafficReport,
  fetchAccessToken,
  fetchReportDocument,
  resolveEnv,
  type ResolvedSpApiEnv,
  type SpApiRetryEvent,
} from "./amazon-spapi-client.server";
import {
  awaitDataKioskQuery,
  buildDailySummarySalesAndTrafficTrendsQuery,
  buildSalesAndTrafficTrendsQuery,
  createDataKioskQuery,
  extractDataKioskAsinTrendRows,
  extractDataKioskDailySummaryTrendRows,
  fetchDataKioskDocumentJson,
} from "./amazon-data-kiosk-client.server";
import type { DataKioskRequestOptions } from "./amazon-data-kiosk-client.types";
import {
  AmazonIngestError,
  SOURCE,
  type AmazonIngestDao,
  type FetchUsDailyAsinRevenueRows,
  type FetchUsDailySummaryRowsFromDataKiosk,
  type FetchUsSalesAndTrafficReport,
  type IngestWindow,
  type RunAmazonDailySummaryComparisonInput,
  type RunAmazonDailySummaryComparisonResult,
  type RunAmazonIngestInput,
  type RunAmazonIngestResult,
  type RunAmazonIngestWithDefaultsInput,
} from "./amazon-ingest.types";
import type {
  DailyAmazonAsinRevenueRow,
  DailyAmazonRevenueRow,
} from "./amazon-transform.types";
import { US_MARKETPLACE_ID } from "./amazon-transform.types";
import {
  toDailyAmazonAsinRevenueRowsFromDataKiosk,
  toDailySummaryRevenueRows,
  toDailySummaryRevenueRowsFromDataKiosk,
} from "./amazon-transform.server";
import {
  computeDefaultIngestWindow,
  failIngestLifecycle,
  parseCliWindow as parseSharedCliWindow,
  startIngestLifecycle,
} from "./ingest-lifecycle.server";
import { assertProdSafety } from "./prod-safety.server";
import { createAmazonIngestDao } from "./amazon-ingest-dao.server";
import { enumerateInclusiveDates } from "./amazon-ingest-date";
import { toDailySummaryRowsFromAsinRows } from "./amazon-product-revenue";

export {
  buildAmazonIngestSuccessWritePlan,
  buildAmazonSalesChannelSeedUpsert,
  buildDailyProductRevenueUpsert,
  buildDailySummaryUpsert,
  buildDailyUnitSalesUpsert,
  createAmazonIngestDao,
} from "./amazon-ingest-dao.server";
export { extractTimedOutDataKioskQueryId } from "./amazon-data-kiosk-timeout";
export {
  dayOfWeekForDate,
  enumerateInclusiveDates,
} from "./amazon-ingest-date";
export {
  aggregateMappedAsinRows,
  aggregateMappedUnitSalesRows,
  toDailySummaryRowsFromAsinRows,
} from "./amazon-product-revenue";
export { assertProdSafety, PROD_DB_HOSTS } from "./prod-safety.server";

const ERROR_MESSAGE_MAX_BYTES = 1024;
const DEFAULT_WINDOW_DAYS = 7;
const LOCAL_POLL_TIMEOUT_MS = 800 * 1_000;

interface AmazonPollOptions {
  pollTimeoutMs?: number | undefined;
}

export async function runAmazonIngest(
  input: RunAmazonIngestInput,
): Promise<RunAmazonIngestResult> {
  const { window, fetchAsinRows, fetchDataKioskSummaryRows, dao } = input;
  const logger = input.logger ?? console;

  const { ingestRunId } = await startIngestLifecycle({
    dao,
    source: SOURCE,
    window,
    logPrefix: "amazon-ingest",
    logger,
  });

  try {
    const childAsins =
      fetchDataKioskSummaryRows !== undefined
        ? await dao.listMappedChildAsins()
        : null;
    const summary = await fetchDailySummaryRows({
      window,
      fetchDataKioskSummaryRows,
      childAsins,
      logger,
    });
    const asinRows = await resolveAsinRows({
      window,
      fetchAsinRows,
      dao,
      childAsins,
      logger,
    });
    const sum = summary.rows.reduce(
      (acc, row) => acc + Number.parseFloat(row.totalAmazonRevenue),
      0,
    );
    logger.log(
      `[amazon-ingest] transform produced ${summary.rows.length} day rows, sum=$${sum.toFixed(2)} (sanity check)`,
    );

    const { rowsWritten } = await dao.commitSuccess({
      runId: ingestRunId,
      rows: summary.rows,
      asinRows,
      sourceAsOf: summary.sourceAsOf,
    });
    logger.log(
      `[amazon-ingest] ingest_runs.id=${ingestRunId} succeeded; rowsWritten=${rowsWritten}`,
    );
    return {
      ingestRunId,
      status: "succeeded",
      rowsWritten,
      window,
    };
  } catch (error: unknown) {
    const errorMessage = await failIngestLifecycle({
      dao,
      ingestRunId,
      error,
      logPrefix: "amazon-ingest",
      logger,
      maxErrorBytes: ERROR_MESSAGE_MAX_BYTES,
    });
    throw new AmazonIngestError(
      `Amazon ingest run ${ingestRunId} failed: ${errorMessage}`,
      ingestRunId,
      error,
    );
  }
}

async function fetchDailySummaryRows(input: {
  window: IngestWindow;
  fetchDataKioskSummaryRows: FetchUsDailySummaryRowsFromDataKiosk;
  childAsins: readonly string[] | null;
  logger: Pick<Console, "log" | "warn">;
}): Promise<{
  rows: DailyAmazonRevenueRow[];
  sourceAsOf: string | undefined;
}> {
  const { window, fetchDataKioskSummaryRows, childAsins, logger } = input;
  if (childAsins === null || childAsins.length === 0) {
    throw new Error(
      "Amazon ingest requires at least one mapped Amazon child ASIN for Data Kiosk daily_summary.total_amazon_revenue.",
    );
  }

  const rows = await fetchDataKioskSummaryRows(window, childAsins);
  const sum = rows.reduce(
    (acc, row) => acc + Number.parseFloat(row.totalAmazonRevenue),
    0,
  );
  logger.log(
    `[amazon-ingest] Data Kiosk daily summary produced ${rows.length} day rows for ${childAsins.length} mapped child ASINs, sum=$${sum.toFixed(2)}`,
  );
  return { rows, sourceAsOf: undefined };
}

export async function runAmazonDailySummaryComparison(
  input: RunAmazonDailySummaryComparisonInput,
): Promise<RunAmazonDailySummaryComparisonResult> {
  const logger = input.logger ?? console;
  const { payload } = await input.fetchReport(input.window);
  const reportsApiRows = toDailySummaryRevenueRows(payload, {
    expectedMarketplaceId: US_MARKETPLACE_ID,
  });
  if (input.childAsins.length === 0) {
    throw new Error(
      "Data Kiosk daily-summary comparison requires at least one mapped Amazon child ASIN.",
    );
  }
  const dataKioskRows = await input.fetchDataKioskRows(
    input.window,
    input.childAsins,
  );
  const rows = compareDailySummaryRows(reportsApiRows, dataKioskRows);
  const mismatchCount = rows.filter((row) => !row.matches).length;

  logger.log(
    `[amazon-ingest] Data Kiosk mapped-ASIN daily-summary comparison rows=${rows.length} mismatches=${mismatchCount} childAsins=${input.childAsins.length} window=${input.window.since}..${input.window.until}`,
  );
  for (const row of rows) {
    if (row.matches) continue;
    logger.warn(
      `[amazon-ingest] Data Kiosk mapped-ASIN daily-summary mismatch date=${row.date} reportsApi=${row.reportsApiRevenue ?? "missing"} dataKioskMappedAsins=${row.dataKioskRevenue ?? "missing"} diff=${row.difference ?? "n/a"}`,
    );
  }

  return {
    status: "succeeded",
    window: input.window,
    rowsCompared: rows.length,
    mismatchCount,
    dataKioskChildAsinCount: input.childAsins.length,
    rows,
  };
}

async function resolveAsinRows(input: {
  window: IngestWindow;
  fetchAsinRows: FetchUsDailyAsinRevenueRows;
  dao: AmazonIngestDao;
  childAsins: readonly string[] | null;
  logger: Pick<Console, "log" | "warn">;
}): Promise<DailyAmazonAsinRevenueRow[]> {
  const { window, fetchAsinRows, dao, logger } = input;
  const childAsins = input.childAsins ?? (await dao.listMappedChildAsins());
  if (childAsins.length === 0) {
    logger.warn(
      "[amazon-ingest] no mapped Amazon child ASINs found; skipping Data Kiosk daily product revenue fetch",
    );
    return [];
  }
  const asinRows = await fetchAsinRows(window, childAsins);
  logAsinFetchStats({ window, childAsins, asinRows, logger });
  logger.log(
    `[amazon-ingest] Data Kiosk produced ${asinRows.length} child-ASIN revenue rows for ${window.since}..${window.until}`,
  );
  return asinRows;
}

/**
 * Default fetch implementation: composes the SP-API client to request
 * the US-only Sales & Traffic report and download the document.
 * Hard-pins the marketplace to `ATVPDKIKX0DER` — `AMAZON_SP_API_MARKETPLACE_IDS`
 * may list additional marketplaces (the spike sample includes CA),
 * but only US is consumed here. The transform's USD assertion is the
 * runtime backstop.
 */
export function createDefaultFetchReport(
  env: ResolvedSpApiEnv,
  logger: Pick<Console, "log" | "warn">,
  options: AmazonPollOptions = {},
): FetchUsSalesAndTrafficReport {
  const onRetry = (event: SpApiRetryEvent): void => {
    const statusLabel =
      event.status === "network" ? "network error" : `HTTP ${event.status}`;
    logger.log(
      `[amazon-ingest] WARN ${statusLabel} on ${event.path} — waiting ${Math.round(event.delayMs / 1000)}s before retry ${event.attempt}/${event.maxAttempts}${formatRetryHeaders(event)}`,
    );
  };

  return async (window) => {
    logger.log(
      `[amazon-ingest] requesting GET_SALES_AND_TRAFFIC_REPORT for US (${US_MARKETPLACE_ID}) window=${window.since}..${window.until} ...`,
    );
    const reportId = await createSalesAndTrafficReport(
      env,
      {
        marketplaceId: US_MARKETPLACE_ID,
        since: window.since,
        until: window.until,
      },
      { onRetry },
    );
    logger.log(`[amazon-ingest] reportId=${reportId}, polling until DONE ...`);
    const report = await awaitReport(env, reportId, {
      onRetry,
      pollTimeoutMs: options.pollTimeoutMs,
      onPoll: (status, elapsedMs) => {
        logger.log(
          `[amazon-ingest] report ${reportId} status=${status}, waited ${Math.round(elapsedMs / 1000)}s ...`,
        );
      },
    });
    if (report.reportDocumentId === undefined) {
      throw new Error(
        `Report ${reportId} finished DONE but had no reportDocumentId.`,
      );
    }
    logger.log(
      `[amazon-ingest] report DONE, downloading document ${report.reportDocumentId} ...`,
    );
    const payload = await fetchReportDocument(env, report.reportDocumentId, {
      onRetry,
    });
    return { payload, processingEndTime: report.processingEndTime };
  };
}

export function createDefaultFetchAsinRows(
  env: ResolvedSpApiEnv,
  logger: Pick<Console, "log" | "warn">,
  options: AmazonPollOptions = {},
): FetchUsDailyAsinRevenueRows {
  const onRetry = createDataKioskRetryLogger(logger);

  return async (window, childAsins) => {
    if (childAsins.length === 0) return [];
    logger.log(
      `[amazon-ingest] requesting Data Kiosk salesAndTrafficTrends for ${childAsins.length} child ASINs window=${window.since}..${window.until} ...`,
    );
    const query = buildSalesAndTrafficTrendsQuery({
      since: window.since,
      until: window.until,
      marketplaceId: US_MARKETPLACE_ID,
      childAsins,
    });
    const queryId = await createDataKioskQuery(env, query, { onRetry });
    logger.log(`[amazon-ingest] dataKioskQueryId=${queryId}, polling ...`);
    const queryResult = await awaitDataKioskQuery(env, queryId, {
      onRetry,
      pollTimeoutMs: options.pollTimeoutMs,
      onPoll: (state, elapsedMs) => {
        logger.log(
          `[amazon-ingest] Data Kiosk query ${queryId} status=${state.processingStatus}, waited ${Math.round(elapsedMs / 1000)}s ...`,
        );
      },
    });
    if (queryResult.dataDocumentId === undefined) {
      logger.warn(
        `[amazon-ingest] WARN Data Kiosk product revenue query ${queryId} finished ${queryResult.processingStatus} with no dataDocumentId for ${childAsins.length} mapped child ASINs window=${window.since}..${window.until}`,
      );
      throw new Error(
        `Data Kiosk query ${queryId} finished ${queryResult.processingStatus} but had no dataDocumentId.`,
      );
    }
    logger.log(
      `[amazon-ingest] Data Kiosk query DONE, downloading document ${queryResult.dataDocumentId} ...`,
    );
    const document = await fetchDataKioskDocumentJson(
      env,
      queryResult.dataDocumentId,
      { onRetry },
    );
    const trendRows = extractDataKioskAsinTrendRows(document);
    const asinRows = toDailyAmazonAsinRevenueRowsFromDataKiosk(trendRows, {
      expectedMarketplaceId: US_MARKETPLACE_ID,
    });
    logger.log(
      `[amazon-ingest] transformed ${trendRows.length} Data Kiosk trend rows into ${asinRows.length} child-ASIN revenue rows`,
    );
    return asinRows;
  };
}

export function createFetchAsinRowsFromDataKioskQuery(
  env: ResolvedSpApiEnv,
  logger: Pick<Console, "log" | "warn">,
  queryId: string,
  options: AmazonPollOptions = {},
): FetchUsDailyAsinRevenueRows {
  const onRetry = createDataKioskRetryLogger(logger);

  return async (window, childAsins) => {
    logger.log(
      `[amazon-ingest] reusing Data Kiosk query ${queryId} for ${childAsins.length} mapped child ASINs window=${window.since}..${window.until} ...`,
    );
    const queryResult = await awaitDataKioskQuery(env, queryId, {
      onRetry,
      pollTimeoutMs: options.pollTimeoutMs,
      onPoll: (state, elapsedMs) => {
        logger.log(
          `[amazon-ingest] Data Kiosk query ${queryId} status=${state.processingStatus}, waited ${Math.round(elapsedMs / 1000)}s ...`,
        );
      },
    });
    if (queryResult.dataDocumentId === undefined) {
      logger.warn(
        `[amazon-ingest] WARN reused Data Kiosk query ${queryId} finished ${queryResult.processingStatus} with no dataDocumentId for ${childAsins.length} mapped child ASINs window=${window.since}..${window.until}`,
      );
      throw new Error(
        `Data Kiosk query ${queryId} finished ${queryResult.processingStatus} but had no dataDocumentId.`,
      );
    }
    logger.log(
      `[amazon-ingest] reused Data Kiosk query DONE, downloading document ${queryResult.dataDocumentId} ...`,
    );
    const document = await fetchDataKioskDocumentJson(
      env,
      queryResult.dataDocumentId,
      { onRetry },
    );
    const trendRows = extractDataKioskAsinTrendRows(document);
    const asinRows = toDailyAmazonAsinRevenueRowsFromDataKiosk(trendRows, {
      expectedMarketplaceId: US_MARKETPLACE_ID,
    });
    logger.log(
      `[amazon-ingest] transformed ${trendRows.length} reused Data Kiosk trend rows into ${asinRows.length} child-ASIN revenue rows`,
    );
    return asinRows;
  };
}

export function createDefaultFetchDataKioskSummaryRows(
  env: ResolvedSpApiEnv,
  logger: Pick<Console, "log" | "warn">,
  options: AmazonPollOptions = {},
): FetchUsDailySummaryRowsFromDataKiosk {
  const onRetry = createDataKioskRetryLogger(logger);

  return async (window, childAsins) => {
    if (childAsins.length === 0) return [];
    logger.log(
      `[amazon-ingest] requesting Data Kiosk mapped-ASIN daily summary salesAndTrafficTrends for ${childAsins.length} child ASINs window=${window.since}..${window.until} ...`,
    );
    const query = buildDailySummarySalesAndTrafficTrendsQuery({
      since: window.since,
      until: window.until,
      marketplaceId: US_MARKETPLACE_ID,
      childAsins,
    });
    const queryId = await createDataKioskQuery(env, query, { onRetry });
    logger.log(
      `[amazon-ingest] dataKioskSummaryQueryId=${queryId}, polling ...`,
    );
    const queryResult = await awaitDataKioskQuery(env, queryId, {
      onRetry,
      pollTimeoutMs: options.pollTimeoutMs,
      onPoll: (state, elapsedMs) => {
        logger.log(
          `[amazon-ingest] Data Kiosk summary query ${queryId} status=${state.processingStatus}, waited ${Math.round(elapsedMs / 1000)}s ...`,
        );
      },
    });
    if (queryResult.dataDocumentId === undefined) {
      throw new Error(
        `Data Kiosk summary query ${queryId} finished ${queryResult.processingStatus} but had no dataDocumentId.`,
      );
    }
    logger.log(
      `[amazon-ingest] Data Kiosk summary query DONE, downloading document ${queryResult.dataDocumentId} ...`,
    );
    const document = await fetchDataKioskDocumentJson(
      env,
      queryResult.dataDocumentId,
      { onRetry },
    );
    const trendRows = extractDataKioskDailySummaryTrendRows(document);
    const rows = toDailySummaryRevenueRowsFromDataKiosk(trendRows, {
      expectedMarketplaceId: US_MARKETPLACE_ID,
    });
    logger.log(
      `[amazon-ingest] transformed ${trendRows.length} Data Kiosk mapped-ASIN summary trend rows into ${rows.length} daily summary rows`,
    );
    return rows;
  };
}

function compareDailySummaryRows(
  reportsApiRows: readonly DailyAmazonRevenueRow[],
  dataKioskRows: readonly DailyAmazonRevenueRow[],
): RunAmazonDailySummaryComparisonResult["rows"] {
  const reportsByDate = new Map(
    reportsApiRows.map((row) => [row.date, row.totalAmazonRevenue]),
  );
  const dataKioskByDate = new Map(
    dataKioskRows.map((row) => [row.date, row.totalAmazonRevenue]),
  );
  const dates = [
    ...new Set([...reportsByDate.keys(), ...dataKioskByDate.keys()]),
  ].sort();

  return dates.map((date) => {
    const reportsApiRevenue = reportsByDate.get(date) ?? null;
    const dataKioskRevenue = dataKioskByDate.get(date) ?? null;
    const difference =
      reportsApiRevenue !== null && dataKioskRevenue !== null
        ? (
            Number.parseFloat(dataKioskRevenue) -
            Number.parseFloat(reportsApiRevenue)
          ).toFixed(2)
        : null;
    return {
      date,
      reportsApiRevenue,
      dataKioskRevenue,
      difference,
      matches: difference === "0.00",
    };
  });
}

function createDataKioskRetryLogger(
  logger: Pick<Console, "log" | "warn">,
): NonNullable<DataKioskRequestOptions["onRetry"]> {
  return (event): void => {
    const statusLabel =
      event.status === "network" ? "network error" : `HTTP ${event.status}`;
    logger.log(
      `[amazon-ingest] WARN ${statusLabel} on ${event.path} — waiting ${Math.round(event.delayMs / 1000)}s before retry ${event.attempt}/${event.maxAttempts}${formatRetryHeaders(event)}`,
    );
  };
}

function formatRetryHeaders(event: SpApiRetryEvent): string {
  const parts: string[] = [];
  if (event.retryAfterHeader !== null) {
    parts.push(`retry-after=${event.retryAfterHeader}`);
  }
  if (event.rateLimitHeader !== null) {
    parts.push(`x-amzn-RateLimit-Limit=${event.rateLimitHeader}`);
  }
  if (event.requestId !== null) {
    parts.push(`requestId=${event.requestId}`);
  }
  return parts.length > 0 ? ` (${parts.join(", ")})` : "";
}

function logAsinFetchStats(input: {
  window: IngestWindow;
  childAsins: readonly string[];
  asinRows: readonly DailyAmazonAsinRevenueRow[];
  logger: Pick<Console, "log" | "warn">;
}): void {
  const expectedDates = enumerateInclusiveDates(input.window);
  const observedDates = [
    ...new Set(input.asinRows.map((row) => row.date)),
  ].sort();
  const observedAsins = [
    ...new Set(input.asinRows.map((row) => row.childAsin)),
  ].sort();
  input.logger.log(
    `[amazon-ingest] Data Kiosk fetched ${observedDates.length}/${expectedDates.length} dates (${formatRangeList(observedDates)}) and ${observedAsins.length}/${input.childAsins.length} mapped child ASINs (${formatRangeList(observedAsins)})`,
  );
  const missingDates = expectedDates.filter(
    (date) => !observedDates.includes(date),
  );
  if (missingDates.length > 0) {
    input.logger.warn(
      `[amazon-ingest] WARN Data Kiosk product revenue missing ${missingDates.length}/${expectedDates.length} dates: ${formatRangeList(missingDates)}`,
    );
  }
  const observedAsinSet = new Set(observedAsins);
  const missingAsins = input.childAsins.filter(
    (childAsin) => !observedAsinSet.has(childAsin),
  );
  if (missingAsins.length > 0) {
    input.logger.warn(
      `[amazon-ingest] WARN Data Kiosk product revenue missing ${missingAsins.length}/${input.childAsins.length} mapped child ASINs: ${formatRangeList(missingAsins)}`,
    );
  }
}

function formatRangeList(values: readonly string[]): string {
  if (values.length === 0) return "none";
  if (values.length === 1) return values[0] ?? "none";
  return `${values[0]}..${values[values.length - 1]}`;
}

/**
 * Default trailing-7-day window ending **yesterday in
 * `America/Los_Angeles`**. The marketplace timezone matches the day
 * boundaries Amazon reports against for `ATVPDKIKX0DER`.
 *
 * Trailing 7 days (vs. just yesterday) gives ~6 days of headroom
 * over Amazon's ~72h Sales & Traffic restatement window — each
 * scheduled run re-fetches and overwrites the prior days, picking up
 * late B2B settlements and returns. Yesterday-not-today is
 * deliberate: today's row is partial.
 */
export function computeDefaultWindow(now: Date): IngestWindow {
  return computeDefaultIngestWindow(now, DEFAULT_WINDOW_DAYS);
}

/**
 * Hand-rolled CLI window parser. Both `--since` and `--until` must be
 * present together; either-or is rejected so a typo doesn't silently
 * fall back to the default window.
 *
 * Returns `null` when neither flag is present — the caller falls back
 * to `computeDefaultWindow`.
 */
export function parseCliWindow(argv: readonly string[]): IngestWindow | null {
  return parseSharedCliWindow(argv);
}

export function parseDataKioskQueryId(argv: readonly string[]): string | null {
  const flag = "--from-data-kiosk-query";
  const firstIndex = argv.indexOf(flag);
  if (firstIndex === -1) return null;
  if (argv.indexOf(flag, firstIndex + 1) !== -1) {
    throw new Error(`${flag} may only be provided once.`);
  }
  const value = argv[firstIndex + 1];
  if (value === undefined || value.startsWith("--")) {
    throw new Error(`${flag} requires a Data Kiosk query id value.`);
  }
  const trimmed = value.trim();
  if (trimmed === "") {
    throw new Error(`${flag} requires a non-empty Data Kiosk query id value.`);
  }
  return trimmed;
}

/**
 * Validates the resolved env's marketplace list against the US-only
 * scope contract. Non-US marketplaces are filtered (and warned about)
 * — keeps `.env.local` parity with the spike where CA is still listed
 * for exploration purposes. The transform's USD assertion is the hard
 * backstop.
 */
function ensureUsMarketplace(
  env: ResolvedSpApiEnv,
  logger: Pick<Console, "log" | "warn">,
): void {
  if (!env.marketplaceIds.includes(US_MARKETPLACE_ID)) {
    throw new Error(
      `AMAZON_SP_API_MARKETPLACE_IDS must include the US marketplace (${US_MARKETPLACE_ID}); got [${env.marketplaceIds.join(", ")}]. The Amazon ingest is US-only — see docs/data-model.md ("Currency", under daily_summary.total_amazon_revenue).`,
    );
  }
  const nonUs = env.marketplaceIds.filter((id) => id !== US_MARKETPLACE_ID);
  if (nonUs.length > 0) {
    logger.warn(
      `[amazon-ingest] AMAZON_SP_API_MARKETPLACE_IDS includes non-US marketplaces [${nonUs.join(", ")}]; ignoring (US-only ingest). See docs/data-model.md ("Currency", under daily_summary.total_amazon_revenue).`,
    );
  }
}

/**
 * Shared composition used by both the CLI bootstrap and the Vercel
 * cron route. Wires `resolveEnv` → `ensureUsMarketplace` → window
 * resolution → `assertProdSafety` → real DAO + fetcher →
 * `runAmazonIngest`, so there's a single place for the
 * unattended/cron path and the interactive CLI path to share.
 *
 * The optional `resolveEnv`, `createFetchReport`, and `loadDb` seams
 * exist purely for tests; production callers leave them undefined and
 * get the real implementations.
 */
export function runAmazonIngestWithDefaults(
  input: RunAmazonIngestWithDefaultsInput & {
    compareDataKioskSummary: true;
  },
): Promise<RunAmazonDailySummaryComparisonResult>;
export function runAmazonIngestWithDefaults(
  input: RunAmazonIngestWithDefaultsInput & {
    compareDataKioskSummary?: false | undefined;
  },
): Promise<RunAmazonIngestResult>;
export function runAmazonIngestWithDefaults(
  input: RunAmazonIngestWithDefaultsInput,
): Promise<RunAmazonIngestResult | RunAmazonDailySummaryComparisonResult>;
export async function runAmazonIngestWithDefaults(
  input: RunAmazonIngestWithDefaultsInput,
): Promise<RunAmazonIngestResult | RunAmazonDailySummaryComparisonResult> {
  const logger = input.logger ?? console;
  const pollOptions: AmazonPollOptions =
    input.pollTimeoutMs === undefined
      ? {}
      : { pollTimeoutMs: input.pollTimeoutMs };
  const resolveEnvFn = input.resolveEnv ?? resolveEnv;
  const createFetchAsinRowsFn =
    input.createFetchAsinRows ?? createDefaultFetchAsinRows;
  const loadDb =
    input.loadDb ??
    (async () => {
      const mod = await import("../db");
      return mod.db;
    });

  const env = resolveEnvFn();
  ensureUsMarketplace(env, logger);
  logger.log(
    `[amazon-ingest] using SP-API region=${env.region}, baseUrl=${env.baseUrl}`,
  );

  const window =
    input.explicitWindow ?? computeDefaultWindow(input.now ?? new Date());
  logger.log(
    `[amazon-ingest] window=${window.since}..${window.until} (marketplace-local ${MARKETPLACE_TIMEZONE}; ${input.explicitWindow != null ? "from caller" : `default trailing ${DEFAULT_WINDOW_DAYS} days`})`,
  );

  await assertProdSafety({
    databaseUrl: input.databaseUrl,
    target: input.target,
    unattended: input.unattended,
    window,
    isTty: input.isTty,
    prompt: input.prompt,
    prodCommand: "pnpm amazon:ingest:prod",
    logPrefix: "amazon-ingest",
    ...(input.prodHosts !== undefined ? { prodHosts: input.prodHosts } : {}),
  });

  if (
    input.compareDataKioskSummary === true &&
    input.dataKioskQueryId != null
  ) {
    throw new Error(
      "--from-data-kiosk-query cannot be combined with --compare-data-kiosk-summary.",
    );
  }

  logger.log(
    `[amazon-ingest] exchanging refresh token for LWA access token ...`,
  );
  await fetchAccessToken(env);
  logger.log(`[amazon-ingest] LWA access token OK`);

  if (input.compareDataKioskSummary === true) {
    const dao = input.dao ?? createAmazonIngestDao(await loadDb(), logger);
    const childAsins = await dao.listMappedChildAsins();
    const createFetchReportFn =
      input.createFetchReport ?? createDefaultFetchReport;
    const fetchReport = createFetchReportFn(env, logger, pollOptions);
    const createFetchDataKioskSummaryRowsFn =
      input.createFetchDataKioskSummaryRows ??
      createDefaultFetchDataKioskSummaryRows;
    const fetchDataKioskRows = createFetchDataKioskSummaryRowsFn(
      env,
      logger,
      pollOptions,
    );
    logger.log(
      "[amazon-ingest] comparison mode enabled; no daily_summary rows or ingest_runs records will be written",
    );
    return runAmazonDailySummaryComparison({
      window,
      fetchReport,
      fetchDataKioskRows,
      childAsins,
      logger,
    });
  }

  const dao = input.dao ?? createAmazonIngestDao(await loadDb(), logger);
  const resumableDataKioskQueryId =
    input.dataKioskQueryId ??
    (input.resumeTimedOutDataKioskQuery === true
      ? await dao.findLatestTimedOutDataKioskQuery({
          source: SOURCE,
          windowStart: window.since,
          windowEnd: window.until,
        })
      : null);
  if (input.dataKioskQueryId == null && resumableDataKioskQueryId !== null) {
    logger.log(
      `[amazon-ingest] resuming timed-out Data Kiosk query ${resumableDataKioskQueryId} for window=${window.since}..${window.until}`,
    );
  }

  let fetchAsinRows =
    resumableDataKioskQueryId != null
      ? createFetchAsinRowsFromDataKioskQuery(
          env,
          logger,
          resumableDataKioskQueryId,
          pollOptions,
        )
      : createFetchAsinRowsFn(env, logger, pollOptions);
  let fetchDataKioskSummaryRows: FetchUsDailySummaryRowsFromDataKiosk;
  if (input.createFetchDataKioskSummaryRows !== undefined) {
    fetchDataKioskSummaryRows = input.createFetchDataKioskSummaryRows(
      env,
      logger,
      pollOptions,
    );
  } else {
    fetchAsinRows = memoizeAsinRowsFetch(fetchAsinRows);
    fetchDataKioskSummaryRows =
      createDailySummaryRowsFromAsinRows(fetchAsinRows);
  }
  return runAmazonIngest({
    window,
    fetchAsinRows,
    fetchDataKioskSummaryRows,
    dao,
    logger,
  });
}

function memoizeAsinRowsFetch(
  fetchAsinRows: FetchUsDailyAsinRevenueRows,
): FetchUsDailyAsinRevenueRows {
  const cache = new Map<string, Promise<DailyAmazonAsinRevenueRow[]>>();
  return (window, childAsins): Promise<DailyAmazonAsinRevenueRow[]> => {
    const cacheKey = [
      window.since,
      window.until,
      ...[...childAsins].sort(),
    ].join("\u0000");
    const cached = cache.get(cacheKey);
    if (cached !== undefined) return cached;
    const promise = fetchAsinRows(window, childAsins);
    cache.set(cacheKey, promise);
    return promise;
  };
}

function createDailySummaryRowsFromAsinRows(
  fetchAsinRows: FetchUsDailyAsinRevenueRows,
): FetchUsDailySummaryRowsFromDataKiosk {
  return async (window, childAsins): Promise<DailyAmazonRevenueRow[]> => {
    const asinRows = await fetchAsinRows(window, childAsins);
    return toDailySummaryRowsFromAsinRows(asinRows);
  };
}

const entryArg: string | undefined = process.argv[1];
const isDirectInvocation =
  entryArg !== undefined && import.meta.url === pathToFileURL(entryArg).href;

if (isDirectInvocation) {
  void (async (): Promise<void> => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    try {
      const argv = process.argv.slice(2);
      const explicitWindow = parseCliWindow(argv);
      const dataKioskQueryId = parseDataKioskQueryId(argv);
      const result = await runAmazonIngestWithDefaults({
        databaseUrl: process.env["DATABASE_URL"] ?? "",
        target: process.env["INGEST_TARGET"] ?? "dev",
        unattended: process.env["INGEST_PROD_UNATTENDED"] === "1",
        isTty: Boolean(process.stdin.isTTY),
        prompt: (question) => rl.question(question),
        explicitWindow,
        pollTimeoutMs: LOCAL_POLL_TIMEOUT_MS,
        dataKioskQueryId,
        compareDataKioskSummary: argv.includes("--compare-data-kiosk-summary"),
      });
      console.log(formatCliDoneMessage(result));
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[amazon-ingest] failed: ${message}`);
      process.exit(1);
    } finally {
      rl.close();
    }
  })();
}

function formatCliDoneMessage(
  result: RunAmazonIngestResult | RunAmazonDailySummaryComparisonResult,
): string {
  if ("ingestRunId" in result) {
    return `[amazon-ingest] DONE. ingest_runs.id=${result.ingestRunId} status=${result.status} rowsWritten=${result.rowsWritten} window=${result.window.since}..${result.window.until}`;
  }
  return `[amazon-ingest] DONE. status=${result.status} comparisonRows=${result.rowsCompared} mismatches=${result.mismatchCount} dataKioskChildAsins=${result.dataKioskChildAsinCount} window=${result.window.since}..${result.window.until}`;
}
