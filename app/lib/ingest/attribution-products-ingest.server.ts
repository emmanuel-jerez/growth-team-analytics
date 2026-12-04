import * as readline from "node:readline/promises";
import { pathToFileURL } from "node:url";
import { addDays, pacificDateString } from "../time/marketplace-date.server";
import {
  fetchAttributionAdvertisers,
  fetchAttributionAccessToken,
  fetchAttributionReport,
  resolveAttributionEnv,
} from "./attribution-client.server";
import type {
  AttributionReportRow,
  AttributionRetryEvent,
  ResolvedAttributionEnv,
} from "./attribution-client.types";
import { createAttributionProductsIngestDao } from "./attribution-products-dao.server";
import { transformAttributionProductsRows } from "./attribution-products-transform.server";
import {
  ATTRIBUTION_PRODUCTS_SOURCE,
  ATTRIBUTION_PRODUCTS_TIMEZONE,
  AttributionProductsIngestError,
  type AttributionProductPerformanceRow,
  type AttributionProductsIngestDao,
  type FetchAttributionProductsReport,
  type RunAttributionProductsIngestInput,
  type RunAttributionProductsIngestResult,
  type RunAttributionProductsIngestWithDefaultsInput,
} from "./attribution-products.types";
import type { IngestWindow } from "./ingest-lifecycle.types";
import {
  computeDefaultIngestWindow,
  failIngestLifecycle,
  parseCliWindow as parseSharedCliWindow,
  startIngestLifecycle,
} from "./ingest-lifecycle.server";
import { assertProdSafety } from "./prod-safety.server";

export { PROD_DB_HOSTS } from "./prod-safety.server";

const ERROR_MESSAGE_MAX_BYTES = 1024;
export const ATTRIBUTION_PRODUCTS_RESTATEMENT_DAYS = 16;
export const ATTRIBUTION_PRODUCTS_HISTORY_DAYS = 90;

export const ATTRIBUTION_PRODUCTS_METRICS: string = [
  "attributedDetailPageViewsClicks14d",
  "attributedAddToCartClicks14d",
  "attributedPurchases14d",
  "unitsSold14d",
  "attributedSales14d",
  "brandHaloDetailPageViewsClicks14d",
  "brandHaloAttributedAddToCartClicks14d",
  "brandHaloAttributedPurchases14d",
  "brandHaloUnitsSold14d",
  "brandHaloAttributedSales14d",
].join(",");

function assertRowsWithinIngestWindow(
  rows: readonly AttributionProductPerformanceRow[],
  window: IngestWindow,
): void {
  const outOfWindowRow = rows.find(
    (row) => row.date < window.since || row.date > window.until,
  );
  if (outOfWindowRow) {
    throw new Error(
      `Attribution PRODUCTS returned row date ${outOfWindowRow.date} outside requested window ${window.since}..${window.until}.`,
    );
  }
}

export async function runAttributionProductsIngest(
  input: RunAttributionProductsIngestInput,
): Promise<RunAttributionProductsIngestResult> {
  const { window, fetchReport, dao } = input;
  const logger = input.logger ?? console;
  const { ingestRunId } = await startIngestLifecycle({
    dao,
    source: ATTRIBUTION_PRODUCTS_SOURCE,
    window,
    logPrefix: "attribution-products-ingest",
    logger,
  });

  try {
    const apiRows: AttributionReportRow[] = await fetchReport(window);
    const { rows, duplicatesCollapsed } =
      transformAttributionProductsRows(apiRows);
    assertRowsWithinIngestWindow(rows, window);
    logger.log(
      `[attribution-products-ingest] transform produced ${rows.length} rows; duplicatesCollapsed=${duplicatesCollapsed}`,
    );
    const { rowsWritten } = await dao.commitSuccess({
      runId: ingestRunId,
      window,
      rows,
      sourceAsOf: undefined,
    });
    logger.log(
      `[attribution-products-ingest] ingest_runs.id=${ingestRunId} succeeded; rowsWritten=${rowsWritten}`,
    );
    return {
      ingestRunId,
      status: "succeeded",
      rowsWritten,
      duplicatesCollapsed,
      window,
    };
  } catch (error: unknown) {
    const errorMessage = await failIngestLifecycle({
      dao,
      ingestRunId,
      error,
      logPrefix: "attribution-products-ingest",
      logger,
      maxErrorBytes: ERROR_MESSAGE_MAX_BYTES,
    });
    throw new AttributionProductsIngestError(
      `Attribution PRODUCTS ingest run ${ingestRunId} failed: ${errorMessage}`,
      ingestRunId,
      error,
    );
  }
}

export function createDefaultFetchAttributionProductsReport(
  env: ResolvedAttributionEnv,
  logger: Pick<Console, "log" | "warn">,
  onRetry?: (event: AttributionRetryEvent) => void,
): FetchAttributionProductsReport {
  const retryHandler =
    onRetry ??
    ((event: AttributionRetryEvent): void => {
      const statusLabel =
        event.status === "network" ? "network error" : `HTTP ${event.status}`;
      logger.log(
        `[attribution-products-ingest] WARN ${statusLabel} on ${event.path} — waiting ${Math.round(event.delayMs / 1000)}s before retry ${event.attempt}/${event.maxAttempts}`,
      );
    });

  return async (window: IngestWindow): Promise<AttributionReportRow[]> => {
    const startDate: string = window.since.replaceAll("-", "");
    const endDate: string = window.until.replaceAll("-", "");
    const advertisers = await fetchAttributionAdvertisers(env, {
      onRetry: retryHandler,
    });
    if (advertisers.length === 0) {
      throw new Error(
        "Attribution PRODUCTS cannot run because the profile returned no advertisers.",
      );
    }
    const advertiserIds: string = advertisers
      .map((advertiser) => advertiser.advertiserId)
      .join(",");
    logger.log(
      `[attribution-products-ingest] fetching POST /attribution/report (PRODUCTS, implicit ADGROUP, advertisers=${advertisers.length}) ${startDate}..${endDate}`,
    );
    const rows: AttributionReportRow[] = await fetchAttributionReport(
      env,
      {
        reportType: "PRODUCTS",
        startDate,
        endDate,
        metrics: ATTRIBUTION_PRODUCTS_METRICS,
        advertiserIds,
      },
      { onRetry: retryHandler },
    );
    logger.log(
      `[attribution-products-ingest] received ${rows.length} report rows`,
    );
    return rows;
  };
}

export function computeDefaultAttributionProductsWindow(
  now: Date,
): IngestWindow {
  return computeDefaultIngestWindow(now, ATTRIBUTION_PRODUCTS_RESTATEMENT_DAYS);
}

export function parseAttributionProductsCliWindow(
  argv: readonly string[],
): IngestWindow | null {
  return parseSharedCliWindow(argv);
}

export function validateAttributionProductsWindow(
  window: IngestWindow,
  now: Date,
): void {
  const today: string = pacificDateString(now);
  const latestCompleteDay: string = addDays(today, -1);
  const earliestSupportedDay: string = addDays(
    today,
    -ATTRIBUTION_PRODUCTS_HISTORY_DAYS,
  );
  if (window.since > window.until) {
    throw new Error(
      `Attribution PRODUCTS --since (${window.since}) must be on or before --until (${window.until}).`,
    );
  }
  if (window.until > latestCompleteDay) {
    throw new Error(
      `Attribution PRODUCTS --until must be no later than the last complete ${ATTRIBUTION_PRODUCTS_TIMEZONE} day (${latestCompleteDay}).`,
    );
  }
  if (window.since < earliestSupportedDay) {
    throw new Error(
      `Attribution PRODUCTS --since must be within the API's verified ${ATTRIBUTION_PRODUCTS_HISTORY_DAYS}-day history (earliest ${earliestSupportedDay}).`,
    );
  }
}

export async function runAttributionProductsIngestWithDefaults(
  input: RunAttributionProductsIngestWithDefaultsInput,
): Promise<RunAttributionProductsIngestResult> {
  const logger = input.logger ?? console;
  const now: Date = input.now ?? new Date();
  const window: IngestWindow =
    input.explicitWindow ?? computeDefaultAttributionProductsWindow(now);
  validateAttributionProductsWindow(window, now);

  const resolveEnvFn = input.resolveEnv ?? resolveAttributionEnv;
  const createFetchReportFn =
    input.createFetchReport ??
    ((env, log) =>
      createDefaultFetchAttributionProductsReport(env, log, input.onRetry));
  const loadDb =
    input.loadDb ??
    (async () => {
      const mod = await import("../db");
      return mod.db;
    });
  const env: ResolvedAttributionEnv = resolveEnvFn();

  logger.log(
    `[attribution-products-ingest] using Attribution baseUrl=${env.baseUrl}, profileId=${env.profileId}`,
  );
  logger.log(
    `[attribution-products-ingest] window=${window.since}..${window.until} (${ATTRIBUTION_PRODUCTS_TIMEZONE}; ${input.explicitWindow != null ? "from caller" : `default trailing ${ATTRIBUTION_PRODUCTS_RESTATEMENT_DAYS} days`})`,
  );

  await assertProdSafety({
    databaseUrl: input.databaseUrl,
    target: input.target,
    unattended: input.unattended,
    window,
    isTty: input.isTty,
    prompt: input.prompt,
    prodCommand: "pnpm attribution:products:ingest:prod",
    logPrefix: "attribution-products-ingest",
    ...(input.prodHosts !== undefined ? { prodHosts: input.prodHosts } : {}),
  });

  logger.log(
    `[attribution-products-ingest] exchanging refresh token for Ads LWA access token ...`,
  );
  await fetchAttributionAccessToken(env);
  logger.log(`[attribution-products-ingest] Ads LWA access token OK`);

  const dao: AttributionProductsIngestDao =
    input.dao ?? createAttributionProductsIngestDao(await loadDb());
  const fetchReport: FetchAttributionProductsReport = createFetchReportFn(
    env,
    logger,
  );
  return runAttributionProductsIngest({
    window,
    fetchReport,
    dao,
    logger,
  });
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
      const explicitWindow = parseAttributionProductsCliWindow(
        process.argv.slice(2),
      );
      const result = await runAttributionProductsIngestWithDefaults({
        databaseUrl: process.env["DATABASE_URL"] ?? "",
        target: process.env["INGEST_TARGET"] ?? "dev",
        unattended: process.env["INGEST_PROD_UNATTENDED"] === "1",
        isTty: Boolean(process.stdin.isTTY),
        prompt: (question) => rl.question(question),
        explicitWindow,
      });
      console.log(
        `[attribution-products-ingest] DONE. ingest_runs.id=${result.ingestRunId} status=${result.status} rowsWritten=${result.rowsWritten} duplicatesCollapsed=${result.duplicatesCollapsed} window=${result.window.since}..${result.window.until}`,
      );
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[attribution-products-ingest] failed: ${message}`);
      process.exit(1);
    } finally {
      rl.close();
    }
  })();
}
