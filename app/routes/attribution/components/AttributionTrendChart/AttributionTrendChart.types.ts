import type {
  AttributionReportingWindowDisplay,
  AttributionTrendPoint,
} from "../../../attribution.types";

export type AttributionTrendMetricId =
  | "amazonRevenue"
  | "adSpend"
  | "attributionRevenue"
  | "metaAttributionRevenue"
  | "tiktokAttributionRevenue"
  | "mer"
  | "attributionRoas";

export interface AttributionTrendMetric {
  id: AttributionTrendMetricId;
  label: string;
  color: string;
  valueForPoint: (point: AttributionTrendPoint) => number | null;
}

export interface AttributionTrendMetricGroup {
  id: string;
  title: string;
  description: string;
  ariaLabel: string;
  metricIds: ReadonlyArray<AttributionTrendMetricId>;
  formatValue: (value: number) => string;
}

export interface AttributionTrendChartProps {
  points: ReadonlyArray<AttributionTrendPoint>;
  reportingWindow: AttributionReportingWindowDisplay;
}
