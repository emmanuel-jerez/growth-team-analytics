import type { FunnelAdGroupRow } from "~/lib/attribution/attribution-funnel.types";

export type AdGroupTrendMetricId =
  | "spend"
  | "revenue"
  | "roas"
  | "epv"
  | "clickThroughs"
  | "detailPageViews"
  | "addToCarts"
  | "purchases"
  | "unitsSold"
  | "impressions"
  | "adClicks";

export interface AdGroupTrendMetric {
  id: AdGroupTrendMetricId;
  label: string;
  color: string;
  valueForRow: (row: FunnelAdGroupRow) => number | null;
  isAvailableForRow: (row: FunnelAdGroupRow) => boolean;
}

export interface AdGroupTrendMetricGroup {
  id: string;
  title: string;
  description: string;
  ariaLabel: string;
  metricIds: ReadonlyArray<AdGroupTrendMetricId>;
  formatValue: (value: number) => string;
}

export interface AdGroupTrendChartProps {
  rows: ReadonlyArray<FunnelAdGroupRow>;
  since: string;
  until: string;
}
