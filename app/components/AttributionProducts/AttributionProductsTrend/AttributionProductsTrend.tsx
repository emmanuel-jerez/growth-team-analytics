import React from "react";

import { ChartMetricToggle } from "~/components/ChartMetricToggle/ChartMetricToggle";
import { TimeSeriesChart } from "~/components/TimeSeriesChart/TimeSeriesChart";
import type {
  TimeSeriesChartPoint,
  TimeSeriesChartSeries,
} from "~/components/TimeSeriesChart/TimeSeriesChart.types";
import type {
  AttributionProductsDailyPoint,
  AttributionProductsMetricSet,
} from "~/lib/attribution-products/attribution-products.types";
import {
  formatAttributionProductsCurrency,
  formatAttributionProductsDate,
  formatAttributionProductsInteger,
} from "../AttributionProducts.formatting";
import type { AttributionProductsTrendProps } from "./AttributionProductsTrend.types";

type TrendMetricId = keyof AttributionProductsMetricSet;

interface TrendMetric {
  id: TrendMetricId;
  label: string;
  color: string;
  group: "count" | "sales";
}

const TREND_METRICS: ReadonlyArray<TrendMetric> = [
  {
    id: "detailPageViews",
    label: "Detail-page views",
    color: "#2563eb",
    group: "count",
  },
  {
    id: "addToCarts",
    label: "Add-to-carts",
    color: "#7c3aed",
    group: "count",
  },
  {
    id: "purchases",
    label: "Purchases",
    color: "#db2777",
    group: "count",
  },
  {
    id: "unitsSold",
    label: "Units sold",
    color: "#0891b2",
    group: "count",
  },
  {
    id: "totalProductSales",
    label: "Total product sales",
    color: "#16a34a",
    group: "sales",
  },
];

const DEFAULT_METRIC_IDS: ReadonlySet<TrendMetricId> = new Set(
  TREND_METRICS.map((metric) => metric.id),
);

export function AttributionProductsTrend({
  report,
}: AttributionProductsTrendProps) {
  const [selectedMetricIds, setSelectedMetricIds] =
    React.useState<ReadonlySet<TrendMetricId>>(DEFAULT_METRIC_IDS);
  const points: ReadonlyArray<TimeSeriesChartPoint> = React.useMemo(
    () => buildTrendPoints(report),
    [report],
  );
  const availableMetrics: ReadonlyArray<TrendMetric> = TREND_METRICS.filter(
    (metric) => metric.id !== "unitsSold" || report.totals.unitsSold !== null,
  );
  const selectedMetrics: ReadonlyArray<TrendMetric> = availableMetrics.filter(
    (metric) => selectedMetricIds.has(metric.id),
  );
  const countSeries: ReadonlyArray<TimeSeriesChartSeries> = buildSeries(
    selectedMetrics,
    "count",
  );
  const salesSeries: ReadonlyArray<TimeSeriesChartSeries> = buildSeries(
    selectedMetrics,
    "sales",
  );

  const handleToggle = (metricId: string): void => {
    const metric: TrendMetric | undefined = TREND_METRICS.find(
      (candidate) => candidate.id === metricId,
    );
    if (metric === undefined) return;
    setSelectedMetricIds((current) => {
      const next: Set<TrendMetricId> = new Set(current);
      if (next.has(metric.id)) {
        next.delete(metric.id);
      } else {
        next.add(metric.id);
      }
      return next;
    });
  };

  return (
    <section
      aria-labelledby="attribution-products-trend-heading"
      className="mt-8"
    >
      <div className="flex flex-col gap-3">
        <div>
          <h2
            id="attribution-products-trend-heading"
            className="font-heading text-lg font-semibold tracking-tight"
          >
            Daily product trend
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Toggle the source measures to compare daily movement. Missing report
            days remain gaps rather than synthesized zeroes.
          </p>
        </div>
        <ChartMetricToggle
          isVisible
          metrics={availableMetrics}
          selectedMetricIds={selectedMetricIds}
          onToggle={handleToggle}
        />
      </div>
      {selectedMetrics.length === 0 ? (
        <p className="mt-4 rounded-md border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
          Select at least one metric to draw a daily trend.
        </p>
      ) : (
        <div className="mt-4 grid gap-4 xl:grid-cols-2">
          {countSeries.length > 0 ? (
            <TimeSeriesChart
              ariaLabel="Daily Attribution Products count metrics"
              description={
                report.totals.unitsSold === null
                  ? "Daily detail-page views, add-to-carts, and purchases. Units sold was not reported by this source."
                  : "Daily detail-page views, add-to-carts, purchases, and units sold."
              }
              formatValue={formatAttributionProductsInteger}
              points={points}
              series={countSeries}
              title="Daily actions"
              valueKind="count"
            />
          ) : null}
          {salesSeries.length > 0 ? (
            <TimeSeriesChart
              ariaLabel="Daily Attribution Products sales"
              description="Daily total product sales in USD."
              formatValue={formatAttributionProductsCurrency}
              points={points}
              series={salesSeries}
              title="Daily sales"
            />
          ) : null}
        </div>
      )}
    </section>
  );
}

function buildTrendPoints(
  report: AttributionProductsTrendProps["report"],
): ReadonlyArray<TimeSeriesChartPoint> {
  const dailyByDate: ReadonlyMap<string, AttributionProductsDailyPoint> =
    new Map(report.daily.map((point) => [point.date, point]));
  const result: TimeSeriesChartPoint[] = [];
  let current: string = report.query.since;

  while (current <= report.query.until) {
    const point: AttributionProductsDailyPoint | undefined =
      dailyByDate.get(current);
    result.push({
      label: formatAttributionProductsDate(current),
      tooltipLabel: formatAttributionProductsDate(current),
      values: {
        detailPageViews: point?.detailPageViews ?? null,
        addToCarts: point?.addToCarts ?? null,
        purchases: point?.purchases ?? null,
        totalProductSales: point?.totalProductSales ?? null,
        unitsSold: point?.unitsSold ?? null,
      },
    });
    current = addUtcDay(current);
  }
  return result;
}

function buildSeries(
  metrics: ReadonlyArray<TrendMetric>,
  group: TrendMetric["group"],
): ReadonlyArray<TimeSeriesChartSeries> {
  return metrics
    .filter((metric) => metric.group === group)
    .map((metric) => ({
      id: metric.id,
      label: metric.label,
      color: metric.color,
    }));
}

function addUtcDay(value: string): string {
  const date: Date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}
