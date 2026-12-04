export interface TimeSeriesChartPoint {
  label: string;
  tooltipLabel: string;
  values: Readonly<Record<string, number | null>>;
  isPending?: boolean;
}

export interface TimeSeriesChartSeries {
  id: string;
  label: string;
  color: string;
}

export type TimeSeriesChartValueKind = "continuous" | "count";

export interface TimeSeriesChartProps {
  title: string;
  description: string;
  ariaLabel: string;
  points: ReadonlyArray<TimeSeriesChartPoint>;
  series: ReadonlyArray<TimeSeriesChartSeries>;
  valueKind?: TimeSeriesChartValueKind;
  formatValue(value: number): string;
}
