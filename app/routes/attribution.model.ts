import { FUNNEL_TABLES } from "~/lib/attribution/attribution-funnel";
import type {
  FunnelAdGroupRow,
  FunnelDayCell,
  FunnelTable,
} from "~/lib/attribution/attribution-funnel.types";
import {
  addNullableToPresentTotal,
  divideNullableMetric,
  parseNullableNumber,
} from "~/lib/formatting/metrics";
import type {
  AttributionMonthCroTestKpis,
  AttributionMonthKpis,
  AttributionReportingScope,
  AttributionTrendPoint,
  DailySummaryGridRow,
  FunnelByPlatform,
  ProductRevenueByDate,
} from "./attribution.types";
import type { CroSplitTestReport } from "~/lib/attribution/cro-split-test-reporting.types";
import type { ResolvedDailyMetrics } from "~/lib/attribution/daily-spend-reconciliation.types";
import { monthYm, resolveMonth } from "~/lib/months/months";
import type { MonthDescriptor } from "~/lib/months/months.types";

const DAY_NAMES: ReadonlyArray<string> = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
const ISO_DATE_PATTERN: RegExp = /^\d{4}-\d{2}-\d{2}$/;

export interface AttributionReportingScopeResolution {
  activeMonth: MonthDescriptor;
  activeMonthYm: string;
  reportingScope: AttributionReportingScope;
}

export function resolveAttributionReportingScope(
  searchParams: URLSearchParams,
  months: ReadonlyArray<MonthDescriptor>,
): AttributionReportingScopeResolution | null {
  const customScope: AttributionReportingScope | null =
    resolveCustomReportingScope(searchParams);
  const activeMonthParam: string | null =
    customScope === null
      ? searchParams.get("month")
      : resolveCustomActiveMonthParam(searchParams, months, customScope);
  const activeMonth: MonthDescriptor | null = resolveMonth(
    activeMonthParam,
    months,
  );
  if (activeMonth === null) return null;

  return {
    activeMonth,
    activeMonthYm: monthYm(activeMonth),
    reportingScope: customScope ?? {
      range: "month",
      since: activeMonth.since,
      until: activeMonth.until,
    },
  };
}

function resolveCustomActiveMonthParam(
  searchParams: URLSearchParams,
  months: ReadonlyArray<MonthDescriptor>,
  reportingScope: AttributionReportingScope,
): string | null {
  const customFromMonth: string | null = resolveMonthValueForDate(
    months,
    reportingScope.since,
  );
  if (customFromMonth !== null) return customFromMonth;
  return searchParams.get("month");
}

export function dayOfWeekName(dayIndex: number | null): string {
  if (dayIndex === null) return "Unknown";
  return DAY_NAMES[dayIndex] ?? "Unknown";
}

export function isWeekend(dayOfWeek: string): boolean {
  return dayOfWeek === "Saturday" || dayOfWeek === "Sunday";
}

export function toNumber(v: string | null): number | null {
  return parseNullableNumber(v);
}

export function buildDailySummaryGridRows(
  rows: ReadonlyArray<{
    date: string;
    dayOfWeek: number | null;
    totalAdSpend: string | null;
    totalAmazonRevenue: string | null;
    asinDiffVsOverall: string | null;
    mer: string | null;
    contributionMargin: string | null;
    notes: string | null;
  }>,
): ReadonlyArray<Omit<DailySummaryGridRow, "isPending">> {
  return rows.map((row) => {
    const dow: string = dayOfWeekName(row.dayOfWeek);
    return {
      date: row.date,
      dayOfWeek: dow,
      isWeekend: isWeekend(dow),
      totalAdSpend: toNumber(row.totalAdSpend),
      totalAmazonRevenue: toNumber(row.totalAmazonRevenue),
      asinDiffVsOverall: toNumber(row.asinDiffVsOverall),
      mer: toNumber(row.mer),
      contributionMargin: toNumber(row.contributionMargin),
      notes: row.notes ?? null,
    };
  });
}

export function serializeProductRevenue(
  rows: ReadonlyArray<{
    date: string;
    productSlug: string;
    revenue: string | null;
  }>,
): ProductRevenueByDate {
  const out: Record<string, Record<string, number>> = {};
  for (const row of rows) {
    const revenue: number | null = toNumber(row.revenue);
    if (revenue === null) continue;
    const dateRevenue: Record<string, number> = out[row.date] ?? {};
    dateRevenue[row.productSlug] =
      (dateRevenue[row.productSlug] ?? 0) + revenue;
    out[row.date] = dateRevenue;
  }
  return out;
}

export function serializeFunnel(
  funnel: Map<string, Map<string, FunnelDayCell>>,
): Record<string, Record<string, FunnelDayCell>> {
  const out: Record<string, Record<string, FunnelDayCell>> = {};
  for (const [date, productMap] of funnel) {
    const obj: Record<string, FunnelDayCell> = {};
    for (const [slug, cell] of productMap) {
      obj[slug] = cell;
    }
    out[date] = obj;
  }
  return out;
}

export function serializeAdGroups(
  rowsByTable: Map<string, ReadonlyArray<FunnelAdGroupRow>>,
): Record<string, ReadonlyArray<FunnelAdGroupRow>> {
  const out: Record<string, ReadonlyArray<FunnelAdGroupRow>> = {};
  for (const table of FUNNEL_TABLES) {
    out[table.id] = rowsByTable.get(table.id) ?? [];
  }
  return out;
}

export function productSlugsForTables(
  tables: ReadonlyArray<FunnelTable>,
  platform: FunnelTable["platform"],
): ReadonlyArray<string> {
  const out: Set<string> = new Set<string>();
  for (const table of tables) {
    if (table.platform !== platform) continue;
    for (const slug of table.productSlugs) {
      out.add(slug);
    }
  }
  return [...out];
}

export function mergeFunnelMaps(
  primary: Map<string, Map<string, FunnelDayCell>>,
  secondary: Map<string, Map<string, FunnelDayCell>>,
): Map<string, Map<string, FunnelDayCell>> {
  const merged: Map<string, Map<string, FunnelDayCell>> = new Map();
  addFunnelMap(merged, primary);
  addFunnelMap(merged, secondary);
  return merged;
}

export function buildAttributionMonthKpis(input: {
  summaryRows: ReadonlyArray<DailySummaryGridRow>;
  summaryRowsWithResolvedSpend: ReadonlyArray<DailySummaryGridRow>;
  resolvedTotalAdSpend: number | null;
  funnelByPlatform: FunnelByPlatform;
  croSplitTestReports: ReadonlyArray<CroSplitTestReport>;
}): AttributionMonthKpis {
  const totalAmazonRevenue: number | null = sumNullableSummaryMetric(
    input.summaryRows,
    (row: DailySummaryGridRow): number | null => row.totalAmazonRevenue,
  );
  const amazonRevenueWithResolvedSpend: number | null =
    sumNullableSummaryMetric(
      input.summaryRowsWithResolvedSpend,
      (row: DailySummaryGridRow): number | null => row.totalAmazonRevenue,
    );
  // The raw Amazon-revenue KPI covers the entire selected range. The scoped
  // efficiency calculation instead pairs revenue and resolved mapped Meta/USA spend
  // from the same dates, zero-guarded (GT-7). It is not unqualified cross-channel
  // MER until TikTok spend coverage exists; trailing gaps remain pending in the
  // daily trend rather than inflating the range ratio.
  const totalAdSpend: number | null = input.resolvedTotalAdSpend;

  return {
    totalAmazonRevenue,
    totalAdSpend,
    mer: divideNullableMetric(amazonRevenueWithResolvedSpend, totalAdSpend),
    metaRevenueWithBrb: sumPlatformRevenue(input.funnelByPlatform.META),
    tiktokRevenueWithBrb: sumPlatformRevenue(input.funnelByPlatform.TIKTOK),
    croTests: countCroReportsByStatus(input.croSplitTestReports),
  };
}

export function buildAttributionTrendPoints(input: {
  summaryRows: ReadonlyArray<DailySummaryGridRow>;
  resolvedDailyMetricsByDate: ReadonlyMap<string, ResolvedDailyMetrics>;
  /**
   * Platforms covered by the resolved-spend denominator
   * (`spendScopePlatforms`). Attribution ROAS sums only these platforms'
   * revenue so numerator and denominator span the same channels.
   */
  spendScopePlatforms: ReadonlyArray<"META" | "TIKTOK">;
  /**
   * Restatement boundary from `pendingSinceDate`. Dates plotted from spend
   * facts alone have no `daily_summary` row to carry `isPending`, so they take
   * it from this boundary instead of defaulting to "settled".
   */
  pendingSince: string;
  attributionRevenueByDate: Readonly<Record<string, number>>;
  attributionRevenueByPlatform: Readonly<
    Record<"META" | "TIKTOK", Readonly<Record<string, number>>>
  >;
}): ReadonlyArray<AttributionTrendPoint> {
  const summaryRowsByDate: ReadonlyMap<string, DailySummaryGridRow> = new Map(
    input.summaryRows.map((row) => [row.date, row]),
  );
  const dates: Set<string> = new Set([
    ...summaryRowsByDate.keys(),
    ...input.resolvedDailyMetricsByDate.keys(),
    ...Object.keys(input.attributionRevenueByDate),
    ...Object.keys(input.attributionRevenueByPlatform.META),
    ...Object.keys(input.attributionRevenueByPlatform.TIKTOK),
  ]);

  return [...dates].sort().map((date) => {
    const row: DailySummaryGridRow | undefined = summaryRowsByDate.get(date);
    const resolved: ResolvedDailyMetrics | undefined =
      input.resolvedDailyMetricsByDate.get(date);
    const attributionRevenueWithBrb: number | null =
      input.attributionRevenueByDate[date] ?? null;
    // Spend/MER come from the reconciliation (recorded value wins, else
    // resolved from in-scope facts, else null); Attribution ROAS stays a
    // read-time derivation over resolved spend (G1).
    const totalAdSpend: number | null = resolved?.totalAdSpend ?? null;
    return {
      date,
      isPending: row?.isPending ?? date >= input.pendingSince,
      totalAmazonRevenue: row?.totalAmazonRevenue ?? null,
      totalAdSpend,
      attributionRevenueWithBrb,
      metaAttributionRevenueWithBrb:
        input.attributionRevenueByPlatform.META[date] ?? null,
      tiktokAttributionRevenueWithBrb:
        input.attributionRevenueByPlatform.TIKTOK[date] ?? null,
      mer: resolved?.mer ?? null,
      attributionRoas: divideNullableMetric(
        sumPlatformRevenueForDate(
          input.attributionRevenueByPlatform,
          input.spendScopePlatforms,
          date,
        ),
        totalAdSpend,
      ),
    };
  });
}

/**
 * Null-aware sum of one date's Attribution revenue across the platforms the
 * resolved spend denominator covers. Null when no in-scope platform reported
 * that date, so ROAS stays hidden rather than dividing a fabricated zero.
 */
function sumPlatformRevenueForDate(
  revenueByPlatform: Readonly<
    Record<"META" | "TIKTOK", Readonly<Record<string, number>>>
  >,
  platforms: ReadonlyArray<"META" | "TIKTOK">,
  date: string,
): number | null {
  let total: number | null = null;
  for (const platform of platforms) {
    const revenue: number | undefined = revenueByPlatform[platform][date];
    if (revenue === undefined) continue;
    total = (total ?? 0) + revenue;
  }
  return total;
}

export function addNullableMetric(
  current: number | null,
  addition: number | null,
): number | null {
  return addNullableToPresentTotal(current, addition);
}

function sumNullableSummaryMetric(
  rows: ReadonlyArray<DailySummaryGridRow>,
  pick: (row: DailySummaryGridRow) => number | null,
): number | null {
  let total: number | null = null;
  for (const row of rows) {
    total = addNullableMetric(total, pick(row));
  }
  return total;
}

function sumPlatformRevenue(
  byDate: FunnelByPlatform[keyof FunnelByPlatform],
): number {
  let total = 0;
  for (const productMap of Object.values(byDate)) {
    for (const cell of Object.values(productMap)) {
      total += cell.revenueWithBrb;
    }
  }
  return total;
}

function countCroReportsByStatus(
  reports: ReadonlyArray<CroSplitTestReport>,
): AttributionMonthCroTestKpis {
  let active = 0;
  let completed = 0;
  for (const report of reports) {
    if (report.status === "active") {
      active += 1;
    } else if (report.status === "completed") {
      completed += 1;
    }
  }
  return {
    active,
    completed,
    total: reports.length,
  };
}

function addFunnelMap(
  target: Map<string, Map<string, FunnelDayCell>>,
  source: Map<string, Map<string, FunnelDayCell>>,
): void {
  for (const [date, productMap] of source) {
    const targetProductMap: Map<string, FunnelDayCell> =
      target.get(date) ?? new Map();
    for (const [productSlug, cell] of productMap) {
      const existing: FunnelDayCell | undefined =
        targetProductMap.get(productSlug);
      if (existing === undefined) {
        targetProductMap.set(productSlug, { ...cell });
        continue;
      }
      existing.clickThroughs += cell.clickThroughs;
      existing.revenueWithBrb += cell.revenueWithBrb;
      existing.adSpend = addNullableMetric(existing.adSpend, cell.adSpend);
      existing.impressions = addNullableMetric(
        existing.impressions,
        cell.impressions,
      );
      existing.adClicks = addNullableMetric(existing.adClicks, cell.adClicks);
    }
    target.set(date, targetProductMap);
  }
}

function resolveCustomReportingScope(
  searchParams: URLSearchParams,
): AttributionReportingScope | null {
  if (searchParams.get("range") !== "custom") return null;

  const since: string | null = searchParams.get("from");
  const until: string | null = searchParams.get("to");
  if (
    since === null ||
    until === null ||
    !isValidAttributionCustomRange(since, until)
  ) {
    return null;
  }

  return {
    range: "custom",
    since,
    until,
  };
}

export function isValidAttributionCustomRange(
  sinceValue: string | null,
  untilValue: string | null,
): boolean {
  const since: string | null = parseReportingDate(sinceValue);
  const until: string | null = parseReportingDate(untilValue);
  return since !== null && until !== null && since <= until;
}

function parseReportingDate(value: string | null): string | null {
  if (value === null || !ISO_DATE_PATTERN.test(value)) return null;

  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) return null;
  if (parsed.toISOString().slice(0, 10) !== value) return null;

  return value;
}

export function resolveMonthValueForDate(
  months: ReadonlyArray<MonthDescriptor>,
  isoDate: string,
): string | null {
  const month = months.find(
    (option) => option.since <= isoDate && isoDate <= option.until,
  );
  if (month === undefined) return null;
  return monthYm(month);
}
