import type { MonthDescriptor, MonthYearGroup } from "./months.types";

export type { MonthDescriptor, MonthYearGroup } from "./months.types";

const MONTH_FORMATTER = new Intl.DateTimeFormat("en-US", {
  month: "long",
  timeZone: "UTC",
});

export const MONTHS_2026: ReadonlyArray<MonthDescriptor> = [
  {
    key: "2026-01",
    label: "January",
    since: "2026-01-01",
    until: "2026-01-31",
  },
  {
    key: "2026-02",
    label: "February",
    since: "2026-02-01",
    until: "2026-02-28",
  },
  {
    key: "2026-03",
    label: "March",
    since: "2026-03-01",
    until: "2026-03-31",
  },
  {
    key: "2026-04",
    label: "April",
    since: "2026-04-01",
    until: "2026-04-30",
  },
  { key: "2026-05", label: "May", since: "2026-05-01", until: "2026-05-31" },
];

export const CURRENT_MONTH_KEY: string = "2026-05";

/**
 * ISO month identifier (e.g. "2026-05") for a descriptor. Derived from
 * `since` so the descriptor list stays the single source of truth.
 */
export function monthYm(month: MonthDescriptor): string {
  return month.since.slice(0, 7);
}

export function monthYear(month: MonthDescriptor): string {
  return month.since.slice(0, 4);
}

export function formatMonthYear(month: MonthDescriptor): string {
  return `${month.label} ${monthYear(month)}`;
}

function parseIsoDateParts(isoDate: string): {
  year: number;
  monthIndex: number;
} | null {
  const match: RegExpMatchArray | null = /^(\d{4})-(\d{2})-\d{2}$/.exec(
    isoDate,
  );
  if (match === null) return null;

  const [, yearText, monthText] = match;
  if (yearText === undefined || monthText === undefined) return null;

  const year = Number.parseInt(yearText, 10);
  const month = Number.parseInt(monthText, 10);
  if (!Number.isFinite(year) || !Number.isFinite(month)) return null;
  if (month < 1 || month > 12) return null;

  return { year, monthIndex: month - 1 };
}

function isoMonthDate(year: number, monthIndex: number, day: number): string {
  const date = new Date(Date.UTC(year, monthIndex, day));
  return date.toISOString().slice(0, 10);
}

export function buildMonthDescriptor(
  year: number,
  monthIndex: number,
): MonthDescriptor {
  const firstOfMonth = new Date(Date.UTC(year, monthIndex, 1));
  const label = MONTH_FORMATTER.format(firstOfMonth);

  return {
    key: firstOfMonth.toISOString().slice(0, 7),
    label,
    since: isoMonthDate(year, monthIndex, 1),
    until: isoMonthDate(year, monthIndex + 1, 0),
  };
}

export function buildMonthDescriptorsForDateRange(
  firstDate: string,
  lastDate: string,
): ReadonlyArray<MonthDescriptor> {
  const first = parseIsoDateParts(firstDate);
  const last = parseIsoDateParts(lastDate);
  if (first === null || last === null) return [];

  const months: MonthDescriptor[] = [];
  let year = first.year;
  let monthIndex = first.monthIndex;

  while (
    year < last.year ||
    (year === last.year && monthIndex <= last.monthIndex)
  ) {
    months.push(buildMonthDescriptor(year, monthIndex));
    monthIndex += 1;

    if (monthIndex > 11) {
      monthIndex = 0;
      year += 1;
    }
  }

  return months;
}

export function groupMonthDescriptorsByYear(
  months: ReadonlyArray<MonthDescriptor>,
): ReadonlyArray<MonthYearGroup> {
  const groups: MonthYearGroup[] = [];

  for (const month of months) {
    const year = monthYear(month);
    const latestGroup = groups[groups.length - 1];

    if (latestGroup !== undefined && latestGroup.year === year) {
      groups[groups.length - 1] = {
        year,
        months: [...latestGroup.months, month],
      };
      continue;
    }

    groups.push({ year, months: [month] });
  }

  return groups;
}

/**
 * Resolve a `?month=YYYY-MM` URL param to a descriptor. Falls back to an
 * explicit descriptor key when supplied, then to the latest descriptor.
 * Returns `null` only if the descriptor list is empty.
 */
export function resolveMonth(
  ym: string | null,
  months: ReadonlyArray<MonthDescriptor> = MONTHS_2026,
  fallbackMonthKey?: string,
): MonthDescriptor | null {
  if (ym !== null) {
    const matched: MonthDescriptor | undefined = months.find(
      (m: MonthDescriptor) => monthYm(m) === ym,
    );
    if (matched !== undefined) return matched;
  }
  if (fallbackMonthKey !== undefined) {
    const current: MonthDescriptor | undefined = months.find(
      (m: MonthDescriptor) => m.key === fallbackMonthKey,
    );
    if (current !== undefined) return current;
  }
  return months[months.length - 1] ?? null;
}
