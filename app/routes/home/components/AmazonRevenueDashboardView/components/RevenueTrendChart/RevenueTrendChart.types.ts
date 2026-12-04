import type { AmazonDailyRevenueRow } from "../../../../../home.types";

export interface RevenueTrendChartProps {
  rows: ReadonlyArray<AmazonDailyRevenueRow>;
  since: string;
  until: string;
}
