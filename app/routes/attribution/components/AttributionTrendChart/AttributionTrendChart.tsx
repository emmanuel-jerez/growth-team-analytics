import { ChartMetricToggle } from "~/components/ChartMetricToggle/ChartMetricToggle";
import { TimeSeriesChart } from "~/components/TimeSeriesChart/TimeSeriesChart";
import type {
  TimeSeriesChartPoint,
  TimeSeriesChartSeries,
} from "~/components/TimeSeriesChart/TimeSeriesChart.types";
import clsx from "clsx";
import React from "react";
import { formatDateShort } from "~/lib/formatting/metrics";
import type { AttributionTrendPoint } from "../../../attribution.types";
import { META_USA_EFFICIENCY_LABEL } from "../../../attribution.metrics";
import {
  ATTRIBUTION_TREND_METRIC_GROUPS,
  ATTRIBUTION_TREND_METRICS,
  availableAttributionTrendMetrics,
} from "./AttributionTrendChart.metrics";
import type {
  AttributionTrendChartProps,
  AttributionTrendMetric,
  AttributionTrendMetricGroup,
  AttributionTrendMetricId,
} from "./AttributionTrendChart.types";

const DEFAULT_METRIC_IDS: ReadonlySet<AttributionTrendMetricId> = new Set([
  "amazonRevenue",
  "adSpend",
  "attributionRevenue",
  "metaAttributionRevenue",
  "mer",
  "attributionRoas",
]);

export function AttributionTrendChart({
  points,
  reportingWindow,
}: AttributionTrendChartProps) {
  const [selectedMetricIds, setSelectedMetricIds] =
    React.useState<ReadonlySet<AttributionTrendMetricId>>(DEFAULT_METRIC_IDS);
  const availableMetrics: ReadonlyArray<AttributionTrendMetric> = React.useMemo(
    () => availableAttributionTrendMetrics(points),
    [points],
  );
  const availableMetricIds: ReadonlySet<AttributionTrendMetricId> =
    React.useMemo(
      () => new Set(availableMetrics.map((metric) => metric.id)),
      [availableMetrics],
    );
  const selectedAvailableMetricIds: ReadonlySet<AttributionTrendMetricId> =
    React.useMemo(
      () =>
        new Set(
          [...selectedMetricIds].filter((metricId) =>
            availableMetricIds.has(metricId),
          ),
        ),
      [availableMetricIds, selectedMetricIds],
    );
  const chartPoints: ReadonlyArray<TimeSeriesChartPoint> = React.useMemo(
    () =>
      buildSummaryChartPoints({
        points,
        since: reportingWindow.since,
        until: reportingWindow.until,
      }),
    [points, reportingWindow.since, reportingWindow.until],
  );
  const selectedGroups: ReadonlyArray<AttributionTrendMetricGroup> =
    ATTRIBUTION_TREND_METRIC_GROUPS.filter((group) =>
      group.metricIds.some((metricId) =>
        selectedAvailableMetricIds.has(metricId),
      ),
    );

  const handleToggleMetric = (metricId: string): void => {
    const metric: AttributionTrendMetric | undefined = availableMetrics.find(
      (candidate) => candidate.id === metricId,
    );
    if (metric === undefined) return;

    setSelectedMetricIds((current) => {
      const next: Set<AttributionTrendMetricId> = new Set(current);
      if (next.has(metric.id)) {
        next.delete(metric.id);
      } else {
        next.add(metric.id);
      }
      return next;
    });
  };

  return (
    <section aria-labelledby="daily-summary-performance-heading">
      <div className="flex flex-col gap-3">
        <div>
          <h2
            id="daily-summary-performance-heading"
            className="font-heading text-lg font-semibold tracking-tight"
          >
            Daily revenue comparison
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Toggle summary dimensions to compare lines. Revenue and spend share
            a chart; {META_USA_EFFICIENCY_LABEL} and Attribution ROAS keep their
            own scale.
          </p>
        </div>
        <ChartMetricToggle
          isVisible={availableMetrics.length > 0}
          metrics={availableMetrics}
          selectedMetricIds={selectedAvailableMetricIds}
          onToggle={handleToggleMetric}
        />
      </div>
      {availableMetrics.length === 0 ? (
        <p className="mt-4 rounded-md border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
          No daily metrics are available for this reporting window.
        </p>
      ) : selectedGroups.length === 0 ? (
        <p className="mt-4 rounded-md border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
          Select at least one metric to draw a daily trend.
        </p>
      ) : (
        <div
          className={clsx("mt-4", {
            "grid gap-4 xl:grid-cols-2": selectedGroups.length > 1,
          })}
        >
          {selectedGroups.map((group) => (
            <SummaryMetricTrendChart
              group={group}
              key={group.id}
              points={chartPoints}
              availableMetricIds={availableMetricIds}
              selectedMetricIds={selectedAvailableMetricIds}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function buildSummaryChartPoints(input: {
  points: ReadonlyArray<AttributionTrendPoint>;
  since: string;
  until: string;
}): ReadonlyArray<TimeSeriesChartPoint> {
  const pointsByDate: ReadonlyMap<string, AttributionTrendPoint> = new Map(
    input.points.map((point) => [point.date, point]),
  );

  return datesInRange(input.since, input.until).map((date) => {
    const point: AttributionTrendPoint | undefined = pointsByDate.get(date);
    const values: Record<string, number | null> = {};
    for (const metric of ATTRIBUTION_TREND_METRICS) {
      values[metric.id] =
        point === undefined ? null : metric.valueForPoint(point);
    }

    return {
      label: formatDateShort(date),
      tooltipLabel: `${formatDateShort(date)}${point?.isPending ? " (pending)" : ""}`,
      values,
      isPending: point?.isPending ?? false,
    };
  });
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

function SummaryMetricTrendChart({
  group,
  points,
  availableMetricIds,
  selectedMetricIds,
}: {
  group: AttributionTrendMetricGroup;
  points: ReadonlyArray<TimeSeriesChartPoint>;
  availableMetricIds: ReadonlySet<AttributionTrendMetricId>;
  selectedMetricIds: ReadonlySet<AttributionTrendMetricId>;
}) {
  const series: ReadonlyArray<TimeSeriesChartSeries> =
    ATTRIBUTION_TREND_METRICS.filter(
      (metric) =>
        group.metricIds.includes(metric.id) &&
        availableMetricIds.has(metric.id) &&
        selectedMetricIds.has(metric.id),
    ).map((metric): TimeSeriesChartSeries => ({
      id: metric.id,
      label: metric.label,
      color: metric.color,
    }));

  return (
    <TimeSeriesChart
      ariaLabel={group.ariaLabel}
      description={group.description}
      formatValue={group.formatValue}
      points={points}
      series={series}
      title={group.title}
    />
  );
}
