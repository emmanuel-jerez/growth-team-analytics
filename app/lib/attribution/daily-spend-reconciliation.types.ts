/**
 * Types for the daily spend reconciliation model. This layer resolves a
 * missing `daily_summary.total_ad_spend` for a reporting window from in-scope
 * `(channel, country)` daily facts and derives daily MER at read time. The
 * audit backfill additionally emits durable per-day coverage evidence —
 * without ever overwriting recorded history or fabricating a reported zero.
 *
 * Availability is tri-state and deliberately distinct from the numeric value:
 * - `reported`  — a non-null `daily_summary` value was recorded; it always wins.
 * - `resolved`  — the recorded value was null and we derived it from complete
 *                 in-scope facts (or, for MER, from resolved spend).
 * - `unknown`   — neither a recorded value nor complete facts exist; the metric
 *                 stays null (hidden), never coerced to 0.
 */
export type MetricAvailability = "reported" | "resolved" | "unknown";

/** An in-scope advertising surface: a `(channel, country)` pair. */
export interface ChannelCountryScope {
  readonly channelSlug: string;
  readonly countryCode: string;
}

/**
 * Aggregated daily spend facts for one in-scope pair on one date, summed from
 * `daily_ad_performance`. `spend` is the sum of non-null `ad_spend`; it is null
 * only when no non-null spend row exists. `spendFactCount` counts rows with a
 * non-null `ad_spend`, so `spendFactCount > 0` is the coverage signal for the
 * pair (row presence, mirroring the Attribution row-presence rule).
 *
 * **Product axis (deliberate).** `daily_ad_performance` is keyed by
 * `(date, channel, country, product)`, and the sum spans *every* product for the
 * pair — not the enumerated dashboard funnel slugs the per-product tables use.
 * That keeps the current mapped Meta/USA denominator complete across its
 * mapped product axis.
 * Its numerator, `daily_summary.total_amazon_revenue`, is whole-account
 * revenue, so this remains scope-specific efficiency rather than cross-channel
 * MER until TikTok spend coverage exists. Two consequences to keep in mind:
 * - The KPI/grid "Mapped Meta/USA ad spend" legitimately exceeds the sum of
 *   the funnel tables whenever spend exists on a product with no dashboard
 *   surface.
 * - Coverage is decided at pair grain, so it cannot see a *product* that is
 *   missing on one date. A day where only some products have landed still reads
 *   `covered`, which makes the resolved total a floor, not a guaranteed total.
 *   The Meta ingest re-fetches a trailing 7-day window, so recent days converge;
 *   trailing dates are flagged `isPending` in the trend so a dip is legible as
 *   "still landing" rather than a real spend drop. Spend that never matched a
 *   `(channel, country, product)` at all stays in
 *   `meta_url_spend_coverage_diagnostics` and is out of this total by design.
 */
export interface ScopeSpendFact {
  readonly channelSlug: string;
  readonly countryCode: string;
  readonly spend: number | null;
  readonly spendFactCount: number;
}

/** The subset of a daily summary row the reconciliation reads. */
export interface DailySpendReconciliationSummaryRow {
  readonly date: string;
  readonly totalAdSpend: number | null;
  readonly totalAmazonRevenue: number | null;
  readonly mer: number | null;
}

/** Resolved spend + MER for a single date, with per-metric availability. */
export interface ResolvedDailyMetrics {
  readonly date: string;
  readonly totalAdSpend: number | null;
  readonly totalAdSpendAvailability: MetricAvailability;
  readonly mer: number | null;
  readonly merAvailability: MetricAvailability;
}

/**
 * Durable coverage evidence for one `(date, channel, country)`. `covered`
 * mirrors `spendFactCount > 0`. Written per in-window date so absent facts are
 * recorded as `covered = false` (a missing date), not omitted.
 */
export interface DailySpendCoverageRecord {
  readonly date: string;
  readonly channelSlug: string;
  readonly countryCode: string;
  readonly covered: boolean;
  readonly spend: number | null;
  readonly spendFactCount: number;
}

export interface ReconciliationWindow {
  readonly since: string;
  readonly until: string;
}

/**
 * Read-time spend/MER resolution. It intentionally contains only dates present
 * in the loaded summary rows or spend facts, never synthesized calendar dates.
 */
export interface DailySpendResolution {
  readonly scope: ReadonlyArray<ChannelCountryScope>;
  /** Resolved metrics for every date with a summary row or spend facts, sorted. */
  readonly daily: ReadonlyArray<ResolvedDailyMetrics>;
  readonly dailyByDate: ReadonlyMap<string, ResolvedDailyMetrics>;
}

/**
 * Audit-backfill resolution, which extends read-time resolution with every
 * in-window coverage row needed for durable persistence.
 */
export interface DailySpendReconciliation extends DailySpendResolution {
  readonly window: ReconciliationWindow;
  /** One record per in-window date × in-scope pair, for durable persistence. */
  readonly coverage: ReadonlyArray<DailySpendCoverageRecord>;
  /**
   * True only when every in-window date resolved to `reported` or `resolved`
   * spend. This is the coverage-audit signal — it decides whether a backfill run
   * finishes `succeeded` or `partial`. It deliberately does **not** gate the
   * range-grain total: `sumResolvedDailyAdSpend` sums whatever resolved, so a
   * partially covered window understates rather than hides (gating would blank
   * the whole current month, whose trailing days are always uncovered).
   */
  readonly windowSpendComplete: boolean;
}
