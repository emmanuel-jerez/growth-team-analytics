import clsx from "clsx";
import React from "react";

import type {
  TimeSeriesChartPoint,
  TimeSeriesChartProps,
  TimeSeriesChartSeries,
} from "./TimeSeriesChart.types";
import { buildTimeSeriesChartYAxis } from "./TimeSeriesChart.ticks";

const CHART_WIDTH = 760;
const CHART_HEIGHT = 276;
const CHART_PADDING = {
  top: 20,
  right: 20,
  bottom: 40,
  left: 58,
};
const MAX_X_AXIS_LABELS = 5;

interface ChartGeometry {
  maxValue: number;
  ticks: ReadonlyArray<number>;
  xForIndex(index: number): number;
  yForValue(value: number): number;
}

interface ChartTooltipState {
  label: string;
  seriesLabel: string;
  value: string;
  color: string;
  left: number;
  top: number;
  horizontalPosition: "start" | "middle" | "end";
  verticalPosition: "above" | "below";
}

function ChartHeader({
  title,
  description,
}: Pick<TimeSeriesChartProps, "title" | "description">) {
  return (
    <div>
      <h2 className="font-heading text-lg font-semibold tracking-tight">
        {title}
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">{description}</p>
    </div>
  );
}

function EmptyChart({
  title,
  description,
}: Pick<TimeSeriesChartProps, "title" | "description">) {
  return (
    <section className="rounded-lg border border-border bg-card px-4 py-4">
      <ChartHeader title={title} description={description} />
      <div className="mt-4 flex min-h-44 items-center justify-center rounded-md border border-dashed border-border bg-background text-sm text-muted-foreground">
        No daily data is available for this reporting window.
      </div>
    </section>
  );
}

function ChartLegend({
  series,
}: {
  series: ReadonlyArray<TimeSeriesChartSeries>;
}) {
  return (
    <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted-foreground">
      {series.map((item) => (
        <span className="inline-flex items-center gap-2" key={item.id}>
          <span
            aria-hidden="true"
            className="h-2.5 w-2.5 rounded-full"
            style={{ backgroundColor: item.color }}
          />
          {item.label}
        </span>
      ))}
    </div>
  );
}

function ActiveChartTooltip({
  tooltip,
}: {
  tooltip: ChartTooltipState | null;
}) {
  if (tooltip === null) return null;

  const horizontalClassName: string =
    tooltip.horizontalPosition === "start"
      ? "translate-x-0"
      : tooltip.horizontalPosition === "end"
        ? "-translate-x-full"
        : "-translate-x-1/2";
  const verticalClassName: string =
    tooltip.verticalPosition === "above"
      ? "-translate-y-[calc(100%+0.5rem)]"
      : "translate-y-2";

  return (
    <div
      className={clsx(
        "pointer-events-none absolute z-10 min-w-36 rounded-md border border-border bg-card px-3 py-2 text-xs shadow-md",
        horizontalClassName,
        verticalClassName,
      )}
      role="tooltip"
      style={{ left: `${tooltip.left}%`, top: `${tooltip.top}%` }}
    >
      <p className="text-muted-foreground">{tooltip.label}</p>
      <p className="mt-1 flex items-center gap-1.5 font-medium text-foreground">
        <span
          aria-hidden="true"
          className="h-2 w-2 rounded-full"
          style={{ backgroundColor: tooltip.color }}
        />
        {tooltip.seriesLabel}: {tooltip.value}
      </p>
    </div>
  );
}

function GridLines({ geometry }: { geometry: ChartGeometry }) {
  return (
    <g className="pointer-events-none">
      {geometry.ticks.map((tick) => (
        <line
          className="text-border"
          key={tick}
          stroke="currentColor"
          strokeWidth="1"
          x1={CHART_PADDING.left}
          x2={CHART_WIDTH - CHART_PADDING.right}
          y1={geometry.yForValue(tick)}
          y2={geometry.yForValue(tick)}
        />
      ))}
    </g>
  );
}

function AxisLabels({
  geometry,
  points,
  formatValue,
}: Pick<TimeSeriesChartProps, "points" | "formatValue"> & {
  geometry: ChartGeometry;
}) {
  const labelIndices: ReadonlyArray<number> = buildLabelIndices(points.length);
  return (
    <g
      aria-hidden="true"
      className="pointer-events-none fill-muted-foreground text-[11px]"
    >
      {geometry.ticks.map((tick) => (
        <text
          alignmentBaseline="middle"
          key={tick}
          textAnchor="end"
          x={CHART_PADDING.left - 10}
          y={geometry.yForValue(tick)}
        >
          {formatValue(tick)}
        </text>
      ))}
      {labelIndices.map((index) => {
        const point: TimeSeriesChartPoint | undefined = points[index];
        if (point === undefined) return null;
        return (
          <text
            key={point.tooltipLabel}
            textAnchor="middle"
            x={geometry.xForIndex(index)}
            y={CHART_HEIGHT - 14}
          >
            {point.label}
          </text>
        );
      })}
    </g>
  );
}

function SeriesLines({
  geometry,
  points,
  series,
  formatValue,
  onPointEnter,
  onPointLeave,
}: TimeSeriesChartProps & {
  geometry: ChartGeometry;
  onPointEnter: (tooltip: ChartTooltipState) => void;
  onPointLeave: () => void;
}) {
  return (
    <>
      {series.map((item) => {
        const path: string = buildPath(points, item.id, geometry);
        if (path === "") return null;
        return (
          <g key={item.id}>
            <path
              d={path}
              fill="none"
              stroke={item.color}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="3"
            />
            {points.map((point, index) => {
              const value: number | null = point.values[item.id] ?? null;
              if (value === null) return null;
              return (
                <circle
                  aria-label={`${point.tooltipLabel}, ${item.label}, ${formatValue(value)}`}
                  cx={geometry.xForIndex(index)}
                  cy={geometry.yForValue(value)}
                  fill="var(--card)"
                  key={`${item.id}-${point.tooltipLabel}`}
                  onBlur={onPointLeave}
                  onFocus={() => {
                    onPointEnter(
                      tooltipStateForPoint({
                        geometry,
                        index,
                        item,
                        point,
                        value,
                        formatValue,
                      }),
                    );
                  }}
                  onPointerEnter={() => {
                    onPointEnter(
                      tooltipStateForPoint({
                        geometry,
                        index,
                        item,
                        point,
                        value,
                        formatValue,
                      }),
                    );
                  }}
                  onPointerLeave={onPointLeave}
                  r="3.5"
                  stroke={point.isPending ? "#f59e0b" : item.color}
                  strokeWidth="2"
                  tabIndex={0}
                />
              );
            })}
          </g>
        );
      })}
    </>
  );
}

export function TimeSeriesChart({
  title,
  description,
  ariaLabel,
  points,
  series,
  formatValue,
  valueKind = "continuous",
}: TimeSeriesChartProps) {
  const [tooltip, setTooltip] = React.useState<ChartTooltipState | null>(null);
  const geometry: ChartGeometry = React.useMemo(
    () => buildChartGeometry(points, series, valueKind),
    [points, series, valueKind],
  );
  const hasPlottedValues: boolean = points.some((point) =>
    series.some((item) => point.values[item.id] !== null),
  );

  if (points.length === 0 || series.length === 0 || !hasPlottedValues) {
    return <EmptyChart description={description} title={title} />;
  }

  return (
    <section className="rounded-lg border border-border bg-card px-4 py-4">
      <ChartHeader description={description} title={title} />
      <div className="relative mt-4 overflow-hidden rounded-md border border-border bg-background">
        <svg
          aria-label={ariaLabel}
          className="block h-auto w-full"
          role="img"
          viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
        >
          <GridLines geometry={geometry} />
          <AxisLabels
            formatValue={formatValue}
            geometry={geometry}
            points={points}
          />
          <SeriesLines
            ariaLabel={ariaLabel}
            description={description}
            formatValue={formatValue}
            geometry={geometry}
            onPointEnter={setTooltip}
            onPointLeave={() => setTooltip(null)}
            points={points}
            series={series}
            title={title}
          />
        </svg>
        <ActiveChartTooltip tooltip={tooltip} />
      </div>
      <ChartLegend series={series} />
    </section>
  );
}

function tooltipStateForPoint(input: {
  geometry: ChartGeometry;
  index: number;
  item: TimeSeriesChartSeries;
  point: TimeSeriesChartPoint;
  value: number;
  formatValue: (value: number) => string;
}): ChartTooltipState {
  const x: number = input.geometry.xForIndex(input.index);
  const y: number = input.geometry.yForValue(input.value);
  return {
    label: input.point.tooltipLabel,
    seriesLabel: input.item.label,
    value: input.formatValue(input.value),
    color: input.item.color,
    left: (x / CHART_WIDTH) * 100,
    top: (y / CHART_HEIGHT) * 100,
    horizontalPosition:
      x < CHART_WIDTH * 0.2
        ? "start"
        : x > CHART_WIDTH * 0.8
          ? "end"
          : "middle",
    verticalPosition: y < CHART_PADDING.top + 48 ? "below" : "above",
  };
}

function buildChartGeometry(
  points: ReadonlyArray<TimeSeriesChartPoint>,
  series: ReadonlyArray<TimeSeriesChartSeries>,
  valueKind: NonNullable<TimeSeriesChartProps["valueKind"]>,
): ChartGeometry {
  const values: number[] = [];
  for (const point of points) {
    for (const item of series) {
      const value: number | null = point.values[item.id] ?? null;
      if (value !== null) values.push(value);
    }
  }
  const yAxis = buildTimeSeriesChartYAxis(Math.max(...values, 0), valueKind);
  const plotWidth = CHART_WIDTH - CHART_PADDING.left - CHART_PADDING.right;
  const plotHeight = CHART_HEIGHT - CHART_PADDING.top - CHART_PADDING.bottom;

  return {
    maxValue: yAxis.maxValue,
    ticks: yAxis.ticks,
    xForIndex: (index: number): number =>
      points.length === 1
        ? CHART_PADDING.left + plotWidth / 2
        : CHART_PADDING.left + (plotWidth * index) / (points.length - 1),
    yForValue: (value: number): number =>
      CHART_PADDING.top + plotHeight - (plotHeight * value) / yAxis.maxValue,
  };
}

function buildPath(
  points: ReadonlyArray<TimeSeriesChartPoint>,
  seriesId: string,
  geometry: ChartGeometry,
): string {
  let path = "";
  let isPreviousValueMissing = true;
  for (const [index, point] of points.entries()) {
    const value: number | null = point.values[seriesId] ?? null;
    if (value === null) {
      isPreviousValueMissing = true;
      continue;
    }
    const command: string = isPreviousValueMissing ? "M" : "L";
    path += `${command}${geometry.xForIndex(index)} ${geometry.yForValue(value)} `;
    isPreviousValueMissing = false;
  }
  return path.trim();
}

function buildLabelIndices(pointCount: number): ReadonlyArray<number> {
  if (pointCount === 0) return [];
  if (pointCount <= MAX_X_AXIS_LABELS) {
    return Array.from({ length: pointCount }, (_, index) => index);
  }
  return Array.from({ length: MAX_X_AXIS_LABELS }, (_, index) =>
    Math.round((index * (pointCount - 1)) / (MAX_X_AXIS_LABELS - 1)),
  );
}
