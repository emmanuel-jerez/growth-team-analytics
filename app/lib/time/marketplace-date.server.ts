/**
 * Shared helpers for marketplace-local (Amazon US) date math.
 *
 * The US Amazon marketplace (`ATVPDKIKX0DER`) reports days against
 * `America/Los_Angeles` boundaries, so every place that compares "did
 * this happen today yet?" against SP-API data must agree on that
 * timezone. This module is the single source of truth for:
 *
 *   - the timezone string
 *   - the "today in marketplace-local" calculation
 *   - the 72h restatement window Amazon applies to Sales & Traffic
 *     reports (see `app/lib/ingest/amazon-ingest.server.ts`)
 *
 * Server-only: only callers are route loaders and the ingest CLI.
 */

export const MARKETPLACE_TIMEZONE = "America/Los_Angeles";

/**
 * Amazon may restate Sales & Traffic numbers for up to ~72h after the
 * day closes (late B2B settlements, returns, etc.). The daily ingest
 * re-fetches a 7-day trailing window to absorb this; the home
 * dashboard uses the same constant to flag rows as "pending" in the
 * UI so viewers know a recent number may still move.
 */
export const AMAZON_RESTATEMENT_WINDOW_DAYS = 3;

/**
 * Returns the marketplace-local calendar date for `d` as `YYYY-MM-DD`.
 *
 * `en-CA` formats as `YYYY-MM-DD`, matching what the SP-API returns
 * and what `daily_summary.date` stores.
 */
export function pacificDateString(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: MARKETPLACE_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

/**
 * Adds `days` (may be negative) to a `YYYY-MM-DD` string and returns
 * the same `YYYY-MM-DD` shape. Pure calendar arithmetic — does not
 * touch the timezone, so a `pacificDateString(now)` shifted by
 * `-1` stays in marketplace-local terms.
 */
/**
 * The earliest marketplace-local date still inside Amazon's restatement
 * window: any date `>=` this one may still move. Callers that tag rows
 * built from `daily_summary` should use `markPendingRows`; callers that
 * also plot dates with no `daily_summary` row yet (e.g. a day where Meta
 * spend has landed but Amazon revenue has not) need the boundary itself
 * so those dates are not silently presented as settled.
 */
export function pendingSinceDate(now: Date): string {
  return addDays(pacificDateString(now), -(AMAZON_RESTATEMENT_WINDOW_DAYS - 1));
}

/**
 * Tags each input row with `isPending: true` when its `date`
 * (marketplace-local `YYYY-MM-DD`) falls inside Amazon's ~72h Sales &
 * Traffic restatement window — i.e. the last
 * `AMAZON_RESTATEMENT_WINDOW_DAYS` calendar days ending on `now`'s
 * marketplace-local today. Pure — callers pass `now` so tests can
 * freeze it.
 */
export function markPendingRows<T extends { date: string }>(
  rows: ReadonlyArray<T>,
  now: Date,
): Array<T & { isPending: boolean }> {
  const pendingSince = pendingSinceDate(now);
  return rows.map((row) => ({ ...row, isPending: row.date >= pendingSince }));
}

export function addDays(yyyymmdd: string, days: number): string {
  const [yStr, mStr, dStr] = yyyymmdd.split("-");
  if (yStr === undefined || mStr === undefined || dStr === undefined) {
    throw new Error(`addDays: invalid date string ${yyyymmdd}`);
  }
  const y = Number.parseInt(yStr, 10);
  const m = Number.parseInt(mStr, 10);
  const d = Number.parseInt(dStr, 10);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
