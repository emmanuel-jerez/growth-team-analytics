import clsx from "clsx";
import React from "react";

import type {
  MetricSummaryGridCount,
  MetricSummaryGridProps,
} from "./MetricSummaryGrid.types";

const metricCountClass: Record<MetricSummaryGridCount, string> = {
  5: "grid-cols-2 [&>*:last-child]:col-span-2 sm:grid-cols-5 sm:[&>*:last-child]:col-span-1",
  6: "grid-cols-2 sm:grid-cols-3 lg:grid-cols-6",
  9: "grid-cols-2 [&>*:last-child]:col-span-2 sm:grid-cols-3 sm:[&>*:last-child]:col-span-1 xl:grid-cols-9",
};

export function MetricSummaryGrid({
  as: Element = "div",
  children,
  className,
  metricCount,
}: MetricSummaryGridProps): React.ReactElement {
  return (
    <Element
      data-metric-summary-count={metricCount}
      className={clsx("grid gap-3", metricCountClass[metricCount], className)}
    >
      {children}
    </Element>
  );
}
