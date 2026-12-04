import type React from "react";

export type MetricSummaryGridCount = 5 | 6 | 9;

export interface MetricSummaryGridProps {
  as?: "div" | "dl";
  children: React.ReactNode;
  className?: string;
  metricCount: MetricSummaryGridCount;
}
