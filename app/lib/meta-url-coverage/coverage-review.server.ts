import { and, asc, desc, eq, gte, lte, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";

import { db, type Database } from "../db";
import type {
  DestinationUrlMapping,
  MetaAdGroupUrlMapping,
} from "../db/db.types";
import {
  dailyAttributionRevenue,
  destinationUrlMappingSnapshots,
  destinationUrlMappings,
  ingestRuns,
  metaAdGroupUrlMappings,
  metaUrlMappingExceptions,
  metaUrlSpendCoverageDiagnostics,
} from "../db/schema";
import {
  META_ADS_SOURCE,
  type MetaUrlCoverageMatchStatus,
} from "../ingest/meta-url-matched-spend.types";
import { evaluateCurrentMetaUrlCoverageMatch } from "../ingest/meta-url-matched-spend-transform.server";

import {
  buildMetaUrlCoverageDecisionChecklist,
  buildMetaUrlCoverageInvestigationLinks,
  buildMetaUrlCoverageReview,
  metaUrlCoverageReviewGuidance,
  parseMetaUrlCoverageAdGroupMatchCandidates,
  parseMetaUrlCoverageProductMatchCandidates,
} from "./coverage-review";
import type {
  MetaUrlCoverageAttributionRevenueSummary,
  MetaUrlCoverageDiagnosticDetail,
  MetaUrlCoverageDiagnosticReviewInput,
  MetaUrlCoverageExceptionInput,
  MetaUrlCoverageImpactEntry,
  MetaUrlCoverageMappingDetail,
  MetaUrlCoverageReview,
  MetaUrlCoverageReviewDetail,
  MetaUrlCoverageReviewFilters,
  MetaUrlCoverageRunHistoryEntry,
} from "./meta-url-coverage.types";

const MAX_DIAGNOSTIC_ROWS = 10_000;
const MAX_DETAIL_DIAGNOSTIC_ROWS = 500;
const MAX_DETAIL_SUMMARY_DIAGNOSTIC_ROWS = 10_000;
const MAX_DETAIL_AD_ID_SEARCH_RESULTS = 50;
const LIKE_ESCAPE_CHARACTER = "\\";

type MetaUrlCoverageDiagnosticQueryRow = Omit<
  MetaUrlCoverageDiagnosticReviewInput,
  "matchStatus"
> & {
  matchStatus: string;
};

type MetaUrlCoverageDiagnosticDetailQueryRow = Omit<
  MetaUrlCoverageDiagnosticDetail,
  "matchStatus" | "productMatchCandidates" | "adGroupMatchCandidates"
> & {
  matchStatus: string;
  productMatchCandidates: unknown;
  adGroupMatchCandidates: unknown;
};

interface MetaUrlCoverageRunHistoryQueryRow {
  ingestRunId: string;
  startedAt: Date;
  date: string;
  matchStatus: string;
  adId: string;
  adSpend: string;
}

interface MetaUrlCoverageAttributionRevenueQueryRow {
  canonicalAdGroupKey: string;
  channelSlug: string | null;
  countryCode: string | null;
  productSlug: string | null;
  revenueWithBrb: string | null;
}

export async function loadMetaUrlCoverageReview(
  filters: MetaUrlCoverageReviewFilters,
  database: Database = db,
  diagnosticRowLimit: number = MAX_DIAGNOSTIC_ROWS,
): Promise<MetaUrlCoverageReview> {
  const [
    diagnostics,
    attributionRevenueSummaries,
    hasWindowDiagnostics,
    exceptions,
  ] = await Promise.all([
    loadLatestCoverageDiagnostics(filters, database, diagnosticRowLimit),
    loadAttributionRevenueSummaries(filters, database),
    hasCoverageDiagnosticsForWindow(filters, database),
    loadActiveExceptions(filters, database),
  ]);
  const isTruncated = diagnostics.length > diagnosticRowLimit;
  return buildMetaUrlCoverageReview({
    filters,
    diagnostics: diagnostics.slice(0, diagnosticRowLimit),
    attributionRevenueSummaries,
    exceptions,
    isTruncated,
    hasWindowDiagnostics,
  });
}

export async function loadMetaUrlCoverageReviewDetail(
  input: {
    filters: MetaUrlCoverageReviewFilters;
    key: string;
    currentDate?: Date;
  },
  database: Database = db,
  diagnosticRowLimit: number = MAX_DETAIL_DIAGNOSTIC_ROWS,
  historicalSummaryRowLimit: number = MAX_DETAIL_SUMMARY_DIAGNOSTIC_ROWS,
): Promise<MetaUrlCoverageReviewDetail | null> {
  const summaryRowLimit = Math.max(1, historicalSummaryRowLimit);
  const [
    summaryDiagnosticsWithLimitMarker,
    attributionRevenueSummaries,
    exceptions,
    runHistoryRows,
    adIdCount,
  ] = await Promise.all([
    loadLatestCoverageDiagnosticDetails(
      input.filters,
      input.key,
      database,
      summaryRowLimit,
    ),
    loadAttributionRevenueSummaries(input.filters, database),
    loadActiveExceptions(input.filters, database),
    loadCoverageRunHistory(input.filters, input.key, database),
    loadLatestCoverageDiagnosticAdIdCount(input.filters, input.key, database),
  ]);
  const isHistoricalSummaryTruncated: boolean =
    summaryDiagnosticsWithLimitMarker.length > summaryRowLimit;
  const summaryDiagnostics = summaryDiagnosticsWithLimitMarker.slice(
    0,
    summaryRowLimit,
  );
  const isDiagnosticLimitReached: boolean =
    summaryDiagnostics.length > diagnosticRowLimit;
  const visibleDiagnostics = summaryDiagnostics.slice(0, diagnosticRowLimit);
  const summaryReview = buildMetaUrlCoverageReview({
    filters: { ...input.filters, status: "all", search: "" },
    diagnostics: summaryDiagnostics,
    attributionRevenueSummaries,
    exceptions,
    isTruncated: isHistoricalSummaryTruncated,
    hasWindowDiagnostics: summaryDiagnostics.length > 0,
  });
  const summaryRow = summaryReview.rows.find(
    (reviewRow): boolean => reviewRow.key === input.key,
  );
  if (summaryRow === undefined) return null;
  const visibleReview = buildMetaUrlCoverageReview({
    filters: { ...input.filters, status: "all", search: "" },
    diagnostics: visibleDiagnostics,
    attributionRevenueSummaries,
    exceptions,
    isTruncated: isDiagnosticLimitReached,
    hasWindowDiagnostics: visibleDiagnostics.length > 0,
  });
  const visibleRow = visibleReview.rows.find(
    (reviewRow): boolean => reviewRow.key === input.key,
  );
  if (visibleRow === undefined) return null;
  const row = {
    ...visibleRow,
    status: summaryRow.status,
    statusLabel: summaryRow.statusLabel,
    reviewReasons: summaryRow.reviewReasons,
    firstDate: summaryRow.firstDate,
    lastDate: summaryRow.lastDate,
    matchedChannelSlugs: summaryRow.matchedChannelSlugs,
    matchedCountryCodes: summaryRow.matchedCountryCodes,
    matchedProductSlugs: summaryRow.matchedProductSlugs,
    matchedCanonicalAdGroupKeys: summaryRow.matchedCanonicalAdGroupKeys,
    exceptionCount: summaryRow.exceptionCount,
    adjustedExceptionCount: summaryRow.adjustedExceptionCount,
    excludedAdSpend: summaryRow.excludedAdSpend,
    exceptions: summaryRow.exceptions,
    latestRunStartedAt: summaryRow.latestRunStartedAt,
  };

  const productMatchCandidates =
    uniqueProductMatchCandidates(summaryDiagnostics);
  const adGroupMatchCandidates =
    uniqueAdGroupMatchCandidates(summaryDiagnostics);
  const [mapping, currentMappings] = await Promise.all([
    loadCoverageMappingDetail(productMatchCandidates, database),
    loadCurrentCoverageMappings(database),
  ]);
  const currentCheckDate = isoDateFromDate(input.currentDate ?? new Date());
  const currentMatch = evaluateCurrentMetaUrlCoverageMatch({
    normalizedDestinationUrl: row.normalizedDestinationUrl,
    rawDestinationUrlSample: row.rawDestinationUrlSample,
    adDate: currentCheckDate,
    mappings: currentMappings.mappings,
    adGroupMappings: currentMappings.adGroupMappings,
  });
  return {
    key: input.key,
    row,
    decisionChecklist:
      buildMetaUrlCoverageDecisionChecklist(summaryDiagnostics),
    diagnostics: visibleDiagnostics,
    isDiagnosticLimitReached,
    isHistoricalSummaryTruncated,
    historicalMatchStatuses: uniqueMatchStatuses(summaryDiagnostics),
    productMatchCandidates,
    adGroupMatchCandidates,
    mapping,
    runHistory: buildCoverageRunHistory(runHistoryRows),
    attributionImpact: buildAttributionImpact(
      attributionRevenueSummaries,
      row.matchedCanonicalAdGroupKeys,
      adGroupMatchCandidates.map(
        (candidate): string => candidate.canonicalAdGroupKey,
      ),
    ),
    currentMatch,
    adIdCount,
    investigationLinks: buildMetaUrlCoverageInvestigationLinks({
      rawDestinationUrlSample: row.rawDestinationUrlSample,
    }),
    guidance: metaUrlCoverageReviewGuidance(summaryRow.status),
  };
}

function uniqueMatchStatuses(
  diagnostics: readonly MetaUrlCoverageDiagnosticDetail[],
): MetaUrlCoverageMatchStatus[] {
  return [
    ...new Set(diagnostics.map((diagnostic) => diagnostic.matchStatus)),
  ].sort();
}

async function loadLatestCoverageDiagnosticDetails(
  filters: MetaUrlCoverageReviewFilters,
  key: string,
  database: Database,
  diagnosticRowLimit: number,
): Promise<MetaUrlCoverageDiagnosticDetail[]> {
  const latestRunsByDate = database.$with("latest_detail_runs_by_date").as(
    database
      .select({
        date: metaUrlSpendCoverageDiagnostics.date,
        ingestRunId: metaUrlSpendCoverageDiagnostics.ingestRunId,
        runRank:
          sql<number>`row_number() over (partition by ${metaUrlSpendCoverageDiagnostics.date} order by ${ingestRuns.startedAt} desc, ${ingestRuns.id} desc)`.as(
            "run_rank",
          ),
      })
      .from(metaUrlSpendCoverageDiagnostics)
      .innerJoin(
        ingestRuns,
        eq(metaUrlSpendCoverageDiagnostics.ingestRunId, ingestRuns.id),
      )
      .where(
        and(
          eq(ingestRuns.source, META_ADS_SOURCE),
          eq(ingestRuns.status, "succeeded"),
          gte(metaUrlSpendCoverageDiagnostics.date, filters.from),
          lte(metaUrlSpendCoverageDiagnostics.date, filters.to),
        ),
      )
      .groupBy(
        metaUrlSpendCoverageDiagnostics.date,
        metaUrlSpendCoverageDiagnostics.ingestRunId,
        ingestRuns.startedAt,
        ingestRuns.id,
      ),
  );
  const rows: MetaUrlCoverageDiagnosticDetailQueryRow[] = await database
    .with(latestRunsByDate)
    .select({
      ingestRunId: metaUrlSpendCoverageDiagnostics.ingestRunId,
      date: metaUrlSpendCoverageDiagnostics.date,
      normalizedDestinationUrl:
        metaUrlSpendCoverageDiagnostics.normalizedDestinationUrl,
      rawDestinationUrlSample:
        metaUrlSpendCoverageDiagnostics.rawDestinationUrlSample,
      destinationUrlIndex: metaUrlSpendCoverageDiagnostics.destinationUrlIndex,
      destinationUrlCount: metaUrlSpendCoverageDiagnostics.destinationUrlCount,
      campaignId: metaUrlSpendCoverageDiagnostics.campaignId,
      campaignName: metaUrlSpendCoverageDiagnostics.campaignName,
      adSetId: metaUrlSpendCoverageDiagnostics.adSetId,
      adSetName: metaUrlSpendCoverageDiagnostics.adSetName,
      adId: metaUrlSpendCoverageDiagnostics.adId,
      adName: metaUrlSpendCoverageDiagnostics.adName,
      adSpend: metaUrlSpendCoverageDiagnostics.adSpend,
      impressions: metaUrlSpendCoverageDiagnostics.impressions,
      clicks: metaUrlSpendCoverageDiagnostics.clicks,
      outboundClicks: metaUrlSpendCoverageDiagnostics.outboundClicks,
      landingPageViews: metaUrlSpendCoverageDiagnostics.landingPageViews,
      matchStatus: metaUrlSpendCoverageDiagnostics.matchStatus,
      matchedChannelSlug: metaUrlSpendCoverageDiagnostics.matchedChannelSlug,
      matchedCountryCode: metaUrlSpendCoverageDiagnostics.matchedCountryCode,
      matchedProductSlug: metaUrlSpendCoverageDiagnostics.matchedProductSlug,
      matchedCanonicalAdGroupKey:
        metaUrlSpendCoverageDiagnostics.matchedCanonicalAdGroupKey,
      productMatchCandidates:
        metaUrlSpendCoverageDiagnostics.productMatchCandidates,
      adGroupMatchCandidates:
        metaUrlSpendCoverageDiagnostics.adGroupMatchCandidates,
      reviewReason: metaUrlSpendCoverageDiagnostics.reviewReason,
      runStartedAt: ingestRuns.startedAt,
    })
    .from(metaUrlSpendCoverageDiagnostics)
    .innerJoin(
      ingestRuns,
      eq(metaUrlSpendCoverageDiagnostics.ingestRunId, ingestRuns.id),
    )
    .innerJoin(
      latestRunsByDate,
      and(
        eq(metaUrlSpendCoverageDiagnostics.date, latestRunsByDate.date),
        eq(
          metaUrlSpendCoverageDiagnostics.ingestRunId,
          latestRunsByDate.ingestRunId,
        ),
        eq(latestRunsByDate.runRank, 1),
      ),
    )
    .where(
      and(
        eq(ingestRuns.source, META_ADS_SOURCE),
        eq(ingestRuns.status, "succeeded"),
        gte(metaUrlSpendCoverageDiagnostics.date, filters.from),
        lte(metaUrlSpendCoverageDiagnostics.date, filters.to),
        sql`${coverageUrlKeySql()} = ${key}`,
      ),
    )
    .orderBy(
      asc(metaUrlSpendCoverageDiagnostics.date),
      asc(metaUrlSpendCoverageDiagnostics.adName),
      asc(metaUrlSpendCoverageDiagnostics.destinationUrlIndex),
    )
    .limit(diagnosticRowLimit + 1);

  return rows.map(toCoverageDiagnosticDetail);
}

async function loadLatestCoverageDiagnosticAdIdCount(
  filters: MetaUrlCoverageReviewFilters,
  key: string,
  database: Database,
): Promise<number> {
  const latestRunsByDate = database
    .$with("latest_detail_ad_id_runs_by_date")
    .as(
      database
        .select({
          date: metaUrlSpendCoverageDiagnostics.date,
          ingestRunId: metaUrlSpendCoverageDiagnostics.ingestRunId,
          runRank:
            sql<number>`row_number() over (partition by ${metaUrlSpendCoverageDiagnostics.date} order by ${ingestRuns.startedAt} desc, ${ingestRuns.id} desc)`.as(
              "run_rank",
            ),
        })
        .from(metaUrlSpendCoverageDiagnostics)
        .innerJoin(
          ingestRuns,
          eq(metaUrlSpendCoverageDiagnostics.ingestRunId, ingestRuns.id),
        )
        .where(
          and(
            eq(ingestRuns.source, META_ADS_SOURCE),
            eq(ingestRuns.status, "succeeded"),
            gte(metaUrlSpendCoverageDiagnostics.date, filters.from),
            lte(metaUrlSpendCoverageDiagnostics.date, filters.to),
          ),
        )
        .groupBy(
          metaUrlSpendCoverageDiagnostics.date,
          metaUrlSpendCoverageDiagnostics.ingestRunId,
          ingestRuns.startedAt,
          ingestRuns.id,
        ),
    );
  const rows = await database
    .with(latestRunsByDate)
    .select({
      adIdCount: sql<string>`count(distinct ${metaUrlSpendCoverageDiagnostics.adId})`,
    })
    .from(metaUrlSpendCoverageDiagnostics)
    .innerJoin(
      ingestRuns,
      eq(metaUrlSpendCoverageDiagnostics.ingestRunId, ingestRuns.id),
    )
    .innerJoin(
      latestRunsByDate,
      and(
        eq(metaUrlSpendCoverageDiagnostics.date, latestRunsByDate.date),
        eq(
          metaUrlSpendCoverageDiagnostics.ingestRunId,
          latestRunsByDate.ingestRunId,
        ),
        eq(latestRunsByDate.runRank, 1),
      ),
    )
    .where(
      and(
        eq(ingestRuns.source, META_ADS_SOURCE),
        eq(ingestRuns.status, "succeeded"),
        gte(metaUrlSpendCoverageDiagnostics.date, filters.from),
        lte(metaUrlSpendCoverageDiagnostics.date, filters.to),
        sql`${coverageUrlKeySql()} = ${key}`,
      ),
    );

  return Number(rows[0]?.adIdCount ?? 0);
}

export async function searchMetaUrlCoverageDiagnosticAdIds(
  filters: MetaUrlCoverageReviewFilters,
  key: string,
  adIdSearch: string,
  database: Database = db,
): Promise<{ adIds: string[]; isTruncated: boolean }> {
  const search = adIdSearch.trim().toLowerCase();
  if (search.length === 0) return { adIds: [], isTruncated: false };
  const pattern = `%${escapeLikePattern(search)}%`;
  const latestRunsByDate = database
    .$with("latest_detail_ad_id_match_runs_by_date")
    .as(
      database
        .select({
          date: metaUrlSpendCoverageDiagnostics.date,
          ingestRunId: metaUrlSpendCoverageDiagnostics.ingestRunId,
          runRank:
            sql<number>`row_number() over (partition by ${metaUrlSpendCoverageDiagnostics.date} order by ${ingestRuns.startedAt} desc, ${ingestRuns.id} desc)`.as(
              "run_rank",
            ),
        })
        .from(metaUrlSpendCoverageDiagnostics)
        .innerJoin(
          ingestRuns,
          eq(metaUrlSpendCoverageDiagnostics.ingestRunId, ingestRuns.id),
        )
        .where(
          and(
            eq(ingestRuns.source, META_ADS_SOURCE),
            eq(ingestRuns.status, "succeeded"),
            gte(metaUrlSpendCoverageDiagnostics.date, filters.from),
            lte(metaUrlSpendCoverageDiagnostics.date, filters.to),
          ),
        )
        .groupBy(
          metaUrlSpendCoverageDiagnostics.date,
          metaUrlSpendCoverageDiagnostics.ingestRunId,
          ingestRuns.startedAt,
          ingestRuns.id,
        ),
    );
  const rows = await database
    .with(latestRunsByDate)
    .select({ adId: metaUrlSpendCoverageDiagnostics.adId })
    .from(metaUrlSpendCoverageDiagnostics)
    .innerJoin(
      ingestRuns,
      eq(metaUrlSpendCoverageDiagnostics.ingestRunId, ingestRuns.id),
    )
    .innerJoin(
      latestRunsByDate,
      and(
        eq(metaUrlSpendCoverageDiagnostics.date, latestRunsByDate.date),
        eq(
          metaUrlSpendCoverageDiagnostics.ingestRunId,
          latestRunsByDate.ingestRunId,
        ),
        eq(latestRunsByDate.runRank, 1),
      ),
    )
    .where(
      and(
        eq(ingestRuns.source, META_ADS_SOURCE),
        eq(ingestRuns.status, "succeeded"),
        gte(metaUrlSpendCoverageDiagnostics.date, filters.from),
        lte(metaUrlSpendCoverageDiagnostics.date, filters.to),
        sql`${coverageUrlKeySql()} = ${key}`,
        sql`lower(${metaUrlSpendCoverageDiagnostics.adId}) like ${pattern} escape ${LIKE_ESCAPE_CHARACTER}`,
      ),
    )
    .groupBy(metaUrlSpendCoverageDiagnostics.adId)
    .orderBy(asc(metaUrlSpendCoverageDiagnostics.adId))
    .limit(MAX_DETAIL_AD_ID_SEARCH_RESULTS + 1);

  return {
    adIds: rows
      .slice(0, MAX_DETAIL_AD_ID_SEARCH_RESULTS)
      .map((row): string => row.adId),
    isTruncated: rows.length > MAX_DETAIL_AD_ID_SEARCH_RESULTS,
  };
}

async function hasCoverageDiagnosticsForWindow(
  filters: MetaUrlCoverageReviewFilters,
  database: Database,
): Promise<boolean> {
  const rows = await database
    .select({ ingestRunId: metaUrlSpendCoverageDiagnostics.ingestRunId })
    .from(metaUrlSpendCoverageDiagnostics)
    .innerJoin(
      ingestRuns,
      eq(metaUrlSpendCoverageDiagnostics.ingestRunId, ingestRuns.id),
    )
    .where(
      and(
        eq(ingestRuns.source, META_ADS_SOURCE),
        eq(ingestRuns.status, "succeeded"),
        gte(metaUrlSpendCoverageDiagnostics.date, filters.from),
        lte(metaUrlSpendCoverageDiagnostics.date, filters.to),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

async function loadLatestCoverageDiagnostics(
  filters: MetaUrlCoverageReviewFilters,
  database: Database,
  diagnosticRowLimit: number,
): Promise<MetaUrlCoverageDiagnosticReviewInput[]> {
  const latestRunsByDate = database.$with("latest_runs_by_date").as(
    database
      .select({
        date: metaUrlSpendCoverageDiagnostics.date,
        ingestRunId: metaUrlSpendCoverageDiagnostics.ingestRunId,
        runRank:
          sql<number>`row_number() over (partition by ${metaUrlSpendCoverageDiagnostics.date} order by ${ingestRuns.startedAt} desc, ${ingestRuns.id} desc)`.as(
            "run_rank",
          ),
      })
      .from(metaUrlSpendCoverageDiagnostics)
      .innerJoin(
        ingestRuns,
        eq(metaUrlSpendCoverageDiagnostics.ingestRunId, ingestRuns.id),
      )
      .where(
        and(
          eq(ingestRuns.source, META_ADS_SOURCE),
          eq(ingestRuns.status, "succeeded"),
          gte(metaUrlSpendCoverageDiagnostics.date, filters.from),
          lte(metaUrlSpendCoverageDiagnostics.date, filters.to),
        ),
      )
      .groupBy(
        metaUrlSpendCoverageDiagnostics.date,
        metaUrlSpendCoverageDiagnostics.ingestRunId,
        ingestRuns.startedAt,
        ingestRuns.id,
      ),
  );
  const matchingCoverageUrls = database.$with("matching_coverage_urls").as(
    database
      .select({
        coverageUrlKey: coverageUrlKeySql().as("coverage_url_key"),
      })
      .from(metaUrlSpendCoverageDiagnostics)
      .innerJoin(
        ingestRuns,
        eq(metaUrlSpendCoverageDiagnostics.ingestRunId, ingestRuns.id),
      )
      .innerJoin(
        latestRunsByDate,
        and(
          eq(metaUrlSpendCoverageDiagnostics.date, latestRunsByDate.date),
          eq(
            metaUrlSpendCoverageDiagnostics.ingestRunId,
            latestRunsByDate.ingestRunId,
          ),
          eq(latestRunsByDate.runRank, 1),
        ),
      )
      .where(
        and(
          eq(ingestRuns.source, META_ADS_SOURCE),
          eq(ingestRuns.status, "succeeded"),
          gte(metaUrlSpendCoverageDiagnostics.date, filters.from),
          lte(metaUrlSpendCoverageDiagnostics.date, filters.to),
          coverageSearchSql(filters.search),
        ),
      )
      .groupBy(coverageUrlKeySql())
      .having(sql`true`),
  );

  const rows = await database
    .with(latestRunsByDate, matchingCoverageUrls)
    .select({
      ingestRunId: metaUrlSpendCoverageDiagnostics.ingestRunId,
      date: metaUrlSpendCoverageDiagnostics.date,
      normalizedDestinationUrl:
        metaUrlSpendCoverageDiagnostics.normalizedDestinationUrl,
      rawDestinationUrlSample:
        metaUrlSpendCoverageDiagnostics.rawDestinationUrlSample,
      campaignName: metaUrlSpendCoverageDiagnostics.campaignName,
      adSetName: metaUrlSpendCoverageDiagnostics.adSetName,
      adId: metaUrlSpendCoverageDiagnostics.adId,
      adName: metaUrlSpendCoverageDiagnostics.adName,
      adSpend: metaUrlSpendCoverageDiagnostics.adSpend,
      impressions: metaUrlSpendCoverageDiagnostics.impressions,
      clicks: metaUrlSpendCoverageDiagnostics.clicks,
      outboundClicks: metaUrlSpendCoverageDiagnostics.outboundClicks,
      landingPageViews: metaUrlSpendCoverageDiagnostics.landingPageViews,
      matchStatus: metaUrlSpendCoverageDiagnostics.matchStatus,
      matchedChannelSlug: metaUrlSpendCoverageDiagnostics.matchedChannelSlug,
      matchedCountryCode: metaUrlSpendCoverageDiagnostics.matchedCountryCode,
      matchedProductSlug: metaUrlSpendCoverageDiagnostics.matchedProductSlug,
      matchedCanonicalAdGroupKey:
        metaUrlSpendCoverageDiagnostics.matchedCanonicalAdGroupKey,
      reviewReason: metaUrlSpendCoverageDiagnostics.reviewReason,
      runStartedAt: ingestRuns.startedAt,
    })
    .from(metaUrlSpendCoverageDiagnostics)
    .innerJoin(
      ingestRuns,
      eq(metaUrlSpendCoverageDiagnostics.ingestRunId, ingestRuns.id),
    )
    .innerJoin(
      latestRunsByDate,
      and(
        eq(metaUrlSpendCoverageDiagnostics.date, latestRunsByDate.date),
        eq(
          metaUrlSpendCoverageDiagnostics.ingestRunId,
          latestRunsByDate.ingestRunId,
        ),
        eq(latestRunsByDate.runRank, 1),
      ),
    )
    .innerJoin(
      matchingCoverageUrls,
      sql`${coverageUrlKeySql()} = ${matchingCoverageUrls.coverageUrlKey}`,
    )
    .where(
      and(
        eq(ingestRuns.source, META_ADS_SOURCE),
        eq(ingestRuns.status, "succeeded"),
        gte(metaUrlSpendCoverageDiagnostics.date, filters.from),
        lte(metaUrlSpendCoverageDiagnostics.date, filters.to),
        coverageSearchSql(filters.search),
      ),
    )
    .orderBy(
      asc(metaUrlSpendCoverageDiagnostics.normalizedDestinationUrl),
      asc(metaUrlSpendCoverageDiagnostics.date),
      asc(metaUrlSpendCoverageDiagnostics.adName),
    )
    .limit(diagnosticRowLimit + 1);

  return rows.map(toCoverageDiagnosticReviewInput);
}

async function loadActiveExceptions(
  filters: MetaUrlCoverageReviewFilters,
  database: Database,
): Promise<MetaUrlCoverageExceptionInput[]> {
  const rows = await database
    .select({
      id: metaUrlMappingExceptions.id,
      resolutionType: metaUrlMappingExceptions.resolutionType,
      normalizedDestinationUrl:
        metaUrlMappingExceptions.normalizedDestinationUrl,
      campaignName: metaUrlMappingExceptions.campaignName,
      adSetName: metaUrlMappingExceptions.adSetName,
      adId: metaUrlMappingExceptions.adId,
      startsOn: metaUrlMappingExceptions.startsOn,
      endsOn: metaUrlMappingExceptions.endsOn,
      overrideProductSlug: metaUrlMappingExceptions.overrideProductSlug,
      overrideCanonicalAdGroupKey:
        metaUrlMappingExceptions.overrideCanonicalAdGroupKey,
      reason: metaUrlMappingExceptions.reason,
      createdByEmail: metaUrlMappingExceptions.createdByEmail,
      createdAt: metaUrlMappingExceptions.createdAt,
    })
    .from(metaUrlMappingExceptions)
    .where(
      and(
        eq(metaUrlMappingExceptions.status, "active"),
        lte(metaUrlMappingExceptions.startsOn, filters.to),
        gte(metaUrlMappingExceptions.endsOn, filters.from),
      ),
    )
    .orderBy(asc(metaUrlMappingExceptions.createdAt));

  return rows.map(toCoverageExceptionInput);
}

async function loadCoverageRunHistory(
  filters: MetaUrlCoverageReviewFilters,
  key: string,
  database: Database,
): Promise<MetaUrlCoverageRunHistoryQueryRow[]> {
  return await database
    .select({
      ingestRunId: metaUrlSpendCoverageDiagnostics.ingestRunId,
      startedAt: ingestRuns.startedAt,
      date: metaUrlSpendCoverageDiagnostics.date,
      matchStatus: metaUrlSpendCoverageDiagnostics.matchStatus,
      adId: metaUrlSpendCoverageDiagnostics.adId,
      adSpend: metaUrlSpendCoverageDiagnostics.adSpend,
    })
    .from(metaUrlSpendCoverageDiagnostics)
    .innerJoin(
      ingestRuns,
      eq(metaUrlSpendCoverageDiagnostics.ingestRunId, ingestRuns.id),
    )
    .where(
      and(
        eq(ingestRuns.source, META_ADS_SOURCE),
        eq(ingestRuns.status, "succeeded"),
        gte(metaUrlSpendCoverageDiagnostics.date, filters.from),
        lte(metaUrlSpendCoverageDiagnostics.date, filters.to),
        sql`${coverageUrlKeySql()} = ${key}`,
      ),
    )
    .orderBy(
      desc(ingestRuns.startedAt),
      asc(metaUrlSpendCoverageDiagnostics.date),
    );
}

async function loadCoverageMappingDetail(
  candidates: readonly MetaUrlCoverageDiagnosticDetail["productMatchCandidates"][number][],
  database: Database,
): Promise<MetaUrlCoverageMappingDetail | null> {
  const mappingId = candidates[0]?.mappingId;
  if (mappingId === undefined) return null;
  const rows = await database
    .select()
    .from(destinationUrlMappings)
    .where(eq(destinationUrlMappings.id, mappingId))
    .limit(1);
  const mapping = rows[0];
  if (mapping === undefined) return null;
  const snapshots = await database
    .select({
      id: destinationUrlMappingSnapshots.id,
      mappingVersion: destinationUrlMappingSnapshots.mappingVersion,
      operation: destinationUrlMappingSnapshots.operation,
      actorEmail: destinationUrlMappingSnapshots.actorEmail,
      reason: destinationUrlMappingSnapshots.reason,
      createdAt: destinationUrlMappingSnapshots.createdAt,
    })
    .from(destinationUrlMappingSnapshots)
    .where(eq(destinationUrlMappingSnapshots.mappingId, mapping.id))
    .orderBy(desc(destinationUrlMappingSnapshots.createdAt))
    .limit(8);

  return {
    id: mapping.id,
    destinationUrl: mapping.destinationUrl,
    channelSlug: mapping.channelSlug,
    countryCode: mapping.countryCode,
    productSlug: mapping.productSlug,
    label: mapping.label,
    notes: mapping.notes,
    status: mapping.status,
    version: mapping.version,
    updatedByEmail: mapping.updatedByEmail,
    updatedAt: isoDateTime(mapping.updatedAt),
    snapshots: snapshots.map((snapshot) => ({
      id: snapshot.id,
      mappingVersion: snapshot.mappingVersion,
      operation: snapshot.operation,
      actorEmail: snapshot.actorEmail,
      reason: snapshot.reason,
      createdAt: isoDateTime(snapshot.createdAt),
    })),
  };
}

async function loadCurrentCoverageMappings(database: Database): Promise<{
  mappings: DestinationUrlMapping[];
  adGroupMappings: MetaAdGroupUrlMapping[];
}> {
  const [mappings, adGroupMappings] = await Promise.all([
    loadActiveDestinationUrlMappings(database),
    loadMetaAdGroupUrlMappings(database),
  ]);
  return { mappings, adGroupMappings };
}

async function loadActiveDestinationUrlMappings(
  database: Database,
): Promise<DestinationUrlMapping[]> {
  return await database
    .select()
    .from(destinationUrlMappings)
    .where(eq(destinationUrlMappings.status, "active"));
}

async function loadMetaAdGroupUrlMappings(
  database: Database,
): Promise<MetaAdGroupUrlMapping[]> {
  return await database.select().from(metaAdGroupUrlMappings);
}

function uniqueProductMatchCandidates(
  diagnostics: readonly MetaUrlCoverageDiagnosticDetail[],
): MetaUrlCoverageDiagnosticDetail["productMatchCandidates"] {
  const candidates = new Map<
    string,
    MetaUrlCoverageDiagnosticDetail["productMatchCandidates"][number]
  >();
  for (const diagnostic of diagnostics) {
    for (const candidate of diagnostic.productMatchCandidates) {
      candidates.set(candidate.mappingId, candidate);
    }
  }
  return [...candidates.values()];
}

function uniqueAdGroupMatchCandidates(
  diagnostics: readonly MetaUrlCoverageDiagnosticDetail[],
): MetaUrlCoverageDiagnosticDetail["adGroupMatchCandidates"] {
  const candidates = new Map<
    string,
    MetaUrlCoverageDiagnosticDetail["adGroupMatchCandidates"][number]
  >();
  for (const diagnostic of diagnostics) {
    for (const candidate of diagnostic.adGroupMatchCandidates) {
      candidates.set(
        `${candidate.channelSlug}\0${candidate.canonicalAdGroupKey}\0${candidate.effectiveFrom}`,
        candidate,
      );
    }
  }
  return [...candidates.values()];
}

function buildCoverageRunHistory(
  rows: readonly MetaUrlCoverageRunHistoryQueryRow[],
): MetaUrlCoverageRunHistoryEntry[] {
  const accumulators = new Map<
    string,
    {
      ingestRunId: string;
      startedAt: string;
      dates: Set<string>;
      matchStatuses: Set<MetaUrlCoverageMatchStatus>;
      diagnosticCount: number;
      metricKeys: Set<string>;
      adSpend: number;
    }
  >();
  for (const row of rows) {
    if (!isMetaUrlCoverageMatchStatus(row.matchStatus)) continue;
    const existing = accumulators.get(row.ingestRunId);
    const accumulator = existing ?? {
      ingestRunId: row.ingestRunId,
      startedAt: isoDateTime(row.startedAt),
      dates: new Set<string>(),
      matchStatuses: new Set<MetaUrlCoverageMatchStatus>(),
      diagnosticCount: 0,
      metricKeys: new Set<string>(),
      adSpend: 0,
    };
    if (existing === undefined) {
      accumulators.set(row.ingestRunId, accumulator);
    }
    accumulator.dates.add(row.date);
    accumulator.matchStatuses.add(row.matchStatus);
    accumulator.diagnosticCount += 1;
    const metricKey = `${row.date}\0${row.adId}`;
    if (!accumulator.metricKeys.has(metricKey)) {
      accumulator.metricKeys.add(metricKey);
      accumulator.adSpend += parseCoverageMoney(row.adSpend);
    }
  }

  return [...accumulators.values()]
    .map((accumulator): MetaUrlCoverageRunHistoryEntry => {
      const dates = [...accumulator.dates].sort();
      const firstDate = dates[0] ?? "";
      return {
        ingestRunId: accumulator.ingestRunId,
        startedAt: accumulator.startedAt,
        firstDate,
        lastDate: dates[dates.length - 1] ?? firstDate,
        matchStatuses: [...accumulator.matchStatuses].sort(),
        diagnosticCount: accumulator.diagnosticCount,
        adSpend: accumulator.adSpend,
      };
    })
    .sort((left, right): number =>
      right.startedAt.localeCompare(left.startedAt),
    );
}

function buildAttributionImpact(
  summaries: readonly MetaUrlCoverageAttributionRevenueSummary[],
  matchedCanonicalAdGroupKeys: readonly string[],
  candidateCanonicalAdGroupKeys: readonly string[],
): MetaUrlCoverageImpactEntry[] {
  const keys = new Set([
    ...matchedCanonicalAdGroupKeys,
    ...candidateCanonicalAdGroupKeys,
  ]);
  const revenueByKey = new Map<string, number>();
  for (const summary of summaries) {
    if (!keys.has(summary.canonicalAdGroupKey)) continue;
    const current = revenueByKey.get(summary.canonicalAdGroupKey) ?? 0;
    revenueByKey.set(
      summary.canonicalAdGroupKey,
      current + summary.revenueWithBrb,
    );
  }
  return [...keys]
    .map((canonicalAdGroupKey): MetaUrlCoverageImpactEntry => ({
      canonicalAdGroupKey,
      revenueWithBrb: revenueByKey.get(canonicalAdGroupKey) ?? 0,
    }))
    .sort((left, right): number => {
      return left.canonicalAdGroupKey.localeCompare(right.canonicalAdGroupKey);
    });
}

function coverageUrlKeySql(): SQL<string> {
  return sql<string>`case
    when ${metaUrlSpendCoverageDiagnostics.normalizedDestinationUrl} is not null
      then ${metaUrlSpendCoverageDiagnostics.normalizedDestinationUrl}
    when ${metaUrlSpendCoverageDiagnostics.rawDestinationUrlSample} is not null
      then 'raw:' || ${metaUrlSpendCoverageDiagnostics.rawDestinationUrlSample}
    else 'missing-url'
  end`;
}

function coverageSearchSql(searchValue: string): SQL {
  const search = searchValue.trim().toLowerCase();
  if (search.length === 0) return sql`true`;
  const pattern = `%${escapeLikePattern(search)}%`;
  return sql`(
    lower(coalesce(${metaUrlSpendCoverageDiagnostics.normalizedDestinationUrl}, '')) like ${pattern} escape ${LIKE_ESCAPE_CHARACTER}
    or lower(coalesce(${metaUrlSpendCoverageDiagnostics.rawDestinationUrlSample}, '')) like ${pattern} escape ${LIKE_ESCAPE_CHARACTER}
    or lower(${metaUrlSpendCoverageDiagnostics.campaignName}) like ${pattern} escape ${LIKE_ESCAPE_CHARACTER}
    or lower(${metaUrlSpendCoverageDiagnostics.adSetName}) like ${pattern} escape ${LIKE_ESCAPE_CHARACTER}
    or lower(${metaUrlSpendCoverageDiagnostics.adName}) like ${pattern} escape ${LIKE_ESCAPE_CHARACTER}
    or lower(coalesce(${metaUrlSpendCoverageDiagnostics.matchedChannelSlug}, '')) like ${pattern} escape ${LIKE_ESCAPE_CHARACTER}
    or lower(coalesce(${metaUrlSpendCoverageDiagnostics.matchedCountryCode}, '')) like ${pattern} escape ${LIKE_ESCAPE_CHARACTER}
    or lower(coalesce(${metaUrlSpendCoverageDiagnostics.matchedProductSlug}, '')) like ${pattern} escape ${LIKE_ESCAPE_CHARACTER}
    or lower(coalesce(${metaUrlSpendCoverageDiagnostics.matchedCanonicalAdGroupKey}, '')) like ${pattern} escape ${LIKE_ESCAPE_CHARACTER}
    or lower(${metaUrlSpendCoverageDiagnostics.reviewReason}) like ${pattern} escape ${LIKE_ESCAPE_CHARACTER}
    or exists (
      select 1
      from ${metaUrlMappingExceptions}
      where ${metaUrlMappingExceptions.status} = 'active'
        and ${metaUrlSpendCoverageDiagnostics.date} >= ${metaUrlMappingExceptions.startsOn}
        and ${metaUrlSpendCoverageDiagnostics.date} <= ${metaUrlMappingExceptions.endsOn}
        and (
          ${metaUrlMappingExceptions.normalizedDestinationUrl} is null
          or ${metaUrlMappingExceptions.normalizedDestinationUrl} = ${metaUrlSpendCoverageDiagnostics.normalizedDestinationUrl}
        )
        and (
          ${metaUrlMappingExceptions.campaignName} is null
          or ${metaUrlMappingExceptions.campaignName} = ${metaUrlSpendCoverageDiagnostics.campaignName}
        )
        and (
          ${metaUrlMappingExceptions.adSetName} is null
          or ${metaUrlMappingExceptions.adSetName} = ${metaUrlSpendCoverageDiagnostics.adSetName}
        )
        and (
          ${metaUrlMappingExceptions.adId} is null
          or ${metaUrlMappingExceptions.adId} = ${metaUrlSpendCoverageDiagnostics.adId}
        )
        and (
          lower(${metaUrlMappingExceptions.reason}) like ${pattern} escape ${LIKE_ESCAPE_CHARACTER}
          or lower(coalesce(${metaUrlMappingExceptions.createdByEmail}, '')) like ${pattern} escape ${LIKE_ESCAPE_CHARACTER}
        )
    )
  )`;
}

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

function toCoverageDiagnosticReviewInput(
  row: MetaUrlCoverageDiagnosticQueryRow,
): MetaUrlCoverageDiagnosticReviewInput {
  if (!isMetaUrlCoverageMatchStatus(row.matchStatus)) {
    throw new Error(`Unknown Meta URL coverage status: ${row.matchStatus}`);
  }

  return {
    ...row,
    matchStatus: row.matchStatus,
  };
}

function toCoverageDiagnosticDetail(
  row: MetaUrlCoverageDiagnosticDetailQueryRow,
): MetaUrlCoverageDiagnosticDetail {
  if (!isMetaUrlCoverageMatchStatus(row.matchStatus)) {
    throw new Error(`Unknown Meta URL coverage status: ${row.matchStatus}`);
  }
  return {
    ...row,
    matchStatus: row.matchStatus,
    productMatchCandidates: parseMetaUrlCoverageProductMatchCandidates(
      row.productMatchCandidates,
    ),
    adGroupMatchCandidates: parseMetaUrlCoverageAdGroupMatchCandidates(
      row.adGroupMatchCandidates,
    ),
  };
}

function toCoverageExceptionInput(
  row: Omit<MetaUrlCoverageExceptionInput, "resolutionType"> & {
    resolutionType: string;
  },
): MetaUrlCoverageExceptionInput {
  if (!isMetaUrlMappingExceptionResolutionType(row.resolutionType)) {
    throw new Error(
      `Unknown Meta URL mapping exception type: ${row.resolutionType}`,
    );
  }

  return {
    ...row,
    resolutionType: row.resolutionType,
  };
}

async function loadAttributionRevenueSummaries(
  filters: MetaUrlCoverageReviewFilters,
  database: Database,
): Promise<MetaUrlCoverageAttributionRevenueSummary[]> {
  const rows: MetaUrlCoverageAttributionRevenueQueryRow[] = await database
    .select({
      canonicalAdGroupKey: dailyAttributionRevenue.canonicalAdGroupKey,
      channelSlug: dailyAttributionRevenue.channelSlug,
      countryCode: dailyAttributionRevenue.countryCode,
      productSlug: dailyAttributionRevenue.productSlug,
      revenueWithBrb: sql<
        string | null
      >`sum(${dailyAttributionRevenue.revenueWithBrb})`.as("revenue_with_brb"),
    })
    .from(dailyAttributionRevenue)
    .where(
      and(
        gte(dailyAttributionRevenue.date, filters.from),
        lte(dailyAttributionRevenue.date, filters.to),
        eq(dailyAttributionRevenue.channelSlug, "meta"),
      ),
    )
    .groupBy(
      dailyAttributionRevenue.canonicalAdGroupKey,
      dailyAttributionRevenue.channelSlug,
      dailyAttributionRevenue.countryCode,
      dailyAttributionRevenue.productSlug,
    );

  return rows.map(toAttributionRevenueSummary);
}

function toAttributionRevenueSummary(
  row: MetaUrlCoverageAttributionRevenueQueryRow,
): MetaUrlCoverageAttributionRevenueSummary {
  const revenueWithBrb = Number(row.revenueWithBrb ?? 0);
  return {
    canonicalAdGroupKey: row.canonicalAdGroupKey,
    channelSlug: row.channelSlug,
    countryCode: row.countryCode,
    productSlug: row.productSlug,
    revenueWithBrb: Number.isFinite(revenueWithBrb) ? revenueWithBrb : 0,
  };
}

function isMetaUrlCoverageMatchStatus(
  value: string,
): value is MetaUrlCoverageMatchStatus {
  return (
    value === "matched" ||
    value === "unmapped" ||
    value === "ambiguous" ||
    value === "product_only" ||
    value === "ad_group_matched"
  );
}

function isMetaUrlMappingExceptionResolutionType(
  value: string,
): value is MetaUrlCoverageExceptionInput["resolutionType"] {
  return value === "reviewed" || value === "override" || value === "exclude";
}

function isoDateTime(value: Date): string {
  return value.toISOString();
}

function isoDateFromDate(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function parseCoverageMoney(value: string): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}
