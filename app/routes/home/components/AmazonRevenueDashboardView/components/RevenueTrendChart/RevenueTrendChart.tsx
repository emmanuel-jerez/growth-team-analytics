import { TimeSeriesChart } from "~/components/TimeSeriesChart/TimeSeriesChart";
import type {
  TimeSeriesChartPoint,
  TimeSeriesChartSeries,
} from "~/components/TimeSeriesChart/TimeSeriesChart.types";
import {
  formatCompactCurrency,
  formatDateShort,
} from "../../AmazonRevenueDashboardView.formatting";
import type { RevenueTrendChartProps } from "./RevenueTrendChart.types";

const REVENUE_SERIES: ReadonlyArray<TimeSeriesChartSeries> = [
  { id: "revenue", label: "Amazon revenue", color: "#0f766e" },
];

export function RevenueTrendChart({
  rows,
  since,
  until,
}: RevenueTrendChartProps) {
  const rowsByDate: ReadonlyMap<string, (typeof rows)[number]> = new Map(
    rows.map((row) => [row.date, row]),
  );
  const points: ReadonlyArray<TimeSeriesChartPoint> = datesInRange(
    since,
    until,
  ).map((date) => {
    const row: (typeof rows)[number] | undefined = rowsByDate.get(date);
    return {
      label: formatDateShort(date),
      tooltipLabel: `${formatDateShort(date)}${row?.isPending ? " (pending)" : ""}`,
      values: { revenue: row?.totalRevenue ?? null },
      isPending: row?.isPending ?? false,
    };
  });

  return (
    <TimeSeriesChart
      ariaLabel="Daily Amazon revenue trend"
      description="Ordered product sales by marketplace day. Amber-outlined points may still be restated by Amazon."
      formatValue={formatCompactCurrency}
      points={points}
      series={REVENUE_SERIES}
      title="Daily revenue trend"
    />
  );
}

function datesInRange(since: string, until: string): ReadonlyArray<string> {
  const current: Date = new Date(`${since}T00:00:00.000Z`);
  const end: Date = new Date(`${until}T00:00:00.000Z`);
  const dates: string[] = [];

  while (current <= end) {
    dates.push(current.toISOString().slice(0, 10));
    current.setUTCDate(current.getUTCDate() + 1);
  }

  return dates;
}
