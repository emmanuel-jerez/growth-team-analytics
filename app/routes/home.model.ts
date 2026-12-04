import { monthYear } from "~/lib/months/months";
import type {
  AmazonDailyRevenueRow,
  AmazonRevenueSummary,
  MonthData,
  MonthDescriptor,
  RevenueSortDirection,
} from "./home.types";

const DAY_NAMES: ReadonlyArray<string> = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

export interface RawAmazonDailyRevenueRow {
  date: string;
  dayOfWeek: number | null;
  totalAmazonRevenue: string | null;
}

export interface MonthDataYearGroup {
  year: string;
  months: ReadonlyArray<MonthData>;
}

export function dayOfWeekName(dayIndex: number | null): string {
  if (dayIndex === null) return "Unknown";
  return DAY_NAMES[dayIndex] ?? "Unknown";
}

export function isWeekend(dayOfWeek: string): boolean {
  return dayOfWeek === "Saturday" || dayOfWeek === "Sunday";
}

export function toAmazonDailyRevenueRow(
  row: RawAmazonDailyRevenueRow,
): Omit<AmazonDailyRevenueRow, "isPending"> {
  return {
    date: row.date,
    dayOfWeek: dayOfWeekName(row.dayOfWeek),
    totalRevenue: Number.parseFloat(row.totalAmazonRevenue ?? "0"),
  };
}

export function summarizeAmazonRevenueRows(
  rows: ReadonlyArray<AmazonDailyRevenueRow>,
): AmazonRevenueSummary {
  let totalRevenue = 0;
  let peakDay = { date: "", revenue: 0 };
  let lowestDay = { date: "", revenue: Number.MAX_SAFE_INTEGER };
  let pendingDaysCount = 0;

  for (const row of rows) {
    totalRevenue += row.totalRevenue;
    if (row.totalRevenue > peakDay.revenue) {
      peakDay = { date: row.date, revenue: row.totalRevenue };
    }
    if (row.totalRevenue < lowestDay.revenue) {
      lowestDay = { date: row.date, revenue: row.totalRevenue };
    }
    if (row.isPending) pendingDaysCount += 1;
  }

  return {
    totalRevenue,
    dailyAverage: rows.length > 0 ? totalRevenue / rows.length : 0,
    peakDay,
    lowestDay: rows.length > 0 ? lowestDay : { date: "", revenue: 0 },
    daysCount: rows.length,
    pendingDaysCount,
  };
}

export function buildMonthData(
  month: MonthDescriptor,
  allRows: ReadonlyArray<AmazonDailyRevenueRow>,
): MonthData {
  const rows = allRows.filter(
    (row) => row.date >= month.since && row.date <= month.until,
  );
  return { month, rows, summary: summarizeAmazonRevenueRows(rows) };
}

export function groupMonthDataByYear(
  months: ReadonlyArray<MonthData>,
): ReadonlyArray<MonthDataYearGroup> {
  const groups: MonthDataYearGroup[] = [];

  for (const monthData of months) {
    const year = monthYear(monthData.month);
    const latestGroup = groups[groups.length - 1];

    if (latestGroup !== undefined && latestGroup.year === year) {
      groups[groups.length - 1] = {
        year,
        months: [...latestGroup.months, monthData],
      };
      continue;
    }

    groups.push({ year, months: [monthData] });
  }

  return groups;
}

export function sortAmazonRevenueRows(
  rows: ReadonlyArray<AmazonDailyRevenueRow>,
  direction: RevenueSortDirection,
): ReadonlyArray<AmazonDailyRevenueRow> {
  if (direction === "none") return rows;
  return [...rows].sort((a, b) =>
    direction === "asc"
      ? a.totalRevenue - b.totalRevenue
      : b.totalRevenue - a.totalRevenue,
  );
}
