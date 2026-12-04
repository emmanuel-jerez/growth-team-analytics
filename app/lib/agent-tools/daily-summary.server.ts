/**
 * Daily summary window for the agent tools: per-day totals plus window
 * totals over `daily_summary`, with the dashboard's read-time spend
 * reconciliation applied so agent numbers match dashboard numbers.
 *
 * Nothing writes `daily_summary.total_ad_spend` / `.mer` today, so the stored
 * columns are structurally null. Spend and MER are therefore resolved the way
 * `app/routes/attribution.tsx` resolves them — from in-scope
 * `daily_ad_performance` facts — and every value carries a `MetricAvailability`
 * label so a consumer can tell a recorded figure from a derived one and an
 * unknown from a zero.
 */

import { asc, between } from "drizzle-orm";

import { db } from "~/lib/db";
import { dailySummary } from "~/lib/db/schema";
import {
  describeSpendScope,
  matchResolvedSpendToDates,
  resolveDailySpend,
  SPEND_RECONCILIATION_SCOPE,
} from "~/lib/attribution/daily-spend-reconciliation";
import { fetchDailySpendCoverageFacts } from "~/lib/attribution/daily-spend-reconciliation.server";
import type {
  ChannelCountryScope,
  DailySpendReconciliationSummaryRow,
  MetricAvailability,
  ScopeSpendFact,
} from "~/lib/attribution/daily-spend-reconciliation.types";
import {
  addNullableToPresentTotal,
  divideNullableMetric,
  parseNullableNumber,
} from "~/lib/formatting/metrics";
import { markPendingRows } from "~/lib/time/marketplace-date.server";
import type { AgentToolDateRange } from "./date-range";

export const DAILY_SUMMARY_MAX_DAYS = 92;

export interface DailySummaryDay {
  date: string;
  /** Reported when recorded, else resolved from in-scope facts, else null. */
  totalAdSpend: number | null;
  totalAdSpendAvailability: MetricAvailability;
  totalAmazonRevenue: number | null;
  /** Amazon revenue / resolved spend for the day; null when either is absent. */
  mer: number | null;
  merAvailability: MetricAvailability;
  contributionMargin: number | null;
  notes: string | null;
  /**
   * Inside Amazon's ~72h Sales & Traffic restatement window, so these figures
   * may still move. Same boundary the dashboard tags rows with. On a healthy
   * day the newest returned day is pending — an agent quoting it without the
   * caveat would contradict itself the next morning — but after an ingest
   * outage the newest day can already have settled, so read the flag rather
   * than inferring it from position.
   */
  isPending: boolean;
}

/**
 * The `(channel, country)` basis of every resolved spend figure in the
 * response. It is deliberately narrower than all ad spend: TikTok, Canada, and
 * unmapped Meta spend are excluded, so `mer` is scoped efficiency rather than
 * unqualified cross-channel MER.
 */
export interface DailySummarySpendScope {
  label: string;
  pairs: ReadonlyArray<ChannelCountryScope>;
}

export interface DailySummaryWindowTotals {
  /** Resolved spend summed over `spendCoveredDays` only. */
  totalAdSpend: number | null;
  /** Amazon revenue over every returned day, including spend-less ones. */
  totalAmazonRevenue: number | null;
  contributionMargin: number | null;
  /**
   * Window efficiency, matching the dashboard KPI: Amazon revenue and resolved
   * spend from exactly the same dates. It is therefore **not**
   * `totalAmazonRevenue / totalAdSpend` whenever a returned day has revenue but
   * no resolved spend.
   */
  mer: number | null;
  /** The MER numerator: revenue summed over the spend-covered dates only. */
  amazonRevenueWithResolvedSpend: number | null;
  /** How many of the returned `days` carry a resolved or reported spend. */
  spendCoveredDays: number;
}

export interface DailySummaryWindow {
  since: string;
  until: string;
  currency: "USD";
  spendScope: DailySummarySpendScope;
  days: ReadonlyArray<DailySummaryDay>;
  totals: DailySummaryWindowTotals;
}

export interface DailySummaryQueryRow {
  date: string;
  totalAdSpend: string | null;
  totalAmazonRevenue: string | null;
  mer: string | null;
  contributionMargin: string | null;
  notes: string | null;
}

export async function fetchDailySummaryWindow(
  range: AgentToolDateRange,
): Promise<DailySummaryWindow> {
  const [rows, coverageFactsByDate]: [
    ReadonlyArray<DailySummaryQueryRow>,
    ReadonlyMap<string, ReadonlyArray<ScopeSpendFact>>,
  ] = await Promise.all([
    db
      .select({
        date: dailySummary.date,
        totalAdSpend: dailySummary.totalAdSpend,
        totalAmazonRevenue: dailySummary.totalAmazonRevenue,
        mer: dailySummary.mer,
        contributionMargin: dailySummary.contributionMargin,
        notes: dailySummary.notes,
      })
      .from(dailySummary)
      .where(between(dailySummary.date, range.since, range.until))
      .orderBy(asc(dailySummary.date)),
    fetchDailySpendCoverageFacts({
      since: range.since,
      until: range.until,
      scope: SPEND_RECONCILIATION_SCOPE,
    }),
  ]);

  return buildDailySummaryWindow(range, rows, coverageFactsByDate);
}

export function buildDailySummaryWindow(
  range: AgentToolDateRange,
  rows: ReadonlyArray<DailySummaryQueryRow>,
  coverageFactsByDate: ReadonlyMap<
    string,
    ReadonlyArray<ScopeSpendFact>
  > = new Map(),
  /** Injected so tests can freeze the Amazon restatement boundary. */
  now: Date = new Date(),
  scope: ReadonlyArray<ChannelCountryScope> = SPEND_RECONCILIATION_SCOPE,
): DailySummaryWindow {
  const summaryRows: ReadonlyArray<DailySpendReconciliationSummaryRow> =
    rows.map((row) => ({
      date: row.date,
      totalAdSpend: parseNullableNumber(row.totalAdSpend),
      totalAmazonRevenue: parseNullableNumber(row.totalAmazonRevenue),
      mer: parseNullableNumber(row.mer),
    }));
  const resolution = resolveDailySpend({
    scope,
    summaryRows,
    coverageFactsByDate,
  });

  // `days` stays sparse over `daily_summary` dates only: a date carrying spend
  // facts but no revenue row belongs to `attribution-grid`, not here.
  const days: ReadonlyArray<DailySummaryDay> = markPendingRows(
    rows.map((row) => {
      const resolved = resolution.dailyByDate.get(row.date);
      return {
        date: row.date,
        totalAdSpend: resolved?.totalAdSpend ?? null,
        totalAdSpendAvailability:
          resolved?.totalAdSpendAvailability ?? "unknown",
        totalAmazonRevenue: parseNullableNumber(row.totalAmazonRevenue),
        mer: resolved?.mer ?? null,
        merAvailability: resolved?.merAvailability ?? "unknown",
        contributionMargin: parseNullableNumber(row.contributionMargin),
        notes: row.notes,
      };
    }),
    now,
  );

  // Pair the efficiency numerator and denominator to exactly the same dates,
  // through the same matcher the dashboard range KPI uses. Raw Amazon revenue
  // stays a whole-window total so a day whose spend has not landed is still
  // counted as revenue.
  const { coveredDates, totalAdSpend } = matchResolvedSpendToDates(
    resolution,
    days.map((day) => day.date),
  );
  let totalAmazonRevenue: number | null = null;
  let amazonRevenueWithResolvedSpend: number | null = null;
  let contributionMargin: number | null = null;
  for (const day of days) {
    totalAmazonRevenue = addNullableToPresentTotal(
      totalAmazonRevenue,
      day.totalAmazonRevenue,
    );
    contributionMargin = addNullableToPresentTotal(
      contributionMargin,
      day.contributionMargin,
    );
    if (coveredDates.has(day.date)) {
      amazonRevenueWithResolvedSpend = addNullableToPresentTotal(
        amazonRevenueWithResolvedSpend,
        day.totalAmazonRevenue,
      );
    }
  }

  return {
    since: range.since,
    until: range.until,
    currency: "USD",
    spendScope: { label: describeSpendScope(scope), pairs: scope },
    days,
    totals: {
      totalAdSpend,
      totalAmazonRevenue,
      contributionMargin,
      mer: divideNullableMetric(amazonRevenueWithResolvedSpend, totalAdSpend),
      amazonRevenueWithResolvedSpend,
      spendCoveredDays: coveredDates.size,
    },
  };
}
