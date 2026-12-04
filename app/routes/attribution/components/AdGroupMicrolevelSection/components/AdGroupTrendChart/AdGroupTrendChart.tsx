import { TimeSeriesChart } from "~/components/TimeSeriesChart/TimeSeriesChart";
import { ChartMetricToggle } from "~/components/ChartMetricToggle/ChartMetricToggle";
import type {
  TimeSeriesChartPoint,
  TimeSeriesChartSeries,
} from "~/components/TimeSeriesChart/TimeSeriesChart.types";
import clsx from "clsx";
import React from "react";
import { formatDateShort } from "~/lib/formatting/metrics";
import type { FunnelAdGroupRow } from "~/lib/attribution/attribution-funnel.types";
import {
  AD_GROUP_TREND_METRIC_GROUPS,
  AD_GROUP_TREND_METRICS,
} from "./AdGroupTrendChart.metrics";
import type {
  AdGroupTrendChartProps,
  AdGroupTrendMetric,
  AdGroupTrendMetricGroup,
  AdGroupTrendMetricId,
} from "./AdGroupTrendChart.types";

const DEFAULT_METRIC_IDS: ReadonlySet<AdGroupTrendMetricId> = new Set([
  "spend",
  "revenue",
  "roas",
]);

export function AdGroupTrendChart({
  rows,
  since,
  until,
}: AdGroupTrendChartProps) {
  const [selectedMetricIds, setSelectedMetricIds] =
    React.useState<ReadonlySet<AdGroupTrendMetricId>>(DEFAULT_METRIC_IDS);
  const availableMetrics: ReadonlyArray<AdGroupTrendMetric> = React.useMemo(
    () =>
      AD_GROUP_TREND_METRICS.filter((metric) =>
        rows.some((row) => metric.isAvailableForRow(row)),
      ),
    [rows],
  );
  const availableMetricIds: ReadonlySet<AdGroupTrendMetricId> = React.useMemo(
    () => new Set(availableMetrics.map((metric) => metric.id)),
    [availableMetrics],
  );
  const selectedAvailableMetricIds: ReadonlySet<AdGroupTrendMetricId> =
    React.useMemo(
      () =>
        new Set(
          [...selectedMetricIds].filter((metricId) =>
            availableMetricIds.has(metricId),
          ),
        ),
      [availableMetricIds, selectedMetricIds],
    );
  const points: ReadonlyArray<TimeSeriesChartPoint> = React.useMemo(
    () =>
      buildAdGroupTrendPoints({
        rows,
        since,
        until,
      }),
    [rows, since, until],
  );
  const selectedGroups: ReadonlyArray<AdGroupTrendMetricGroup> =
    AD_GROUP_TREND_METRIC_GROUPS.filter((group) =>
      group.metricIds.some((metricId) =>
        selectedAvailableMetricIds.has(metricId),
      ),
    );

  const handleToggleMetric = (metricId: string): void => {
    const metric: AdGroupTrendMetric | undefined = availableMetrics.find(
      (candidate) => candidate.id === metricId,
    );
    if (metric === undefined) return;

    setSelectedMetricIds((current) => {
      const next: Set<AdGroupTrendMetricId> = new Set(current);
      if (next.has(metric.id)) {
        next.delete(metric.id);
      } else {
        next.add(metric.id);
      }
      return next;
    });
  };

  return (
    <section aria-labelledby="daily-ad-group-performance-heading">
      <div className="flex flex-col gap-3">
        <div>
          <h3
            id="daily-ad-group-performance-heading"
            className="font-heading text-lg font-semibold tracking-tight"
          >
            Daily ad group performance
          </h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Toggle metrics to compare daily trends. Metrics with matching units
            share a chart; ROAS and EPV keep their own scale.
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
            <MetricTrendChart
              group={group}
              key={group.id}
              points={points}
              selectedMetricIds={selectedAvailableMetricIds}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function MetricTrendChart({
  group,
  points,
  selectedMetricIds,
}: {
  group: AdGroupTrendMetricGroup;
  points: ReadonlyArray<TimeSeriesChartPoint>;
  selectedMetricIds: ReadonlySet<AdGroupTrendMetricId>;
}) {
  const series: ReadonlyArray<TimeSeriesChartSeries> =
    AD_GROUP_TREND_METRICS.filter(
      (metric) =>
        group.metricIds.includes(metric.id) && selectedMetricIds.has(metric.id),
    ).map((metric: AdGroupTrendMetric): TimeSeriesChartSeries => ({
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

function buildAdGroupTrendPoints(input: {
  rows: ReadonlyArray<FunnelAdGroupRow>;
  since: string;
  until: string;
}): ReadonlyArray<TimeSeriesChartPoint> {
  const rowsByDate: ReadonlyMap<string, FunnelAdGroupRow> = new Map(
    input.rows.map((row) => [row.date, row]),
  );

  return datesInRange(input.since, input.until).map((date) => {
    const row: FunnelAdGroupRow | undefined = rowsByDate.get(date);
    const values: Record<string, number | null> = {};
    for (const metric of AD_GROUP_TREND_METRICS) {
      values[metric.id] = row === undefined ? null : metric.valueForRow(row);
    }

    return {
      label: formatDateShort(date),
      tooltipLabel: formatDateShort(date),
      values,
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
