import type { MonthDescriptor } from "~/lib/months/months.types";

export type { MonthDescriptor };

export interface AmazonDailyRevenueRow {
  date: string;
  dayOfWeek: string;
  totalRevenue: number;
  /**
   * True for rows inside Amazon's ~72h Sales & Traffic restatement
   * window — i.e. today / yesterday / day-before-yesterday in
   * marketplace-local time. See `AMAZON_RESTATEMENT_WINDOW_DAYS` in
   * [`app/lib/time/marketplace-date.server.ts`](../lib/time/marketplace-date.server.ts)
   * and the Sales & Traffic note in
   * [`app/lib/ingest/amazon-ingest.server.ts`](../lib/ingest/amazon-ingest.server.ts).
   */
  isPending: boolean;
}

export interface AmazonRevenueSummary {
  totalRevenue: number;
  dailyAverage: number;
  peakDay: { date: string; revenue: number };
  lowestDay: { date: string; revenue: number };
  daysCount: number;
  pendingDaysCount: number;
}

export interface MonthData {
  month: MonthDescriptor;
  rows: ReadonlyArray<AmazonDailyRevenueRow>;
  summary: AmazonRevenueSummary;
}

export type RevenueSortDirection = "none" | "asc" | "desc";

export interface AmazonRevenueLoaderData {
  months: ReadonlyArray<MonthData>;
  activeMonthKey: string;
  lastUpdatedLabel: string | null;
}
