import { describe, expect, it } from "vitest";
import {
  buildMonthData,
  dayOfWeekName,
  groupMonthDataByYear,
  sortAmazonRevenueRows,
  summarizeAmazonRevenueRows,
  toAmazonDailyRevenueRow,
} from "./home.model";
import type { AmazonDailyRevenueRow, MonthData } from "./home.types";

function revenueRow(
  date: string,
  totalRevenue: number,
  isPending = false,
): AmazonDailyRevenueRow {
  return {
    date,
    dayOfWeek: "Monday",
    totalRevenue,
    isPending,
  };
}

function monthData(key: string, label: string): MonthData {
  return {
    month: {
      key,
      label,
      since: `${key}-01`,
      until: `${key}-31`,
    },
    rows: [],
    summary: {
      totalRevenue: 0,
      dailyAverage: 0,
      peakDay: { date: "", revenue: 0 },
      lowestDay: { date: "", revenue: 0 },
      daysCount: 0,
      pendingDaysCount: 0,
    },
  };
}

describe("home revenue model", () => {
  it("normalizes database day indexes and revenue values", () => {
    expect(dayOfWeekName(0)).toBe("Sunday");
    expect(dayOfWeekName(6)).toBe("Saturday");
    expect(dayOfWeekName(null)).toBe("Unknown");
    expect(dayOfWeekName(7)).toBe("Unknown");
    expect(
      toAmazonDailyRevenueRow({
        date: "2026-05-01",
        dayOfWeek: 5,
        totalAmazonRevenue: "123.45",
      }),
    ).toEqual({
      date: "2026-05-01",
      dayOfWeek: "Friday",
      totalRevenue: 123.45,
    });
  });

  it("summarizes totals, averages, extrema, and pending rows", () => {
    const summary = summarizeAmazonRevenueRows([
      revenueRow("2026-05-01", 100),
      revenueRow("2026-05-02", 50, true),
      revenueRow("2026-05-03", 150),
    ]);

    expect(summary).toEqual({
      totalRevenue: 300,
      dailyAverage: 100,
      peakDay: { date: "2026-05-03", revenue: 150 },
      lowestDay: { date: "2026-05-02", revenue: 50 },
      daysCount: 3,
      pendingDaysCount: 1,
    });
  });

  it("keeps empty summaries explicit", () => {
    expect(summarizeAmazonRevenueRows([])).toEqual({
      totalRevenue: 0,
      dailyAverage: 0,
      peakDay: { date: "", revenue: 0 },
      lowestDay: { date: "", revenue: 0 },
      daysCount: 0,
      pendingDaysCount: 0,
    });
  });

  it("builds month data from rows inside the configured date range", () => {
    const month = {
      key: "2026-05",
      label: "May",
      since: "2026-05-01",
      until: "2026-05-31",
    };
    const data = buildMonthData(month, [
      revenueRow("2026-04-30", 25),
      revenueRow("2026-05-01", 100),
      revenueRow("2026-05-31", 150),
      revenueRow("2026-06-01", 50),
    ]);

    expect(data.rows.map((row) => row.date)).toEqual([
      "2026-05-01",
      "2026-05-31",
    ]);
    expect(data.summary.totalRevenue).toBe(250);
  });

  it("groups ordered month data by year", () => {
    expect(
      groupMonthDataByYear([
        monthData("2026-05", "May"),
        monthData("2026-06", "June"),
        monthData("2027-01", "January"),
      ]),
    ).toEqual([
      {
        year: "2026",
        months: [monthData("2026-05", "May"), monthData("2026-06", "June")],
      },
      {
        year: "2027",
        months: [monthData("2027-01", "January")],
      },
    ]);
  });

  it("sorts revenue rows without mutating the original order", () => {
    const rows = [
      revenueRow("2026-05-01", 100),
      revenueRow("2026-05-02", 50),
      revenueRow("2026-05-03", 150),
    ];

    expect(sortAmazonRevenueRows(rows, "asc").map((row) => row.date)).toEqual([
      "2026-05-02",
      "2026-05-01",
      "2026-05-03",
    ]);
    expect(sortAmazonRevenueRows(rows, "desc").map((row) => row.date)).toEqual([
      "2026-05-03",
      "2026-05-01",
      "2026-05-02",
    ]);
    expect(sortAmazonRevenueRows(rows, "none")).toBe(rows);
    expect(rows.map((row) => row.date)).toEqual([
      "2026-05-01",
      "2026-05-02",
      "2026-05-03",
    ]);
  });
});
