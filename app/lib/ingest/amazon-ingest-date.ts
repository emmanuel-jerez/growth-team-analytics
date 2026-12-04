import type { IngestWindow } from "./amazon-ingest.types";

export function enumerateInclusiveDates(window: IngestWindow): string[] {
  const since = parseIsoDateUtc(window.since, "since");
  const until = parseIsoDateUtc(window.until, "until");
  if (since.getTime() > until.getTime()) {
    throw new Error(
      `enumerateInclusiveDates: since must be on or before until (${window.since} > ${window.until})`,
    );
  }

  const dates: string[] = [];
  for (
    let cursor = since;
    cursor.getTime() <= until.getTime();
    cursor = addUtcDays(cursor, 1)
  ) {
    dates.push(formatIsoDateUtc(cursor));
  }
  return dates;
}

/**
 * Day-of-week convention: `0=Sunday ... 6=Saturday`, matching Postgres'
 * `EXTRACT(DOW FROM date)` and JavaScript's `Date#getUTCDay()`.
 */
export function dayOfWeekForDate(yyyymmdd: string): number {
  const [yStr, mStr, dStr] = yyyymmdd.split("-");
  if (yStr === undefined || mStr === undefined || dStr === undefined) {
    throw new Error(`dayOfWeekForDate: invalid date string ${yyyymmdd}`);
  }
  const y = Number.parseInt(yStr, 10);
  const m = Number.parseInt(mStr, 10);
  const d = Number.parseInt(dStr, 10);
  if (Number.isNaN(y) || Number.isNaN(m) || Number.isNaN(d)) {
    throw new Error(`dayOfWeekForDate: invalid date string ${yyyymmdd}`);
  }
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function parseIsoDateUtc(value: string, label: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`enumerateInclusiveDates: invalid ${label} date ${value}`);
  }
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || formatIsoDateUtc(date) !== value) {
    throw new Error(`enumerateInclusiveDates: invalid ${label} date ${value}`);
  }
  return date;
}

function addUtcDays(date: Date, days: number): Date {
  const next = new Date(date.getTime());
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

function formatIsoDateUtc(date: Date): string {
  return date.toISOString().slice(0, 10);
}
