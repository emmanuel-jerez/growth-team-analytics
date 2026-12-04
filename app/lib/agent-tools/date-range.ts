/**
 * Date-range parsing for the agent tool endpoints. Ranges are inclusive ISO
 * dates and bounded per endpoint so responses stay compact for LLM
 * consumption; the bound doubles as the abuse backstop for these
 * internet-reachable routes.
 */

const ISO_DATE_PATTERN: RegExp = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_DAY = 86_400_000;

export interface AgentToolDateRange {
  since: string;
  until: string;
  /** Inclusive day count of the range. */
  days: number;
}

export type AgentToolDateRangeResult =
  { ok: true; range: AgentToolDateRange } | { ok: false; error: string };

export function parseAgentToolDateRange(
  searchParams: URLSearchParams,
  maxDays: number,
): AgentToolDateRangeResult {
  const since: string | null = parseIsoDate(searchParams.get("since"));
  const until: string | null = parseIsoDate(searchParams.get("until"));
  if (since === null || until === null) {
    return {
      ok: false,
      error: "since and until are required as valid ISO dates (YYYY-MM-DD)",
    };
  }
  if (since > until) {
    return { ok: false, error: "since must be on or before until" };
  }

  const days: number = inclusiveDayCount(since, until);
  if (days > maxDays) {
    return {
      ok: false,
      error: `date range too large: ${String(days)} days requested, maximum is ${String(maxDays)}`,
    };
  }

  return { ok: true, range: { since, until, days } };
}

export function parseIsoDate(value: string | null): string | null {
  if (value === null || !ISO_DATE_PATTERN.test(value)) return null;

  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) return null;
  if (parsed.toISOString().slice(0, 10) !== value) return null;

  return value;
}

function inclusiveDayCount(since: string, until: string): number {
  const sinceMs: number = Date.parse(`${since}T00:00:00.000Z`);
  const untilMs: number = Date.parse(`${until}T00:00:00.000Z`);
  return Math.round((untilMs - sinceMs) / MS_PER_DAY) + 1;
}
