import * as readline from "node:readline/promises";
import { pathToFileURL } from "node:url";
import {
  addDays,
  MARKETPLACE_TIMEZONE,
  pacificDateString,
} from "../time/marketplace-date.server";
import { invalidateCroSplitTestReportCache } from "../attribution/cro-split-test-report-cache.server";
import { assertProdSafety } from "./prod-safety.server";
import type { IngestWindow } from "./amazon-ingest.types";
import {
  fetchAdCreatives,
  fetchAdInsights,
  resolveMetaEnv,
} from "./meta-marketing-client.server";
import {
  buildMetaUrlCoverageIngestAlert,
  formatMetaUrlCoverageAlertSummary,
} from "../meta-url-coverage/coverage-alerts";
import type {
  MetaAdCreative,
  MetaAdInsightsRow,
  MetaBusinessUseCaseUsage,
  MetaBusinessUseCaseUsageEntry,
  MetaRetryEvent,
  ResolvedMetaEnv,
} from "./meta-marketing-client.types";
import { createMetaUrlMatchedSpendIngestDao } from "./meta-url-matched-spend-dao.server";
import { transformMetaUrlMatchedSpend } from "./meta-url-matched-spend-transform.server";
import { extractMetaCreativeDestinationUrls } from "./meta-creative-url.server";
import {
  META_ADS_SOURCE,
  MetaUrlMatchedSpendIngestError,
  type FetchMetaAdCreatives,
  type FetchMetaAdInsights,
  type RunMetaUrlMatchedSpendIngestInput,
  type RunMetaUrlMatchedSpendIngestResult,
  type RunMetaUrlMatchedSpendIngestWithDefaultsInput,
} from "./meta-url-matched-spend.types";

export {
  buildDailyAdGroupPerformanceUpsert,
  buildDailyAdPerformanceUpsert,
  createMetaUrlMatchedSpendIngestDao,
} from "./meta-url-matched-spend-dao.server";
export { PROD_DB_HOSTS } from "./prod-safety.server";

const ERROR_MESSAGE_MAX_BYTES = 1024;
const DEFAULT_WINDOW_DAYS = 7;
export const META_CREATIVE_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1_000;
export const META_CREATIVE_CACHE_RETENTION_MS = 90 * 24 * 60 * 60 * 1_000;

export async function runMetaUrlMatchedSpendIngest(
  input: RunMetaUrlMatchedSpendIngestInput,
): Promise<RunMetaUrlMatchedSpendIngestResult> {
  const {
    window,
    fetchAdInsights: fetchInsightsFn,
    fetchAdCreatives: fetchCreativesFn,
    dao,
  } = input;
  const logger = input.logger ?? console;
  const now = input.now ?? new Date();

  const { id: ingestRunId } = await dao.startRun({
    source: META_ADS_SOURCE,
    windowStart: window.since,
    windowEnd: window.until,
  });
  logger.log(
    `[meta-url-spend-ingest] started ingest_runs.id=${ingestRunId} source=${META_ADS_SOURCE} window=${window.since}..${window.until}`,
  );

  try {
    const [mappings, adGroupMappings] = await Promise.all([
      dao.listDestinationUrlMappings(),
      dao.listMetaAdGroupUrlMappings(),
    ]);
    const adRows = await fetchInsightsFn(window);
    const fallbackAdIds = collectCreativeFallbackAdIds(adRows);
    const cachedEntries = input.forceCreativeRefresh
      ? []
      : await dao.listFreshCreativeCache(
          fallbackAdIds,
          new Date(now.getTime() - META_CREATIVE_CACHE_TTL_MS),
        );
    const cachedByAdId = new Map(
      cachedEntries.map((entry) => [entry.adId, entry.creatives]),
    );
    const refreshedEntries: Array<{
      adId: string;
      creatives: MetaAdCreative[];
      fetchedAt: Date;
    }> = [];
    const fetchCreativesWithCache: FetchMetaAdCreatives = async (adId) => {
      const cached = cachedByAdId.get(adId);
      if (cached !== undefined) return cached;
      const creatives = await fetchCreativesFn(adId);
      refreshedEntries.push({ adId, creatives, fetchedAt: now });
      return creatives;
    };
    const {
      rows,
      adGroupRows,
      staleAdGroupCleanupRows,
      coverageDiagnostics,
      stats,
    } = await transformMetaUrlMatchedSpend({
      adRows,
      mappings,
      adGroupMappings,
      fetchAdCreatives: fetchCreativesWithCache,
      logger,
    });
    stats.creativeCacheHits = cachedEntries.length;
    stats.creativeCacheMisses = fallbackAdIds.length - cachedEntries.length;
    stats.creativeUpstreamCalls = refreshedEntries.length;
    stats.creativeRetries = input.creativeRetryCount?.() ?? 0;
    stats.unresolvedCreativeAds = [
      ...cachedEntries,
      ...refreshedEntries,
    ].filter((entry) =>
      entry.creatives.every(
        (creative) => extractMetaCreativeDestinationUrls(creative).length === 0,
      ),
    ).length;
    await dao.upsertCreativeCache(
      refreshedEntries,
      new Date(now.getTime() - META_CREATIVE_CACHE_RETENTION_MS),
    );
    logger.log(
      `[meta-url-spend-ingest] transform produced ${rows.length} product rows, ${adGroupRows.length} ad-group rows, and ${coverageDiagnostics.length} coverage diagnostic rows; adsRead=${stats.adsRead}; spendBearingAds=${stats.spendBearingAds}; matchedAds=${stats.matchedAds}; unmappedSpendBearingAds=${stats.unmappedSpendBearingAds}; ambiguousSpendBearingAds=${stats.ambiguousSpendBearingAds}; adGroupMatchedAds=${stats.adGroupMatchedAds}; adGroupUnmappedSpendBearingAds=${stats.adGroupUnmappedSpendBearingAds}; adGroupAmbiguousSpendBearingAds=${stats.adGroupAmbiguousSpendBearingAds}; creativeCacheHits=${stats.creativeCacheHits}; creativeCacheMisses=${stats.creativeCacheMisses}; creativeUpstreamCalls=${stats.creativeUpstreamCalls}; creativeRetries=${stats.creativeRetries}; unresolvedCreativeAds=${stats.unresolvedCreativeAds}`,
    );

    const {
      rowsWritten,
      adGroupRowsWritten,
      staleAdGroupCleanupTargets,
      coverageDiagnosticsWritten,
    } = await dao.commitSuccess({
      runId: ingestRunId,
      rows,
      adGroupRows,
      staleAdGroupCleanupRows,
      coverageDiagnostics,
      sourceAsOf: undefined,
    });
    logger.log(
      `[meta-url-spend-ingest] ingest_runs.id=${ingestRunId} succeeded; rowsWritten=${rowsWritten}; adGroupRowsWritten=${adGroupRowsWritten}; staleAdGroupCleanupTargets=${staleAdGroupCleanupTargets}; coverageDiagnosticsWritten=${coverageDiagnosticsWritten}`,
    );
    invalidateCroSplitTestReportCache();
    return {
      ingestRunId,
      status: "succeeded",
      rowsWritten,
      adGroupRowsWritten,
      staleAdGroupCleanupTargets,
      coverageDiagnosticsWritten,
      stats,
      window,
    };
  } catch (error: unknown) {
    const errorMessage = truncateBytes(
      error instanceof Error ? error.message : String(error),
      ERROR_MESSAGE_MAX_BYTES,
    );
    await dao.commitFailure({ runId: ingestRunId, errorMessage });
    logger.log(
      `[meta-url-spend-ingest] ingest_runs.id=${ingestRunId} FAILED: ${errorMessage}`,
    );
    throw new MetaUrlMatchedSpendIngestError(
      `Meta URL-matched spend ingest run ${ingestRunId} failed: ${errorMessage}`,
      ingestRunId,
      error,
    );
  }
}

function collectCreativeFallbackAdIds(
  adRows: readonly MetaAdInsightsRow[],
): string[] {
  const adIds = new Set<string>();
  for (const row of adRows) {
    const spend = Number.parseFloat(row.spend);
    if (!Number.isFinite(spend) || spend < 0) continue;
    if (extractMetaCreativeDestinationUrls(row).length === 0) {
      adIds.add(row.ad_id);
    }
  }
  return [...adIds];
}

export function createDefaultFetchAdInsights(
  env: ResolvedMetaEnv,
  logger: Pick<Console, "log" | "warn">,
  onRetry?: (event: MetaRetryEvent) => void,
): FetchMetaAdInsights {
  return async (window: IngestWindow): Promise<MetaAdInsightsRow[]> => {
    logger.log(
      `[meta-url-spend-ingest] fetching Meta ad insights ${window.since}..${window.until}`,
    );
    return fetchAdInsights(env, window, { onRetry });
  };
}

export function createDefaultFetchAdCreatives(
  env: ResolvedMetaEnv,
  onRetry?: (event: MetaRetryEvent) => void,
): FetchMetaAdCreatives {
  return async (adId: string): Promise<MetaAdCreative[]> =>
    fetchAdCreatives(env, adId, { onRetry });
}

export function logMetaRetryEvent(
  logger: Pick<Console, "warn">,
  event: MetaRetryEvent,
): void {
  logger.warn(
    `[meta-url-spend-ingest] Meta request retry path=${event.path} status=${String(event.status)} attempt=${event.attempt}/${event.maxAttempts} delayMs=${event.delayMs} retryAfter=${event.retryAfterHeader ?? "none"} businessUseCaseUsage=${formatMetaBusinessUseCaseUsage(event.businessUseCaseUsage)}`,
  );
}

export function formatMetaBusinessUseCaseUsage(
  usage: MetaBusinessUseCaseUsage | null,
): string {
  if (usage === null) return "none";
  if (usage.entries.length === 0) return usage.rawHeader;
  return usage.entries.map(formatMetaBusinessUseCaseUsageEntry).join("; ");
}

function formatMetaBusinessUseCaseUsageEntry(
  entry: MetaBusinessUseCaseUsageEntry,
): string {
  return [
    `businessObjectId=${entry.businessObjectId}`,
    `type=${entry.type ?? "unknown"}`,
    `call_count=${formatNullableNumber(entry.callCount)}`,
    `total_cputime=${formatNullableNumber(entry.totalCpuTime)}`,
    `total_time=${formatNullableNumber(entry.totalTime)}`,
    `estimated_time_to_regain_access=${formatNullableNumber(entry.estimatedTimeToRegainAccess)}`,
    `ads_api_access_tier=${entry.adsApiAccessTier ?? "unknown"}`,
  ].join(",");
}

function formatNullableNumber(value: number | null): string {
  return value === null ? "unknown" : String(value);
}

export function computeDefaultWindow(now: Date): IngestWindow {
  const until = pacificDateString(now);
  const since = addDays(until, -(DEFAULT_WINDOW_DAYS - 1));
  return { since, until };
}

export function parseCliWindow(argv: readonly string[]): IngestWindow | null {
  const sinceIdx = argv.indexOf("--since");
  const untilIdx = argv.indexOf("--until");
  if (sinceIdx === -1 && untilIdx === -1) return null;
  if (sinceIdx === -1 || untilIdx === -1) {
    throw new Error(
      "`--since` and `--until` must be provided together (e.g. `--since 2026-01-01 --until 2026-01-31`).",
    );
  }
  const since = argv[sinceIdx + 1];
  const until = argv[untilIdx + 1];
  if (since === undefined || until === undefined) {
    throw new Error("`--since` and `--until` each require a YYYY-MM-DD value.");
  }
  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  if (!datePattern.test(since) || !datePattern.test(until)) {
    throw new Error(
      `--since and --until must be YYYY-MM-DD; got --since=${since} --until=${until}.`,
    );
  }
  if (since > until) {
    throw new Error(
      `--since (${since}) must be on or before --until (${until}).`,
    );
  }
  return { since, until };
}

function truncateBytes(value: string, maxBytes: number): string {
  const encoder = new TextEncoder();
  const encoded = encoder.encode(value);
  if (encoded.byteLength <= maxBytes) return value;
  const decoder = new TextDecoder("utf-8", { fatal: false });
  return decoder.decode(encoded.slice(0, maxBytes));
}

export async function runMetaUrlMatchedSpendIngestWithDefaults(
  input: RunMetaUrlMatchedSpendIngestWithDefaultsInput,
): Promise<RunMetaUrlMatchedSpendIngestResult> {
  const logger = input.logger ?? console;
  let creativeRetries = 0;
  const resolveEnvFn = input.resolveEnv ?? resolveMetaEnv;
  const loadDb =
    input.loadDb ??
    (async () => {
      const mod = await import("../db");
      return mod.db;
    });

  const env = resolveEnvFn();
  const onRetry =
    input.onRetry ??
    ((event: MetaRetryEvent) => logMetaRetryEvent(logger, event));
  const trackedOnRetry = (event: MetaRetryEvent): void => {
    creativeRetries += 1;
    onRetry(event);
  };
  const fetchInsightsFn =
    input.createFetchAdInsights !== undefined
      ? input.createFetchAdInsights(env, logger)
      : createDefaultFetchAdInsights(env, logger, onRetry);
  const fetchCreativesFn =
    input.createFetchAdCreatives !== undefined
      ? input.createFetchAdCreatives(env)
      : createDefaultFetchAdCreatives(env, trackedOnRetry);
  logger.log(
    `[meta-url-spend-ingest] using Meta baseUrl=${env.baseUrl}, adAccountId=${env.adAccountId}`,
  );

  const window =
    input.explicitWindow ?? computeDefaultWindow(input.now ?? new Date());
  logger.log(
    `[meta-url-spend-ingest] window=${window.since}..${window.until} (marketplace-local ${MARKETPLACE_TIMEZONE}; ${input.explicitWindow != null ? "from caller" : `default trailing ${DEFAULT_WINDOW_DAYS} days`})`,
  );

  await assertProdSafety({
    databaseUrl: input.databaseUrl,
    target: input.target,
    unattended: input.unattended,
    window,
    isTty: input.isTty,
    prompt: input.prompt,
    prodCommand: "pnpm meta:url-spend:ingest:prod",
    logPrefix: "meta-url-spend-ingest",
    ...(input.prodHosts !== undefined ? { prodHosts: input.prodHosts } : {}),
  });

  const dao = input.dao ?? createMetaUrlMatchedSpendIngestDao(await loadDb());
  return runMetaUrlMatchedSpendIngest({
    window,
    fetchAdInsights: fetchInsightsFn,
    fetchAdCreatives: fetchCreativesFn,
    dao,
    logger,
    ...(input.now !== undefined ? { now: input.now } : {}),
    ...(input.forceCreativeRefresh !== undefined
      ? { forceCreativeRefresh: input.forceCreativeRefresh }
      : {}),
    creativeRetryCount: () => creativeRetries,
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
      const explicitWindow = parseCliWindow(process.argv.slice(2));
      const result = await runMetaUrlMatchedSpendIngestWithDefaults({
        databaseUrl: process.env["DATABASE_URL"] ?? "",
        target: process.env["INGEST_TARGET"] ?? "dev",
        unattended: process.env["INGEST_PROD_UNATTENDED"] === "1",
        isTty: Boolean(process.stdin.isTTY),
        prompt: (question) => rl.question(question),
        explicitWindow,
        forceCreativeRefresh: process.argv.includes("--force-creative-refresh"),
      });
      const coverageAlert = buildMetaUrlCoverageIngestAlert({
        stats: result.stats,
        coverageDiagnosticsWritten: result.coverageDiagnosticsWritten,
      });
      console.log(
        `[meta-url-spend-ingest] DONE. ingest_runs.id=${result.ingestRunId} status=${result.status} rowsWritten=${result.rowsWritten} adGroupRowsWritten=${result.adGroupRowsWritten} staleAdGroupCleanupTargets=${result.staleAdGroupCleanupTargets} coverageDiagnosticsWritten=${result.coverageDiagnosticsWritten} matchedAds=${result.stats.matchedAds} unmappedSpendBearingAds=${result.stats.unmappedSpendBearingAds} ambiguousSpendBearingAds=${result.stats.ambiguousSpendBearingAds} coverageWarnings=${formatMetaUrlCoverageAlertSummary(coverageAlert)} window=${result.window.since}..${result.window.until}`,
      );
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[meta-url-spend-ingest] failed: ${message}`);
      process.exit(1);
    } finally {
      rl.close();
    }
  })();
}
