import { asc, between } from "drizzle-orm";
import React from "react";
import { data, redirect, useNavigate, useSearchParams } from "react-router";
import type {
  ShouldRevalidateFunctionArgs,
  UNSAFE_DataWithResponseInit,
} from "react-router";
import { DashboardNav } from "~/components/DashboardNav/DashboardNav";
import { TableToggleChips } from "~/components/TableToggleChips/TableToggleChips";
import type { WideGridColumnGroup } from "~/components/WideGrid/WideGrid.types";
import {
  DASHBOARD_FUNNEL_TABLES,
  decodeAttributionLevel,
  resolveDashboardFunnelTable,
} from "~/lib/attribution/attribution-funnel";
import { fetchFunnelAdGroups } from "~/lib/attribution/attribution-funnel-adgroups.server";
import {
  buildFunnelTemperatureBreakdown,
  emptyFunnelTemperatureBreakdown,
} from "~/lib/attribution/attribution-funnel-temperature";
import { fetchAttributionSummaryFunnelData } from "~/lib/attribution/attribution-summary-funnels.server";
import { fetchDailySpendCoverageFacts } from "~/lib/attribution/daily-spend-reconciliation.server";
import {
  matchResolvedSpendToDates,
  resolveDailySpend,
  spendScopePlatforms,
  SPEND_RECONCILIATION_SCOPE,
} from "~/lib/attribution/daily-spend-reconciliation";
import type { MatchedSpendDates } from "~/lib/attribution/daily-spend-reconciliation";
import type {
  DailySpendResolution,
  ResolvedDailyMetrics,
} from "~/lib/attribution/daily-spend-reconciliation.types";
import { buildCroSplitTestAdGroupAnnotations } from "~/lib/attribution/cro-split-test-reporting";
import { fetchCroSplitTestReports } from "~/lib/attribution/cro-split-test-reporting.server";
import type {
  CroSplitTestAdGroupAnnotationsByKey,
  CroSplitTestReport,
} from "~/lib/attribution/cro-split-test-reporting.types";
import type {
  AttributionLevel,
  FunnelAdGroupRow,
  FunnelTable,
  FunnelTemperatureBucket,
} from "~/lib/attribution/attribution-funnel.types";
import { db } from "~/lib/db";
import { dailyProductRevenue, dailySummary } from "~/lib/db/schema";
import {
  formatLastUpdatedLabel,
  getLastSuccessfulIngestRun,
} from "~/lib/ingest/last-ingest-run.server";
import { fetchIntelligemsCroAdGroupAnnotations } from "~/lib/intelligems-url-testing/ad-group-annotations.server";
import {
  privateNoStoreHeaders,
  serverTimingHeaders,
  timeServerStep,
  type ServerTimingEntry,
} from "~/lib/routing/server-timing.server";
import { formatMonthYear, type MonthDescriptor } from "~/lib/months/months";
import { loadAmazonRevenueMonthDescriptors } from "~/lib/months/months.server";
import {
  markPendingRows,
  pendingSinceDate,
} from "~/lib/time/marketplace-date.server";
import type { Route } from "./+types/attribution";
import { AdGroupMicrolevelSection } from "./attribution/components/AdGroupMicrolevelSection/AdGroupMicrolevelSection";
import { AttributionHeader } from "./attribution/components/AttributionHeader/AttributionHeader";
import { CampaignSelector } from "./attribution/components/CampaignSelector/CampaignSelector";
import { CroSplitTestSummarySection } from "./attribution/components/CroSplitTestSummarySection/CroSplitTestSummarySection";
import { AttributionDateRangeSelector } from "./attribution/components/DateRangeSelector/AttributionDateRangeSelector";
import type { AttributionDateRangeSelection } from "./attribution/components/DateRangeSelector/AttributionDateRangeSelector.types";
import { SummaryGridSection } from "./attribution/components/SummaryGridSection/SummaryGridSection";
import { ViewLevelTabs } from "./attribution/components/ViewLevelTabs/ViewLevelTabs";
import {
  ADGROUP_CAMPAIGN_OPTIONS,
  buildTotals,
  buildGridRow,
  COLUMN_GROUPS,
  decodeSummaryGridLayout,
  decodeVisibleTables,
  encodeSummaryGridLayout,
  encodeVisibleTables,
  SUMMARY_GRID_LAYOUT_PARAM,
  SUMMARY_TABLE_IDS,
  SUMMARY_VALID_TABLE_ID_SET,
  TABLE_TOGGLE_OPTIONS,
} from "./attribution.grid";
import {
  buildDailySummaryGridRows,
  mergeFunnelMaps,
  productSlugsForTables,
  resolveAttributionReportingScope,
  resolveMonthValueForDate,
  serializeAdGroups,
  serializeFunnel,
  serializeProductRevenue,
  buildAttributionMonthKpis,
  buildAttributionTrendPoints,
} from "./attribution.model";
import { shouldRevalidateAttributionRoute } from "./attribution.revalidation";
import type {
  AttributionMonthKpis,
  AttributionLoaderData,
  AttributionReportingScope,
  AttributionReportingWindowDisplay,
  AttributionSummaryGridPayload,
  AttributionTrendPoint,
  DailySummaryGridRow,
  FunnelByPlatform,
  ProductRevenueByDate,
  SummaryGridLayout,
} from "./attribution.types";

import { ATTRIBUTION_SOURCE } from "~/lib/ingest/attribution-ingest.types";

interface AttributionViewPayload {
  summaryGrid: AttributionSummaryGridPayload;
  temperatureBreakdown: ReadonlyArray<FunnelTemperatureBucket>;
  funnelAdGroupsByTable: Readonly<
    Record<string, ReadonlyArray<FunnelAdGroupRow>>
  >;
  monthKpis: AttributionMonthKpis | null;
  trendPoints: ReadonlyArray<AttributionTrendPoint>;
  croSplitTestReports: ReadonlyArray<CroSplitTestReport>;
  croAdGroupAnnotations: CroSplitTestAdGroupAnnotationsByKey;
}

const EMPTY_CRO_SPLIT_TEST_REPORTS: ReadonlyArray<CroSplitTestReport> = [];
const META_TEMPERATURE_FUNNEL_TABLES: ReadonlyArray<FunnelTable> =
  DASHBOARD_FUNNEL_TABLES.filter(
    (table: FunnelTable): boolean => table.platform === "META",
  );
const EMPTY_SUMMARY_GRID: AttributionSummaryGridPayload = {
  rows: [],
  totals: null,
  dayCount: 0,
  pendingDayCount: 0,
  noteDayCount: 0,
};
const REPORTING_WINDOW_DATE_FORMATTER: Intl.DateTimeFormat =
  new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });

export function meta(_: Route.MetaArgs): Array<{ title: string }> {
  return [{ title: "Attribution Dashboard" }];
}

export function headers({
  loaderHeaders,
}: Route.HeadersArgs): Record<string, string> {
  return privateNoStoreHeaders(loaderHeaders);
}

export function shouldRevalidate(args: ShouldRevalidateFunctionArgs): boolean {
  return shouldRevalidateAttributionRoute(args);
}

export async function loader({
  url,
}: Route.LoaderArgs): Promise<
  UNSAFE_DataWithResponseInit<AttributionLoaderData> | Response
> {
  const timings: ServerTimingEntry[] = [];
  const level: AttributionLevel = decodeAttributionLevel(
    url.searchParams.get("level"),
  );
  const activeAdGroupTable: FunnelTable = resolveDashboardFunnelTable(
    url.searchParams.get("table"),
  );
  // The last-run stamp depends on nothing the reporting scope produces, so it
  // starts before the month descriptors and is awaited with the view payload
  // that does. Pairing it with the descriptors instead would serialize it in
  // front of the view payload, and the descriptors are usually served from
  // their in-process TTL cache — so the pairing that looks symmetric is the one
  // that adds a round trip to the common path.
  const lastRunPromise = timeServerStep(
    timings,
    "attr-last-run",
    "Attribution last successful ingest",
    getLastSuccessfulIngestRun(ATTRIBUTION_SOURCE),
  );
  // The exits below return without awaiting it. Settle the rejection here so a
  // failed read on those paths is not an unhandled rejection; the real await
  // still sees the original outcome.
  void lastRunPromise.catch(() => undefined);

  const months = await loadAmazonRevenueMonthDescriptors();
  const reportingScopeResolution = resolveAttributionReportingScope(
    url.searchParams,
    months,
  );

  if (reportingScopeResolution === null) {
    throw new Response("No month descriptors configured", { status: 500 });
  }

  const { activeMonth, activeMonthYm, reportingScope } =
    reportingScopeResolution;

  if (
    url.searchParams.get("range") === "custom" &&
    reportingScope.range === "month"
  ) {
    const normalizedParams: URLSearchParams = new URLSearchParams(
      url.searchParams,
    );
    normalizedParams.set("range", "month");
    normalizedParams.set("month", activeMonthYm);
    normalizedParams.delete("from");
    normalizedParams.delete("to");
    return redirect(`${url.pathname}?${normalizedParams.toString()}`);
  }

  const [viewPayload, lastRun] = await Promise.all([
    level === "summary"
      ? loadSummaryViewPayload(timings, reportingScope)
      : loadAdGroupViewPayload(timings, reportingScope, activeAdGroupTable),
    lastRunPromise,
  ]);

  return data(
    {
      months,
      activeMonth,
      activeMonthYm,
      reportingScope,
      level,
      activeAdGroupTableId: activeAdGroupTable.id,
      monthKpis: viewPayload.monthKpis,
      trendPoints: viewPayload.trendPoints,
      summaryGrid: viewPayload.summaryGrid,
      temperatureBreakdown: viewPayload.temperatureBreakdown,
      funnelAdGroupsByTable: viewPayload.funnelAdGroupsByTable,
      croSplitTestReports: viewPayload.croSplitTestReports,
      croAdGroupAnnotations: viewPayload.croAdGroupAnnotations,
      lastUpdatedLabel: formatLastUpdatedLabel(lastRun),
    },
    {
      headers: serverTimingHeaders(timings),
    },
  );
}

async function loadSummaryViewPayload(
  timings: ServerTimingEntry[],
  reportingScope: AttributionReportingScope,
): Promise<AttributionViewPayload> {
  const metaProductSlugs: ReadonlyArray<string> = productSlugsForTables(
    DASHBOARD_FUNNEL_TABLES,
    "META",
  );
  const tiktokProductSlugs: ReadonlyArray<string> = productSlugsForTables(
    DASHBOARD_FUNNEL_TABLES,
    "TIKTOK",
  );
  const [
    dbRows,
    productRevenueRows,
    summaryFunnelData,
    croSplitTestReports,
    spendCoverageFactsByDate,
  ] = await Promise.all([
    timeServerStep(
      timings,
      "attr-summary",
      "Attribution daily summary",
      db
        .select({
          date: dailySummary.date,
          dayOfWeek: dailySummary.dayOfWeek,
          totalAdSpend: dailySummary.totalAdSpend,
          totalAmazonRevenue: dailySummary.totalAmazonRevenue,
          asinDiffVsOverall: dailySummary.asinDiffVsOverall,
          mer: dailySummary.mer,
          contributionMargin: dailySummary.contributionMargin,
          notes: dailySummary.notes,
        })
        .from(dailySummary)
        .where(
          between(
            dailySummary.date,
            reportingScope.since,
            reportingScope.until,
          ),
        )
        .orderBy(asc(dailySummary.date)),
    ),
    timeServerStep(
      timings,
      "attr-product-revenue",
      "Attribution product revenue",
      db
        .select({
          date: dailyProductRevenue.date,
          productSlug: dailyProductRevenue.productSlug,
          revenue: dailyProductRevenue.revenue,
        })
        .from(dailyProductRevenue)
        .where(
          between(
            dailyProductRevenue.date,
            reportingScope.since,
            reportingScope.until,
          ),
        )
        .orderBy(asc(dailyProductRevenue.date)),
    ),
    timeServerStep(
      timings,
      "attr-summary-funnels",
      "Attribution summary funnel inputs",
      fetchAttributionSummaryFunnelData({
        since: reportingScope.since,
        until: reportingScope.until,
        productSlugsByPlatform: {
          META: metaProductSlugs,
          TIKTOK: tiktokProductSlugs,
        },
        temperatureTables: META_TEMPERATURE_FUNNEL_TABLES,
      }),
    ),
    timeServerStep(
      timings,
      "attr-cro-split-tests",
      "CRO split-test reports",
      fetchCroSplitTestReports({
        since: reportingScope.since,
        until: reportingScope.until,
      }),
    ),
    timeServerStep(
      timings,
      "attr-spend-coverage",
      "Attribution in-scope spend coverage facts",
      fetchDailySpendCoverageFacts({
        since: reportingScope.since,
        until: reportingScope.until,
        scope: SPEND_RECONCILIATION_SCOPE,
      }),
    ),
  ]);

  const funnelByPlatform: FunnelByPlatform = {
    META: serializeFunnel(
      mergeFunnelMaps(
        summaryFunnelData.funnelByPlatform.META,
        summaryFunnelData.metaAdPerformance,
      ),
    ),
    TIKTOK: serializeFunnel(summaryFunnelData.funnelByPlatform.TIKTOK),
  };

  const parsed = buildDailySummaryGridRows(dbRows);

  const now = new Date();
  const summaryRows: ReadonlyArray<DailySummaryGridRow> = markPendingRows(
    parsed,
    now,
  );
  const productRevenueByDate: ProductRevenueByDate =
    serializeProductRevenue(productRevenueRows);

  // Resolve missing daily/range ad spend and MER from in-scope channel facts
  // (mapped Meta/USA) without overwriting recorded history; hides anything unresolved.
  // The dashboard resolves only loaded dates. Full calendar coverage belongs to
  // the explicit audit backfill, not this user-controlled read path.
  const spendReconciliation: DailySpendResolution = resolveDailySpend({
    scope: SPEND_RECONCILIATION_SCOPE,
    summaryRows,
    coverageFactsByDate: spendCoverageFactsByDate,
  });
  // Scope the range-efficiency numerator and denominator to exactly the same
  // summary dates, through the shared matcher the agent daily-summary window
  // also uses. Raw Amazon revenue remains available separately for the whole
  // selected range, including days whose spend has not landed yet.
  const matchedSpend: MatchedSpendDates = matchResolvedSpendToDates(
    spendReconciliation,
    summaryRows.map((row: DailySummaryGridRow): string => row.date),
  );
  const summaryRowsWithResolvedSpend: ReadonlyArray<DailySummaryGridRow> =
    summaryRows.filter((row: DailySummaryGridRow): boolean =>
      matchedSpend.coveredDates.has(row.date),
    );
  const resolvedTotalAdSpend: number | null = matchedSpend.totalAdSpend;

  return {
    monthKpis: buildAttributionMonthKpis({
      summaryRows,
      summaryRowsWithResolvedSpend,
      resolvedTotalAdSpend,
      funnelByPlatform,
      croSplitTestReports,
    }),
    trendPoints: buildAttributionTrendPoints({
      summaryRows,
      resolvedDailyMetricsByDate: spendReconciliation.dailyByDate,
      spendScopePlatforms: spendScopePlatforms(SPEND_RECONCILIATION_SCOPE),
      pendingSince: pendingSinceDate(now),
      attributionRevenueByDate: summaryFunnelData.attributionRevenueByDate,
      attributionRevenueByPlatform:
        summaryFunnelData.attributionRevenueByPlatform,
    }),
    summaryGrid: buildSummaryGridPayload({
      summaryRows,
      productRevenueByDate,
      funnelByPlatform,
      resolvedDailyMetricsByDate: spendReconciliation.dailyByDate,
    }),
    temperatureBreakdown: buildFunnelTemperatureBreakdown(
      summaryFunnelData.temperatureAdGroups,
    ),
    funnelAdGroupsByTable: serializeAdGroups(
      new Map<string, ReadonlyArray<FunnelAdGroupRow>>(),
    ),
    croSplitTestReports,
    croAdGroupAnnotations:
      buildCroSplitTestAdGroupAnnotations(croSplitTestReports),
  };
}

async function loadAdGroupViewPayload(
  timings: ServerTimingEntry[],
  reportingScope: AttributionReportingScope,
  activeAdGroupTable: FunnelTable,
): Promise<AttributionViewPayload> {
  const [funnelAdGroups, croAdGroupAnnotations]: [
    Map<string, ReadonlyArray<FunnelAdGroupRow>>,
    CroSplitTestAdGroupAnnotationsByKey,
  ] = await Promise.all([
    timeServerStep(
      timings,
      "attr-adgroups",
      "Attribution ad group details",
      fetchFunnelAdGroups(reportingScope.since, reportingScope.until, [
        activeAdGroupTable,
      ]),
    ),
    timeServerStep(
      timings,
      "attr-cro-adgroup-annotations",
      "Intelligems ad group annotations",
      fetchBestEffortIntelligemsCroAdGroupAnnotations({
        since: reportingScope.since,
        until: reportingScope.until,
      }),
    ),
  ]);

  return {
    monthKpis: null,
    trendPoints: [],
    summaryGrid: EMPTY_SUMMARY_GRID,
    temperatureBreakdown: emptyFunnelTemperatureBreakdown(),
    funnelAdGroupsByTable: serializeAdGroups(funnelAdGroups),
    croSplitTestReports: EMPTY_CRO_SPLIT_TEST_REPORTS,
    croAdGroupAnnotations,
  };
}

async function fetchBestEffortIntelligemsCroAdGroupAnnotations(input: {
  since: string;
  until: string;
}): Promise<CroSplitTestAdGroupAnnotationsByKey> {
  try {
    return await fetchIntelligemsCroAdGroupAnnotations(db, input);
  } catch (error: unknown) {
    console.warn(
      `[attribution] Intelligems ad-group annotations unavailable: ${errorMessage(error)}`,
    );
    return {};
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function buildSummaryGridPayload(input: {
  summaryRows: ReadonlyArray<DailySummaryGridRow>;
  productRevenueByDate: ProductRevenueByDate;
  funnelByPlatform: FunnelByPlatform;
  resolvedDailyMetricsByDate: ReadonlyMap<string, ResolvedDailyMetrics>;
}): AttributionSummaryGridPayload {
  let pendingDayCount = 0;
  let noteDayCount = 0;

  for (const row of input.summaryRows) {
    if (row.isPending) pendingDayCount += 1;
    if (row.notes !== null) noteDayCount += 1;
  }

  return {
    rows: input.summaryRows.map((row: DailySummaryGridRow) =>
      buildGridRow(
        row,
        input.productRevenueByDate,
        input.funnelByPlatform,
        input.resolvedDailyMetricsByDate.get(row.date),
      ),
    ),
    totals: buildTotals(
      input.summaryRows,
      input.productRevenueByDate,
      input.funnelByPlatform,
      input.resolvedDailyMetricsByDate,
    ),
    dayCount: input.summaryRows.length,
    pendingDayCount,
    noteDayCount,
  };
}

function formatReportingDate(isoDate: string): string {
  return REPORTING_WINDOW_DATE_FORMATTER.format(
    new Date(`${isoDate}T00:00:00.000Z`),
  );
}

function buildReportingWindowDisplay(
  reportingScope: AttributionReportingScope,
  activeMonth: MonthDescriptor,
): AttributionReportingWindowDisplay {
  if (reportingScope.range === "month") {
    return {
      label: formatMonthYear(activeMonth),
      since: reportingScope.since,
      until: reportingScope.until,
    };
  }

  return {
    label: `${formatReportingDate(reportingScope.since)} - ${formatReportingDate(reportingScope.until)}`,
    since: reportingScope.since,
    until: reportingScope.until,
  };
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function AttributionDashboard({
  loaderData,
}: Route.ComponentProps) {
  return <AttributionDashboardView loaderData={loaderData} />;
}

export function AttributionDashboardView({
  loaderData,
}: {
  loaderData: AttributionLoaderData;
}) {
  const {
    months,
    activeMonth,
    activeMonthYm,
    level,
    activeAdGroupTableId,
    monthKpis,
    trendPoints,
    summaryGrid,
    temperatureBreakdown,
    funnelAdGroupsByTable,
    croSplitTestReports,
    croAdGroupAnnotations,
    lastUpdatedLabel,
    reportingScope,
  } = loaderData;
  const reportingWindow: AttributionReportingWindowDisplay =
    buildReportingWindowDisplay(reportingScope, activeMonth);
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const tablesParam: string | null = searchParams.get("tables");
  const urlLevel: AttributionLevel = decodeAttributionLevel(
    searchParams.get("level"),
  );
  const activeAdGroupParam: string | null = searchParams.get("adgroup");
  const visibleTables: ReadonlySet<string> = React.useMemo(
    () => decodeVisibleTables(tablesParam, SUMMARY_VALID_TABLE_ID_SET),
    [tablesParam],
  );

  const visibleGroups: ReadonlyArray<WideGridColumnGroup> = React.useMemo(
    () =>
      COLUMN_GROUPS.filter((g: WideGridColumnGroup) => visibleTables.has(g.id)),
    [visibleTables],
  );

  const summaryLayout: SummaryGridLayout = decodeSummaryGridLayout(
    searchParams.get(SUMMARY_GRID_LAYOUT_PARAM),
  );

  const activeAdGroupTable: FunnelTable = React.useMemo(
    () => resolveDashboardFunnelTable(activeAdGroupTableId),
    [activeAdGroupTableId],
  );

  const updateTablesParam = (next: ReadonlySet<string>): void => {
    const encoded: string | null = encodeVisibleTables(next, SUMMARY_TABLE_IDS);
    const nextParams: URLSearchParams = new URLSearchParams(searchParams);
    if (encoded === null) {
      nextParams.delete("tables");
    } else {
      nextParams.set("tables", encoded);
    }
    const search: string = nextParams.toString();
    navigate(
      { search: search === "" ? "" : `?${search}` },
      { preventScrollReset: true, replace: true },
    );
  };

  const handleToggleTable = (id: string): void => {
    const next: Set<string> = new Set<string>(visibleTables);
    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }
    updateTablesParam(next);
  };

  const handleSelectAllTables = (): void => {
    updateTablesParam(SUMMARY_VALID_TABLE_ID_SET);
  };

  const handleClearTables = (): void => {
    updateTablesParam(new Set<string>());
  };

  const handleSummaryLayoutChange = (next: SummaryGridLayout): void => {
    const encoded: string | null = encodeSummaryGridLayout(next);
    const nextParams: URLSearchParams = new URLSearchParams(searchParams);
    if (encoded === null) {
      nextParams.delete(SUMMARY_GRID_LAYOUT_PARAM);
    } else {
      nextParams.set(SUMMARY_GRID_LAYOUT_PARAM, encoded);
    }
    const search: string = nextParams.toString();
    navigate(
      { search: search === "" ? "" : `?${search}` },
      { preventScrollReset: true, replace: true },
    );
  };

  const handleDateRangeApply = (
    selection: AttributionDateRangeSelection,
  ): void => {
    const nextParams: URLSearchParams = new URLSearchParams(searchParams);
    nextParams.set("range", selection.range);
    nextParams.set(
      "month",
      selection.range === "custom"
        ? (resolveMonthValueForDate(months, selection.from) ?? selection.month)
        : selection.month,
    );
    if (selection.range === "custom") {
      nextParams.set("from", selection.from);
      nextParams.set("to", selection.to);
    } else {
      nextParams.delete("from");
      nextParams.delete("to");
    }
    navigate({ search: `?${nextParams.toString()}` }, { replace: false });
  };

  const handleLevelChange = (next: string | number | null): void => {
    if (typeof next !== "string") return;
    if (next === "products") {
      const nextParams: URLSearchParams = new URLSearchParams({
        from: reportingScope.since,
        to: reportingScope.until,
      });
      navigate(`/attribution/products?${nextParams.toString()}`);
      return;
    }
    const nextLevel: AttributionLevel = decodeAttributionLevel(next);
    const nextParams: URLSearchParams = new URLSearchParams(searchParams);
    if (nextLevel === "summary") {
      nextParams.delete("level");
      nextParams.delete("table");
      nextParams.delete("adgroup");
    } else {
      nextParams.set("level", nextLevel);
      nextParams.set("table", activeAdGroupTable.id);
    }
    nextParams.delete("tables");
    nextParams.delete(SUMMARY_GRID_LAYOUT_PARAM);
    const search: string = nextParams.toString();
    navigate({ search: search === "" ? "" : `?${search}` }, { replace: true });
  };

  const handleCampaignChange = (id: string): void => {
    const nextTable: FunnelTable = resolveDashboardFunnelTable(id);
    const nextParams: URLSearchParams = new URLSearchParams(searchParams);
    nextParams.set("level", "adgroups");
    nextParams.set("table", nextTable.id);
    nextParams.delete("adgroup");
    nextParams.delete("tables");
    nextParams.delete(SUMMARY_GRID_LAYOUT_PARAM);
    navigate({ search: `?${nextParams.toString()}` }, { replace: true });
  };

  const handleAdGroupChange = React.useCallback(
    (adGroupName: string): void => {
      const nextParams: URLSearchParams = new URLSearchParams(searchParams);
      nextParams.set("level", "adgroups");
      nextParams.set("table", activeAdGroupTable.id);
      nextParams.set("adgroup", adGroupName);
      nextParams.delete("tables");
      nextParams.delete(SUMMARY_GRID_LAYOUT_PARAM);
      navigate(
        { search: `?${nextParams.toString()}` },
        { preventScrollReset: true, replace: true },
      );
    },
    [activeAdGroupTable.id, navigate, searchParams],
  );

  const handleOpenCroSummary = React.useCallback((): void => {
    const nextParams: URLSearchParams = new URLSearchParams(searchParams);
    nextParams.delete("level");
    nextParams.delete("table");
    nextParams.delete("adgroup");
    nextParams.delete("tables");
    nextParams.delete(SUMMARY_GRID_LAYOUT_PARAM);
    const search: string = nextParams.toString();
    navigate({ search: search === "" ? "" : `?${search}` }, { replace: false });
  }, [navigate, searchParams]);

  return (
    <main className="min-h-[calc(100vh-64px)] overflow-x-clip bg-background text-foreground">
      <div className="mx-auto max-w-[100rem] px-6 py-8">
        <DashboardNav />
        <AttributionHeader
          reportingWindow={reportingWindow}
          lastUpdatedLabel={lastUpdatedLabel}
        />

        <AttributionDateRangeSelector
          months={months}
          activeMonthYm={activeMonthYm}
          reportingScope={reportingScope}
          onApply={handleDateRangeApply}
        />

        <ViewLevelTabs level={level} onChange={handleLevelChange} />

        <div className="mb-4 min-h-7">
          {level === "summary" ? (
            <TableToggleChips
              options={TABLE_TOGGLE_OPTIONS}
              selected={visibleTables}
              onToggle={handleToggleTable}
              onSelectAll={handleSelectAllTables}
              onClear={handleClearTables}
            />
          ) : (
            <CampaignSelector
              options={ADGROUP_CAMPAIGN_OPTIONS}
              activeId={activeAdGroupTable.id}
              onSelect={handleCampaignChange}
            />
          )}
        </div>

        {level === "summary" ? (
          <>
            <SummaryGridSection
              reportingWindow={reportingWindow}
              monthKpis={monthKpis}
              trendPoints={trendPoints}
              summaryGrid={summaryGrid}
              temperatureBreakdown={temperatureBreakdown}
              hasCroDisclosure={croSplitTestReports.length > 0}
              visibleGroups={visibleGroups}
              layout={summaryLayout}
              onLayoutChange={handleSummaryLayoutChange}
            />
            <CroSplitTestSummarySection
              reportingWindow={reportingWindow}
              reports={croSplitTestReports}
            />
          </>
        ) : (
          <AdGroupMicrolevelSection
            reportingWindow={reportingWindow}
            activeTable={activeAdGroupTable}
            activeAdGroupParam={activeAdGroupParam}
            shouldSyncAdGroupParam={urlLevel === "adgroups"}
            rowsByTable={funnelAdGroupsByTable}
            croAdGroupAnnotations={croAdGroupAnnotations}
            onSelectAdGroup={handleAdGroupChange}
            onOpenCroSummary={handleOpenCroSummary}
          />
        )}
      </div>
    </main>
  );
}
