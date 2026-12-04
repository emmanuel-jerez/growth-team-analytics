/**
 * Amazon Attribution → `daily_attribution_performance` ingest
 * orchestrator. Counterpart to `amazon-ingest.server.ts`.
 *
 * Flow per invocation:
 *   1. Resolve the marketplace-local window (default trailing 7 days
 *      ending yesterday in `America/Los_Angeles`; overridable via
 *      `--since YYYY-MM-DD --until YYYY-MM-DD`). The 7-day window
 *      mirrors Amazon Attribution's last-click model — every run
 *      restates prior days as late conversions are attributed.
 *   2. Insert an `ingest_runs` row with `status='running'` (outside
 *      the success/failure write batch — the audit trail exists even
 *      if the report fetch itself blows up).
 *   3. Fetch `POST /attribution/report` (`PERFORMANCE`,
 *      `groupBy=ADGROUP`) via the shared client, normalize the rows
 *      against `AttributionReportEntry`, run them through the pure
 *      transform (which drops unstructured names per spike Q2/Q4).
 *   4. On success: in a single Neon HTTP batch, upsert each row into
 *      `daily_attribution_performance` (PK
 *      `(date, canonical_ad_group_key, publisher)`) and flip `ingest_runs` to
 *      `succeeded`.
 *   5. On any failure: flip `ingest_runs` to `failed` with a
 *      truncated error message; rethrow.
 *
 * Dependency-injected (`fetchReport`, `dao`, `logger`) so the unit
 * test can drive it without any network or DB. The CLI entry composes
 * the real implementations.
 */

import * as readline from "node:readline/promises";
import { pathToFileURL } from "node:url";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { invalidateCroSplitTestReportCache } from "../attribution/cro-split-test-report-cache.server";
import { dailyAttributionPerformance, ingestRuns } from "../db/schema";
import type { Database } from "../db";
import { MARKETPLACE_TIMEZONE } from "../time/marketplace-date.server";
import {
  fetchAttributionAccessToken,
  fetchAttributionReport as fetchAttributionReportRaw,
  resolveAttributionEnv,
  type AttributionRetryEvent,
  type ResolvedAttributionEnv,
} from "./attribution-client.server";
import type { AttributionReportRow } from "./attribution-client.types";
import { transformAttributionRows } from "./attribution-transform.server";
import type {
  AttributionPerformanceRow,
  AttributionReportEntry,
} from "./attribution-transform.types";
import {
  ATTRIBUTION_SOURCE,
  AttributionIngestError,
  type AttributionIngestDao,
  type FetchAttributionReport,
  type RunAttributionIngestInput,
  type RunAttributionIngestResult,
  type RunAttributionIngestWithDefaultsInput,
} from "./attribution-ingest.types";
import type { IngestWindow } from "./amazon-ingest.types";
import {
  computeDefaultIngestWindow,
  failIngestLifecycle,
  parseCliWindow as parseSharedCliWindow,
  startIngestLifecycle,
} from "./ingest-lifecycle.server";
import { assertProdSafety } from "./prod-safety.server";

export { PROD_DB_HOSTS } from "./prod-safety.server";

const ERROR_MESSAGE_MAX_BYTES = 1024;
const DEFAULT_WINDOW_DAYS = 7;
const UPSERT_BATCH_SIZE = 500;

const ATTRIBUTION_METRICS: string = [
  "Click-throughs",
  "attributedDetailPageViewsClicks14d",
  "attributedAddToCartClicks14d",
  "attributedPurchases14d",
  "unitsSold14d",
  "attributedSales14d",
  "totalAttributedSales14d",
  "brb_bonus_amount",
].join(",");

const reportEntrySchema = z
  .object({
    date: z.string(),
    campaignId: z.string(),
    adGroupId: z.string(),
    publisher: z.string().nullish(),
    advertiserName: z.string().nullish(),
    "Click-throughs": z.string(),
    attributedDetailPageViewsClicks14d: z.string(),
    attributedAddToCartClicks14d: z.string(),
    attributedPurchases14d: z.string(),
    unitsSold14d: z.string(),
    attributedSales14d: z.string(),
    totalAttributedSales14d: z.string(),
    brb_bonus_amount: z.string().nullable().optional(),
  })
  .passthrough();

export async function runAttributionIngest(
  input: RunAttributionIngestInput,
): Promise<RunAttributionIngestResult> {
  const { window, fetchReport, dao } = input;
  const logger = input.logger ?? console;

  const { ingestRunId } = await startIngestLifecycle({
    dao,
    source: ATTRIBUTION_SOURCE,
    window,
    logPrefix: "attribution-ingest",
    logger,
  });

  try {
    const apiRows: AttributionReportRow[] = await fetchReport(window);
    const entries: AttributionReportEntry[] = [];
    let droppedNullPublisher: number = 0;
    for (const apiRow of apiRows) {
      const parsed: AttributionReportEntry | null = parseEntry(apiRow);
      if (parsed === null) {
        droppedNullPublisher += 1;
        continue;
      }
      entries.push(parsed);
    }
    const { rows, droppedUnstructured } = transformAttributionRows(entries);
    logger.log(
      `[attribution-ingest] transform produced ${rows.length} rows; droppedUnstructured=${droppedUnstructured}; droppedNullPublisher=${droppedNullPublisher}`,
    );

    const { rowsWritten } = await dao.commitSuccess({
      runId: ingestRunId,
      rows,
      sourceAsOf: undefined,
    });
    logger.log(
      `[attribution-ingest] ingest_runs.id=${ingestRunId} succeeded; rowsWritten=${rowsWritten}`,
    );
    invalidateCroSplitTestReportCache();
    return {
      ingestRunId,
      status: "succeeded",
      rowsWritten,
      droppedUnstructured,
      droppedNullPublisher,
      window,
    };
  } catch (error: unknown) {
    const errorMessage = await failIngestLifecycle({
      dao,
      ingestRunId,
      error,
      logPrefix: "attribution-ingest",
      logger,
      maxErrorBytes: ERROR_MESSAGE_MAX_BYTES,
    });
    throw new AttributionIngestError(
      `Attribution ingest run ${ingestRunId} failed: ${errorMessage}`,
      ingestRunId,
      error,
    );
  }
}

/**
 * Validates the API row shape and returns a normalized entry, or
 * `null` if `publisher` is null/undefined/empty. Null publishers
 * occur in the live API for untagged traffic and can't be persisted
 * because `(date, ad_group_id, publisher)` is the table PK — the
 * caller drops them with a separate counter.
 */
function parseEntry(raw: AttributionReportRow): AttributionReportEntry | null {
  const parsed = reportEntrySchema.safeParse(raw);
  if (!parsed.success) {
    const issues: string = parsed.error.issues
      .map((issue: z.ZodIssue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(
      `Attribution report row failed validation — ${issues}. Raw row: ${JSON.stringify(raw).slice(0, 200)}`,
    );
  }
  const d = parsed.data;
  if (
    d.publisher === undefined ||
    d.publisher === null ||
    d.publisher.length === 0
  ) {
    return null;
  }
  const entry: AttributionReportEntry = {
    date: d.date,
    campaignId: d.campaignId,
    adGroupId: d.adGroupId,
    publisher: d.publisher,
    "Click-throughs": d["Click-throughs"],
    attributedDetailPageViewsClicks14d: d.attributedDetailPageViewsClicks14d,
    attributedAddToCartClicks14d: d.attributedAddToCartClicks14d,
    attributedPurchases14d: d.attributedPurchases14d,
    unitsSold14d: d.unitsSold14d,
    attributedSales14d: d.attributedSales14d,
    totalAttributedSales14d: d.totalAttributedSales14d,
  };
  if (d.advertiserName !== undefined && d.advertiserName !== null) {
    entry.advertiserName = d.advertiserName;
  }
  if (d.brb_bonus_amount !== undefined && d.brb_bonus_amount !== null) {
    entry.brb_bonus_amount = d.brb_bonus_amount;
  }
  return entry;
}

/**
 * Default DAO that wires the orchestrator to the real Neon-backed
 * Drizzle client. Upserts are chunked into batches of 500 to stay
 * within Neon's per-batch statement-count limits; the final batch
 * carries the `ingest_runs` finalize so the run flips to `succeeded`
 * atomically with the last chunk.
 */
export function createAttributionIngestDao(db: Database): AttributionIngestDao {
  return {
    async startRun({ source, windowStart, windowEnd }) {
      const inserted = await db
        .insert(ingestRuns)
        .values({
          source,
          windowStart,
          windowEnd,
          status: "running",
        })
        .returning({ id: ingestRuns.id });
      const row = inserted[0];
      if (row === undefined) {
        throw new Error(
          "ingest_runs insert returned no rows; cannot proceed without a run id.",
        );
      }
      return { id: row.id };
    },

    async commitSuccess({ runId, rows, sourceAsOf }) {
      const finalize = db
        .update(ingestRuns)
        .set({
          status: "succeeded",
          rowsWritten: rows.length,
          finishedAt: new Date(),
          sourceAsOf: sourceAsOf !== undefined ? new Date(sourceAsOf) : null,
          errorMessage: null,
        })
        .where(eq(ingestRuns.id, runId));

      if (rows.length === 0) {
        await finalize;
        return { rowsWritten: 0 };
      }

      const upserts = rows.map((row: AttributionPerformanceRow) =>
        buildAttributionUpsert(db, row),
      );
      const chunks: (typeof upserts)[] = [];
      for (let i = 0; i < upserts.length; i += UPSERT_BATCH_SIZE) {
        chunks.push(upserts.slice(i, i + UPSERT_BATCH_SIZE));
      }
      // Send all but the last chunk on their own; bundle the last
      // chunk with the finalize so the run flip rides the last batch.
      for (let i = 0; i < chunks.length - 1; i += 1) {
        const chunk = chunks[i];
        if (chunk === undefined || chunk.length === 0) continue;
        const [first, ...rest] = chunk;
        if (first === undefined) continue;
        await db.batch([first, ...rest]);
      }
      const last = chunks[chunks.length - 1];
      if (last === undefined || last.length === 0) {
        await finalize;
        return { rowsWritten: rows.length };
      }
      const [firstLast, ...restLast] = last;
      if (firstLast === undefined) {
        await finalize;
        return { rowsWritten: rows.length };
      }
      await db.batch([firstLast, ...restLast, finalize]);
      return { rowsWritten: rows.length };
    },

    async commitFailure({ runId, errorMessage }) {
      await db
        .update(ingestRuns)
        .set({
          status: "failed",
          finishedAt: new Date(),
          errorMessage,
        })
        .where(eq(ingestRuns.id, runId));
    },
  };
}

/**
 * Builds the per-row upsert into `daily_attribution_performance`. On
 * conflict `(date, canonical_ad_group_key, publisher)` every metric
 * column and the denormalized name columns are overwritten — the trailing
 * attribution window means yesterday's number can change as new
 * conversions are attributed retroactively.
 */
export function buildAttributionUpsert(
  db: Database,
  row: AttributionPerformanceRow,
): ReturnType<
  ReturnType<ReturnType<Database["insert"]>["values"]>["onConflictDoUpdate"]
> {
  return db
    .insert(dailyAttributionPerformance)
    .values({
      date: row.date,
      campaignId: row.campaignId,
      adGroupId: row.adGroupId,
      canonicalAdGroupKey: row.canonicalAdGroupKey,
      publisher: row.publisher,
      campaignName: row.campaignName,
      adGroupName: row.adGroupName,
      channelSlug: row.channelSlug,
      countryCode: row.country,
      productSlug: row.productSlug,
      clickThroughs: row.clickThroughs,
      detailPageViews: row.detailPageViews,
      addToCarts: row.addToCarts,
      purchases: row.purchases,
      unitsSold: row.unitsSold,
      attributedSales: row.attributedSales,
      totalAttributedSales: row.totalAttributedSales,
      brbBonusAmount: row.brbBonusAmount,
    })
    .onConflictDoUpdate({
      target: [
        dailyAttributionPerformance.date,
        dailyAttributionPerformance.canonicalAdGroupKey,
        dailyAttributionPerformance.publisher,
      ],
      set: {
        campaignId: sql`excluded.campaign_id`,
        adGroupId: sql`excluded.ad_group_id`,
        canonicalAdGroupKey: sql`excluded.canonical_ad_group_key`,
        campaignName: sql`excluded.campaign_name`,
        adGroupName: sql`excluded.ad_group_name`,
        channelSlug: sql`excluded.channel_slug`,
        countryCode: sql`excluded.country_code`,
        productSlug: sql`excluded.product_slug`,
        clickThroughs: sql`excluded.click_throughs`,
        detailPageViews: sql`excluded.detail_page_views`,
        addToCarts: sql`excluded.add_to_carts`,
        purchases: sql`excluded.purchases`,
        unitsSold: sql`excluded.units_sold`,
        attributedSales: sql`excluded.attributed_sales`,
        totalAttributedSales: sql`excluded.total_attributed_sales`,
        brbBonusAmount: sql`excluded.brb_bonus_amount`,
      },
    });
}

/**
 * Default fetch implementation: composes the Attribution client to
 * request the `PERFORMANCE` / `groupBy=ADGROUP` report for the given
 * window. The Attribution API expects `YYYYMMDD`; the orchestrator
 * window is `YYYY-MM-DD`, so we strip the dashes here.
 */
export function createDefaultFetchReport(
  env: ResolvedAttributionEnv,
  logger: Pick<Console, "log" | "warn">,
  onRetry?: (event: AttributionRetryEvent) => void,
): FetchAttributionReport {
  const retryHandler =
    onRetry ??
    ((event: AttributionRetryEvent): void => {
      const statusLabel =
        event.status === "network" ? "network error" : `HTTP ${event.status}`;
      logger.log(
        `[attribution-ingest] WARN ${statusLabel} on ${event.path} — waiting ${Math.round(event.delayMs / 1000)}s before retry ${event.attempt}/${event.maxAttempts}`,
      );
    });

  return async (window: IngestWindow): Promise<AttributionReportRow[]> => {
    const startDate: string = window.since.replace(/-/g, "");
    const endDate: string = window.until.replace(/-/g, "");
    logger.log(
      `[attribution-ingest] fetching POST /attribution/report (PERFORMANCE,ADGROUP) ${startDate}..${endDate}`,
    );
    const rows: AttributionReportRow[] = await fetchAttributionReportRaw(
      env,
      {
        reportType: "PERFORMANCE",
        groupBy: "ADGROUP",
        startDate,
        endDate,
        metrics: ATTRIBUTION_METRICS,
      },
      { onRetry: retryHandler },
    );
    logger.log(`[attribution-ingest] received ${rows.length} report rows`);
    return rows;
  };
}

/**
 * Default trailing-7-day window ending yesterday in
 * `America/Los_Angeles`. It matches the SP-API ingest window while
 * restating recent Attribution conversions.
 */
export function computeDefaultWindow(now: Date): IngestWindow {
  return computeDefaultIngestWindow(now, DEFAULT_WINDOW_DAYS);
}

/**
 * Hand-rolled CLI window parser. Both `--since` and `--until` must be
 * present together; either-or is rejected so a typo doesn't silently
 * fall back to the default window.
 */
export function parseCliWindow(argv: readonly string[]): IngestWindow | null {
  return parseSharedCliWindow(argv);
}

export async function runAttributionIngestWithDefaults(
  input: RunAttributionIngestWithDefaultsInput,
): Promise<RunAttributionIngestResult> {
  const logger = input.logger ?? console;
  const resolveEnvFn = input.resolveEnv ?? resolveAttributionEnv;
  const createFetchReportFn =
    input.createFetchReport ??
    ((env, log) => createDefaultFetchReport(env, log, input.onRetry));
  const loadDb =
    input.loadDb ??
    (async () => {
      const mod = await import("../db");
      return mod.db;
    });

  const env = resolveEnvFn();
  logger.log(
    `[attribution-ingest] using Attribution baseUrl=${env.baseUrl}, profileId=${env.profileId}`,
  );

  const window =
    input.explicitWindow ?? computeDefaultWindow(input.now ?? new Date());
  logger.log(
    `[attribution-ingest] window=${window.since}..${window.until} (marketplace-local ${MARKETPLACE_TIMEZONE}; ${input.explicitWindow != null ? "from caller" : `default trailing ${DEFAULT_WINDOW_DAYS} days`})`,
  );

  await assertProdSafety({
    databaseUrl: input.databaseUrl,
    target: input.target,
    unattended: input.unattended,
    window,
    isTty: input.isTty,
    prompt: input.prompt,
    prodCommand: "pnpm attribution:ingest:prod",
    logPrefix: "attribution-ingest",
    ...(input.prodHosts !== undefined ? { prodHosts: input.prodHosts } : {}),
  });

  logger.log(
    `[attribution-ingest] exchanging refresh token for Ads LWA access token ...`,
  );
  await fetchAttributionAccessToken(env);
  logger.log(`[attribution-ingest] Ads LWA access token OK`);

  const dao = input.dao ?? createAttributionIngestDao(await loadDb());
  const fetchReport = createFetchReportFn(env, logger);

  return runAttributionIngest({ window, fetchReport, dao, logger });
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
      const result = await runAttributionIngestWithDefaults({
        databaseUrl: process.env["DATABASE_URL"] ?? "",
        target: process.env["INGEST_TARGET"] ?? "dev",
        unattended: process.env["INGEST_PROD_UNATTENDED"] === "1",
        isTty: Boolean(process.stdin.isTTY),
        prompt: (question) => rl.question(question),
        explicitWindow,
      });
      console.log(
        `[attribution-ingest] DONE. ingest_runs.id=${result.ingestRunId} status=${result.status} rowsWritten=${result.rowsWritten} droppedUnstructured=${result.droppedUnstructured} droppedNullPublisher=${result.droppedNullPublisher} window=${result.window.since}..${result.window.until}`,
      );
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[attribution-ingest] failed: ${message}`);
      process.exit(1);
    } finally {
      rl.close();
    }
  })();
}
