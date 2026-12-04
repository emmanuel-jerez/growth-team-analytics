import { divideNullableMetric } from "~/lib/formatting/metrics";
import type { AttributionPlatform } from "~/lib/ingest/attribution-campaign-parser.types";
import type { IngestSource } from "~/lib/ingest/ingest.types";
import type {
  ChannelCountryScope,
  DailySpendCoverageRecord,
  DailySpendReconciliation,
  DailySpendResolution,
  DailySpendReconciliationSummaryRow,
  MetricAvailability,
  ReconciliationWindow,
  ResolvedDailyMetrics,
  ScopeSpendFact,
} from "./daily-spend-reconciliation.types";

/**
 * `ingest_runs.source` used for reconciliation audit runs. Declared in the pure
 * module so consumers that only need the vocabulary — e.g. the ingest-health
 * agent tool, which must not treat a by-design `partial` reconciliation run as a
 * degraded ingest — can import it without pulling in the server layer.
 */
export const SPEND_RECONCILIATION_SOURCE: IngestSource = "spend_reconciliation";

/**
 * The country whose revenue backs every metric this reconciliation feeds.
 * `daily_summary.total_amazon_revenue` is US-marketplace-only, and the
 * Attribution revenue series filters `country_code = 'USA'`, so an in-scope pair
 * from another country would add spend to a denominator whose numerator excludes
 * it — silently deflating MER and ROAS. `reconcileDailySpend` enforces this.
 */
export const RECONCILIATION_REVENUE_COUNTRY = "USA";

/**
 * In-scope `(channel, country)` pairs whose daily facts may resolve a null
 * `daily_summary.total_ad_spend`. Meta/USA only for now: it is the sole pair
 * with verified complete daily coverage (GT-3). Widening this set — partial
 * Canada, un-ingested TikTok — is a deliberate product decision gated on
 * verified per-day coverage; do not add a pair until its facts are trustworthy.
 * A resolved "total" therefore currently means "mapped Meta/USA spend", by
 * design.
 *
 * Adding a non-USA pair also requires a matching revenue numerator first; see
 * `RECONCILIATION_REVENUE_COUNTRY`.
 */
export const SPEND_RECONCILIATION_SCOPE: ReadonlyArray<ChannelCountryScope> = [
  { channelSlug: "meta", countryCode: "USA" },
];

/**
 * Display names for the channel slugs a scope can hold. The scope label is a
 * user- and agent-facing disclosure, so "TikTok" must not read as "Tiktok"; an
 * unmapped slug falls back to its raw form rather than silently mis-casing a
 * newly added channel.
 */
const CHANNEL_DISPLAY_NAMES: Readonly<Record<string, string>> = {
  meta: "Meta",
  tiktok: "TikTok",
};

/**
 * The scope's `(channel, country)` pairs as a human phrase — "Meta/USA", or
 * "Meta/USA + TikTok/USA" once widened.
 */
export function describeSpendScopePairs(
  scope: ReadonlyArray<ChannelCountryScope>,
): string {
  return scope
    .map((pair) => {
      const channel: string =
        CHANNEL_DISPLAY_NAMES[pair.channelSlug] ?? pair.channelSlug;
      return `${channel}/${pair.countryCode}`;
    })
    .join(" + ");
}

/**
 * Human-readable basis for every resolved spend and efficiency figure derived
 * from `scope`. Derived rather than written out, so widening the scope changes
 * the wording every surface must use instead of silently leaving them narrating
 * "Meta/USA" over a wider denominator. Lives beside the scope constant because
 * both the dashboard labels (`app/routes/attribution.metrics.ts`) and the agent
 * daily-summary response are pinned to it.
 */
export function describeSpendScope(
  scope: ReadonlyArray<ChannelCountryScope>,
): string {
  if (scope.length === 0) return "no in-scope ad spend";
  return `mapped ${describeSpendScopePairs(scope)} ad spend`;
}

/** The live scope's pair phrase: currently "Meta/USA". */
export const SPEND_RECONCILIATION_SCOPE_PAIRS_LABEL: string =
  describeSpendScopePairs(SPEND_RECONCILIATION_SCOPE);

/** The live scope's basis label: currently "mapped Meta/USA ad spend". */
export const SPEND_RECONCILIATION_SCOPE_LABEL: string = describeSpendScope(
  SPEND_RECONCILIATION_SCOPE,
);

/**
 * Platforms whose Attribution revenue may be divided by resolved spend. Derived
 * from the scope so a ROAS numerator can never span channels the denominator
 * does not cover: with a Meta-only spend scope and no TikTok spend ingest
 * (GT-5), dividing Meta + TikTok revenue by Meta spend would overstate ROAS.
 */
export function spendScopePlatforms(
  scope: ReadonlyArray<ChannelCountryScope>,
): ReadonlyArray<AttributionPlatform> {
  const platforms = new Set<AttributionPlatform>();
  for (const pair of scope) {
    if (pair.channelSlug === "meta") platforms.add("META");
    if (pair.channelSlug === "tiktok") platforms.add("TIKTOK");
  }
  return [...platforms];
}

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Inclusive calendar dates from `since` to `until` as `YYYY-MM-DD`. Pure UTC
 * arithmetic so it can live beside the reconciliation without a server import.
 */
export function enumerateDates(since: string, until: string): string[] {
  if (!ISO_DATE_PATTERN.test(since) || !ISO_DATE_PATTERN.test(until)) {
    throw new Error(
      `enumerateDates expects YYYY-MM-DD bounds; got since=${since} until=${until}.`,
    );
  }
  if (since > until) return [];
  const dates: string[] = [];
  const end = new Date(`${until}T00:00:00.000Z`);
  for (
    let cursor = new Date(`${since}T00:00:00.000Z`);
    cursor.getTime() <= end.getTime();
    cursor.setUTCDate(cursor.getUTCDate() + 1)
  ) {
    dates.push(cursor.toISOString().slice(0, 10));
  }
  return dates;
}

function scopeKey(scope: ChannelCountryScope): string {
  return `${scope.channelSlug}::${scope.countryCode}`;
}

function findScopeFact(
  facts: ReadonlyArray<ScopeSpendFact>,
  scope: ChannelCountryScope,
): ScopeSpendFact | undefined {
  return facts.find(
    (fact) =>
      fact.channelSlug === scope.channelSlug &&
      fact.countryCode === scope.countryCode,
  );
}

function assertScopeUsesRevenueCountry(
  scope: ReadonlyArray<ChannelCountryScope>,
): void {
  for (const pair of scope) {
    if (pair.countryCode !== RECONCILIATION_REVENUE_COUNTRY) {
      throw new Error(
        `resolveDailySpend scope includes (${pair.channelSlug}, ${pair.countryCode}), but every metric it feeds divides ${RECONCILIATION_REVENUE_COUNTRY}-only revenue. Add a matching revenue numerator before widening the country axis.`,
      );
    }
  }
}

function assertFactsAreInScope(
  scope: ReadonlyArray<ChannelCountryScope>,
  coverageFactsByDate: ReadonlyMap<string, ReadonlyArray<ScopeSpendFact>>,
): void {
  const scopeKeys = new Set(scope.map(scopeKey));
  for (const facts of coverageFactsByDate.values()) {
    for (const fact of facts) {
      if (!scopeKeys.has(scopeKey(fact))) {
        throw new Error(
          `resolveDailySpend received a spend fact for out-of-scope pair (${fact.channelSlug}, ${fact.countryCode}).`,
        );
      }
    }
  }
}

/**
 * Resolve spend for one date. A recorded (non-null) `daily_summary` spend is
 * `reported` and returned untouched (invariant 6). Otherwise spend `resolves`
 * only when every in-scope pair is covered for the date; if any pair is
 * uncovered the spend stays null (`unknown` → hidden). A covered day whose
 * facts sum to 0 resolves to a reported 0, never a gap.
 */
function resolveSpendForDate(
  reportedSpend: number | null,
  scope: ReadonlyArray<ChannelCountryScope>,
  facts: ReadonlyArray<ScopeSpendFact>,
): { totalAdSpend: number | null; availability: MetricAvailability } {
  if (reportedSpend !== null) {
    return { totalAdSpend: reportedSpend, availability: "reported" };
  }
  if (scope.length === 0) {
    return { totalAdSpend: null, availability: "unknown" };
  }

  let resolvedSpend = 0;
  for (const pair of scope) {
    const fact = findScopeFact(facts, pair);
    if (fact === undefined || fact.spendFactCount <= 0 || fact.spend === null) {
      return { totalAdSpend: null, availability: "unknown" };
    }
    resolvedSpend += fact.spend;
  }
  return { totalAdSpend: resolvedSpend, availability: "resolved" };
}

/**
 * Resolve daily MER. A recorded `mer` wins (invariant 6). Otherwise it derives
 * from `total_amazon_revenue / resolved spend` with a zero-guard, only when
 * both operands are present (GT-7). Never fabricated from a partial operand.
 */
function resolveMerForDate(
  recordedMer: number | null,
  totalAmazonRevenue: number | null,
  resolvedSpend: number | null,
): { mer: number | null; availability: MetricAvailability } {
  if (recordedMer !== null) {
    return { mer: recordedMer, availability: "reported" };
  }
  const derived = divideNullableMetric(totalAmazonRevenue, resolvedSpend);
  if (derived === null) {
    return { mer: null, availability: "unknown" };
  }
  return { mer: derived, availability: "resolved" };
}

function resolveDate(
  date: string,
  summaryRow: DailySpendReconciliationSummaryRow | undefined,
  facts: ReadonlyArray<ScopeSpendFact>,
  scope: ReadonlyArray<ChannelCountryScope>,
): ResolvedDailyMetrics {
  const spend = resolveSpendForDate(
    summaryRow?.totalAdSpend ?? null,
    scope,
    facts,
  );
  const mer = resolveMerForDate(
    summaryRow?.mer ?? null,
    summaryRow?.totalAmazonRevenue ?? null,
    spend.totalAdSpend,
  );
  return {
    date,
    totalAdSpend: spend.totalAdSpend,
    totalAdSpendAvailability: spend.availability,
    mer: mer.mer,
    merAvailability: mer.availability,
  };
}

/**
 * Resolve spend and MER from the loaded summary rows and in-scope spend facts.
 * This read-path helper deliberately visits only dates with data; it must not
 * materialize calendar coverage for a user-selected dashboard range. The audit
 * backfill uses `reconcileDailySpend` when it needs every missing date persisted.
 */
export function resolveDailySpend(input: {
  scope: ReadonlyArray<ChannelCountryScope>;
  summaryRows: ReadonlyArray<DailySpendReconciliationSummaryRow>;
  coverageFactsByDate: ReadonlyMap<string, ReadonlyArray<ScopeSpendFact>>;
}): DailySpendResolution {
  const { scope, summaryRows, coverageFactsByDate } = input;
  assertScopeUsesRevenueCountry(scope);
  assertFactsAreInScope(scope, coverageFactsByDate);
  const summaryByDate = new Map<string, DailySpendReconciliationSummaryRow>(
    summaryRows.map((row) => [row.date, row]),
  );

  const resolvedDates = new Set<string>([
    ...summaryByDate.keys(),
    ...coverageFactsByDate.keys(),
  ]);
  const daily: ResolvedDailyMetrics[] = [...resolvedDates]
    .sort()
    .map((date) =>
      resolveDate(
        date,
        summaryByDate.get(date),
        coverageFactsByDate.get(date) ?? [],
        scope,
      ),
    );
  const dailyByDate = new Map<string, ResolvedDailyMetrics>(
    daily.map((metrics) => [metrics.date, metrics]),
  );

  return { scope, daily, dailyByDate };
}

/**
 * Reconcile daily spend and MER for an audit-backfill window. In addition to
 * `resolveDailySpend`, this materializes every in-window date × in-scope pair
 * so absent facts persist as durable coverage evidence.
 */
export function reconcileDailySpend(input: {
  scope: ReadonlyArray<ChannelCountryScope>;
  window: ReconciliationWindow;
  summaryRows: ReadonlyArray<DailySpendReconciliationSummaryRow>;
  coverageFactsByDate: ReadonlyMap<string, ReadonlyArray<ScopeSpendFact>>;
}): DailySpendReconciliation {
  const { scope, window, summaryRows, coverageFactsByDate } = input;
  const resolution = resolveDailySpend({
    scope,
    summaryRows,
    coverageFactsByDate,
  });

  const windowDates = enumerateDates(window.since, window.until);
  const coverage: DailySpendCoverageRecord[] = [];
  let windowSpendComplete = true;
  for (const date of windowDates) {
    const facts = coverageFactsByDate.get(date) ?? [];
    for (const pair of scope) {
      const fact = findScopeFact(facts, pair);
      const spendFactCount = fact?.spendFactCount ?? 0;
      coverage.push({
        date,
        channelSlug: pair.channelSlug,
        countryCode: pair.countryCode,
        covered: spendFactCount > 0,
        spend: spendFactCount > 0 ? (fact?.spend ?? null) : null,
        spendFactCount,
      });
    }
    const resolved =
      resolution.dailyByDate.get(date) ??
      resolveDate(date, undefined, facts, scope);
    if (resolved.totalAdSpendAvailability === "unknown") {
      windowSpendComplete = false;
    }
  }

  return {
    ...resolution,
    window,
    coverage,
    windowSpendComplete: windowDates.length > 0 && windowSpendComplete,
  };
}

/**
 * Range-grain total spend for the KPI card: the null-aware sum of resolved daily
 * spend (null when no day has a spend value, matching the prior month-KPI
 * semantics — only the source changes from raw `daily_summary` spend to resolved
 * spend). Per-day gaps are already hidden in the daily trend; the calendar-level
 * completeness signal for coverage audits is `windowSpendComplete`, not this.
 *
 * `includeDates` must contain only summary-row dates with resolved spend. Its
 * caller pairs this denominator with Amazon revenue from the same dates. Spend
 * facts can land before Amazon revenue, while revenue can also land before
 * in-scope spend; including either unmatched date would bias range efficiency
 * and put the KPI tile above the summary grid out of step with its totals line.
 * Such days still plot in the daily trend, flagged pending.
 */
export function sumResolvedDailyAdSpend(
  daily: ReadonlyArray<ResolvedDailyMetrics>,
  includeDates: ReadonlySet<string>,
): number | null {
  let total: number | null = null;
  for (const metrics of daily) {
    if (metrics.totalAdSpend === null) continue;
    if (!includeDates.has(metrics.date)) continue;
    total = (total ?? 0) + metrics.totalAdSpend;
  }
  return total;
}

/** The spend-covered subset of a window, and its spend total. */
export interface MatchedSpendDates {
  /** The `dates` whose resolved spend is known, in input order. */
  readonly coveredDates: ReadonlySet<string>;
  /** `sumResolvedDailyAdSpend` over exactly `coveredDates`. */
  readonly totalAdSpend: number | null;
}

/**
 * Select the dates a range-grain efficiency ratio may span: those of `dates`
 * whose resolved spend is known. The caller pairs this denominator with
 * revenue summed over the same set, so numerator and denominator can never
 * cover different days.
 *
 * Shared by the dashboard range KPI (`attribution.tsx`) and the agent
 * daily-summary window so the two cannot define "covered" differently — the
 * ratios they publish are compared against each other by humans and agents.
 */
export function matchResolvedSpendToDates(
  resolution: DailySpendResolution,
  dates: ReadonlyArray<string>,
): MatchedSpendDates {
  const coveredDates = new Set<string>(
    dates.filter((date) => {
      const resolved = resolution.dailyByDate.get(date);
      return resolved !== undefined && resolved.totalAdSpend !== null;
    }),
  );
  return {
    coveredDates,
    totalAdSpend: sumResolvedDailyAdSpend(resolution.daily, coveredDates),
  };
}
