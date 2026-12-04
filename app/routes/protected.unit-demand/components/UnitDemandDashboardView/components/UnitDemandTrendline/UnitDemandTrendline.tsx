import clsx from "clsx";
import React from "react";

import type {
  UnitDemandTrendlinePoint,
  UnitDemandTrendlineProps,
} from "./UnitDemandTrendline.types";

const CHART_WIDTH = 760;
const CHART_HEIGHT = 260;
const CHART_PADDING = {
  top: 28,
  right: 20,
  bottom: 44,
  left: 54,
};
const TOOLTIP_WIDTH = 156;
const TOOLTIP_HEIGHT = 78;
const UNIT_FORMATTER: Intl.NumberFormat = new Intl.NumberFormat("en-US");

interface DailyAccumulator {
  date: string;
  dateLabel: string;
  actualUnitsSold: number;
  forecastedUnits: number;
  actualRowCount: number;
  missingActualCount: number;
  missingForecastCount: number;
}

interface Coordinates {
  x: number;
  y: number;
}

interface HitBand {
  x: number;
  width: number;
}

export function UnitDemandTrendline({ rows }: UnitDemandTrendlineProps) {
  const points = React.useMemo(
    () => buildUnitDemandTrendlinePoints(rows),
    [rows],
  );
  const coverageNotice = React.useMemo(
    () => actualCoverageNotice(rows),
    [rows],
  );

  if (points.length === 0) {
    return (
      <section className="mb-6 rounded-md border border-border bg-card px-4 py-4">
        <TrendlineHeader />
        <div className="flex min-h-44 items-center justify-center rounded-md border border-dashed border-border bg-background text-sm text-muted-foreground">
          No unit demand rows match the selected filters.
        </div>
      </section>
    );
  }

  const chart = buildChartGeometry(points);

  return (
    <section className="mb-6 rounded-md border border-border bg-card px-4 py-4">
      <TrendlineHeader />
      <div className="mt-4 overflow-hidden rounded-md border border-border bg-background">
        <svg
          aria-label="Daily actual units versus forecasted units trendline"
          className="block h-auto w-full"
          role="img"
          viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
        >
          <GridLines ticks={chart.ticks} yForValue={chart.yForValue} />
          <AxisLabels
            labelPoints={chart.labelPoints}
            ticks={chart.ticks}
            xForIndex={chart.xForIndex}
            yForValue={chart.yForValue}
          />
          {chart.actualPaths.map((path) => (
            <path
              d={path}
              fill="none"
              key={path}
              stroke="#0f766e"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="3"
            />
          ))}
          {chart.forecastPaths.map((path) => (
            <path
              d={path}
              fill="none"
              key={path}
              stroke="#4f46e5"
              strokeDasharray="6 5"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="3"
            />
          ))}
          <ValueDots
            points={points}
            xForIndex={chart.xForIndex}
            yForValue={chart.yForValue}
          />
        </svg>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted-foreground">
        <LegendItem colorClassName="bg-teal-700" label="Actual units" />
        <LegendItem colorClassName="bg-indigo-600" label="Forecasted units" />
        <span className="tabular-nums">
          Peak actual {formatNullableUnits(chart.peakActual)}
        </span>
        <span className="tabular-nums">
          Peak forecast {formatNullableUnits(chart.peakForecast)}
        </span>
      </div>
      <CoverageNotice notice={coverageNotice} />
    </section>
  );
}

export function buildUnitDemandTrendlinePoints(
  rows: UnitDemandTrendlineProps["rows"],
): UnitDemandTrendlinePoint[] {
  // A day's actual total is suppressed when a product that normally reports
  // actuals has not reported yet, so a partially ingested day never renders as
  // a dip. Products with no sourced actuals anywhere in the range are outside
  // that rule: they are unmapped rather than pending, and counting them would
  // suppress every day in the range instead of the incomplete ones.
  const sourcedProductSlugs = sourcedActualProductSlugs(rows);
  const accumulatorsByDate = new Map<string, DailyAccumulator>();

  for (const row of rows) {
    const existing = accumulatorsByDate.get(row.date);
    const accumulator =
      existing ??
      ({
        date: row.date,
        dateLabel: row.dateLabel,
        actualUnitsSold: 0,
        forecastedUnits: 0,
        actualRowCount: 0,
        missingActualCount: 0,
        missingForecastCount: 0,
      } satisfies DailyAccumulator);

    if (row.hasActualUnitsSold) {
      accumulator.actualUnitsSold += row.actualUnitsSold;
      accumulator.actualRowCount += 1;
    } else if (sourcedProductSlugs.has(row.productSlug)) {
      accumulator.missingActualCount += 1;
    }
    if (row.forecastedUnits === null) {
      accumulator.missingForecastCount += 1;
    } else {
      accumulator.forecastedUnits += row.forecastedUnits;
    }
    accumulatorsByDate.set(row.date, accumulator);
  }

  return [...accumulatorsByDate.values()]
    .sort((left, right) => left.date.localeCompare(right.date))
    .map((day) => ({
      date: day.date,
      dateLabel: day.dateLabel,
      actualUnitsSold: dailyActualUnitsSold(day),
      forecastedUnits:
        day.missingForecastCount === 0 ? day.forecastedUnits : null,
      actualRowCount: day.actualRowCount,
      missingActualCount: day.missingActualCount,
      missingForecastCount: day.missingForecastCount,
    }));
}

// The actual series silently drops products that never report, so the chart has
// to say so. Otherwise an unmapped product reads as a real zero, or — when it is
// the only product in scope — as an unexplained empty chart.
export function actualCoverageNotice(
  rows: UnitDemandTrendlineProps["rows"],
): string | null {
  if (rows.length === 0) return null;

  const sourcedProductSlugs = sourcedActualProductSlugs(rows);
  if (sourcedProductSlugs.size === 0) {
    return "No actual units are sourced for this product and range yet.";
  }

  const excludedLabels = excludedActualProductLabels(rows, sourcedProductSlugs);
  if (excludedLabels.length === 0) return null;

  return `Actual units exclude ${excludedLabels.join(", ")}: no sourced units in this range.`;
}

function excludedActualProductLabels(
  rows: UnitDemandTrendlineProps["rows"],
  sourcedProductSlugs: ReadonlySet<string>,
): string[] {
  const labelsBySlug = new Map<string, string>();

  for (const row of rows) {
    if (sourcedProductSlugs.has(row.productSlug)) continue;
    labelsBySlug.set(row.productSlug, row.productLabel);
  }

  return [...labelsBySlug.values()].sort((left, right) =>
    left.localeCompare(right),
  );
}

function sourcedActualProductSlugs(
  rows: UnitDemandTrendlineProps["rows"],
): ReadonlySet<string> {
  const slugs = new Set<string>();

  for (const row of rows) {
    if (row.hasActualUnitsSold) slugs.add(row.productSlug);
  }

  return slugs;
}

function dailyActualUnitsSold(day: DailyAccumulator): number | null {
  if (day.actualRowCount === 0) return null;
  if (day.missingActualCount > 0) return null;
  return day.actualUnitsSold;
}

function TrendlineHeader() {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="font-heading text-lg font-semibold">
          Daily unit trendline
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Actual ordered units compared with complete daily forecasts.
        </p>
      </div>
    </div>
  );
}

function GridLines({
  ticks,
  yForValue,
}: {
  ticks: ReadonlyArray<number>;
  yForValue(value: number): number;
}) {
  return (
    <g className="pointer-events-none">
      {ticks.map((tick) => (
        <line
          key={tick}
          x1={CHART_PADDING.left}
          x2={CHART_WIDTH - CHART_PADDING.right}
          y1={yForValue(tick)}
          y2={yForValue(tick)}
          stroke="currentColor"
          className="text-border"
          strokeWidth="1"
        />
      ))}
    </g>
  );
}

function AxisLabels({
  labelPoints,
  ticks,
  xForIndex,
  yForValue,
}: {
  labelPoints: ReadonlyArray<{
    index: number;
    point: UnitDemandTrendlinePoint;
  }>;
  ticks: ReadonlyArray<number>;
  xForIndex(index: number): number;
  yForValue(value: number): number;
}) {
  return (
    <g className="fill-muted-foreground text-[11px] tabular-nums">
      {ticks.map((tick) => (
        <text
          dominantBaseline="middle"
          key={tick}
          textAnchor="end"
          x={CHART_PADDING.left - 10}
          y={yForValue(tick)}
        >
          {formatUnits(tick)}
        </text>
      ))}
      {labelPoints.map(({ index, point }) => (
        <text
          key={`${point.date}-${index}`}
          textAnchor="middle"
          x={xForIndex(index)}
          y={CHART_HEIGHT - 16}
        >
          {point.dateLabel}
        </text>
      ))}
    </g>
  );
}

function ValueDots({
  points,
  xForIndex,
  yForValue,
}: {
  points: ReadonlyArray<UnitDemandTrendlinePoint>;
  xForIndex(index: number): number;
  yForValue(value: number): number;
}) {
  const activeIndexes = activePointIndexes(points);
  const [activeDate, setActiveDate] = React.useState<string | null>(null);
  const hideTooltip = React.useCallback(() => {
    setActiveDate(null);
  }, []);
  const activePointIndex = activeIndexes.find((pointIndex) => {
    const point = points[pointIndex];
    return point?.date === activeDate;
  });
  const activePoint =
    activePointIndex === undefined ? undefined : points[activePointIndex];

  return (
    <g>
      {activeIndexes.map((pointIndex, activePosition) => {
        const point = points[pointIndex];
        if (point === undefined) return null;

        return (
          <TrendlinePoint
            hitBand={hitBandForActiveIndex({
              activeIndexes,
              activePosition,
              xForIndex,
            })}
            index={pointIndex}
            key={point.date}
            onActivate={() => {
              setActiveDate(point.date);
            }}
            onDeactivate={hideTooltip}
            point={point}
            xForIndex={xForIndex}
            yForValue={yForValue}
          />
        );
      })}
      {activePointIndex === undefined || activePoint === undefined ? null : (
        <TrendlineTooltip
          index={activePointIndex}
          point={activePoint}
          xForIndex={xForIndex}
          yForValue={yForValue}
        />
      )}
    </g>
  );
}

function TrendlinePoint({
  hitBand,
  index,
  onActivate,
  onDeactivate,
  point,
  xForIndex,
  yForValue,
}: {
  hitBand: HitBand;
  index: number;
  onActivate(): void;
  onDeactivate(): void;
  point: UnitDemandTrendlinePoint;
  xForIndex(index: number): number;
  yForValue(value: number): number;
}) {
  const x = xForIndex(index);
  const actualY =
    point.actualUnitsSold === null ? null : yForValue(point.actualUnitsSold);
  const forecastY =
    point.forecastedUnits === null ? null : yForValue(point.forecastedUnits);

  if (actualY === null && forecastY === null) return null;

  return (
    <g
      aria-label={tooltipLabel(point)}
      className="outline-none"
      onBlur={onDeactivate}
      onFocus={onActivate}
      onPointerEnter={onActivate}
      onPointerLeave={onDeactivate}
      role="listitem"
      tabIndex={0}
    >
      <rect
        aria-hidden="true"
        className="cursor-pointer"
        fill="transparent"
        height={CHART_HEIGHT - CHART_PADDING.top - CHART_PADDING.bottom}
        pointerEvents="all"
        width={hitBand.width}
        x={hitBand.x}
        y={CHART_PADDING.top}
      />
      {actualY === null ? null : (
        <circle
          className="pointer-events-none"
          cx={x}
          cy={actualY}
          fill="#0f766e"
          r="3"
        />
      )}
      {forecastY === null ? null : (
        <circle
          className="pointer-events-none"
          cx={x}
          cy={forecastY}
          fill="#4f46e5"
          r="3"
        />
      )}
    </g>
  );
}

function TrendlineTooltip({
  index,
  point,
  xForIndex,
  yForValue,
}: {
  index: number;
  point: UnitDemandTrendlinePoint;
  xForIndex(index: number): number;
  yForValue(value: number): number;
}) {
  const x = xForIndex(index);
  const actualY =
    point.actualUnitsSold === null ? null : yForValue(point.actualUnitsSold);
  const forecastY =
    point.forecastedUnits === null ? null : yForValue(point.forecastedUnits);
  const activeY = activePointY(actualY, forecastY);

  if (activeY === null) return null;

  const tooltip = tooltipPosition({ x, y: activeY });

  return (
    <g aria-hidden="true" className="pointer-events-none">
      <rect
        fill="#ffffff"
        height={TOOLTIP_HEIGHT}
        rx="6"
        stroke="#d4d4d8"
        width={TOOLTIP_WIDTH}
        x={tooltip.x}
        y={tooltip.y}
      />
      <text
        className="text-[11px] font-semibold"
        fill="#111827"
        x={tooltip.x + 10}
        y={tooltip.y + 18}
      >
        {point.dateLabel}
      </text>
      <TooltipMetric
        label="Forecast"
        value={formatNullableUnits(point.forecastedUnits)}
        x={tooltip.x + 10}
        y={tooltip.y + 36}
      />
      <TooltipMetric
        label="Actual"
        value={formatNullableUnits(point.actualUnitsSold)}
        x={tooltip.x + 10}
        y={tooltip.y + 52}
      />
      <TooltipMetric
        label="Variance"
        value={formatVariance(point)}
        x={tooltip.x + 10}
        y={tooltip.y + 68}
      />
    </g>
  );
}

function TooltipMetric({
  label,
  value,
  x,
  y,
}: {
  label: string;
  value: string;
  x: number;
  y: number;
}) {
  return (
    <text className="text-[11px]" fill="#6b7280" x={x} y={y}>
      <tspan>{label}</tspan>
      <tspan className="tabular-nums" dx="10" fill="#111827">
        {value}
      </tspan>
    </text>
  );
}

function CoverageNotice({ notice }: { notice: string | null }) {
  if (notice === null) return null;

  return <p className="mt-2 text-xs text-muted-foreground">{notice}</p>;
}

function LegendItem({
  colorClassName,
  label,
}: {
  colorClassName: string;
  label: string;
}) {
  return (
    <span className="inline-flex items-center gap-2">
      <span
        className={clsx("h-0.5 w-6 rounded-full", colorClassName)}
        aria-hidden="true"
      />
      <span>{label}</span>
    </span>
  );
}

function buildChartGeometry(points: ReadonlyArray<UnitDemandTrendlinePoint>): {
  actualPaths: ReadonlyArray<string>;
  forecastPaths: ReadonlyArray<string>;
  labelPoints: ReadonlyArray<{
    index: number;
    point: UnitDemandTrendlinePoint;
  }>;
  peakActual: number | null;
  peakForecast: number | null;
  ticks: ReadonlyArray<number>;
  xForIndex(index: number): number;
  yForValue(value: number): number;
} {
  const actualValues = points.flatMap((point) =>
    point.actualUnitsSold === null ? [] : [point.actualUnitsSold],
  );
  const peakActual =
    actualValues.length === 0 ? null : Math.max(...actualValues);
  const forecastValues = points.flatMap((point) =>
    point.forecastedUnits === null ? [] : [point.forecastedUnits],
  );
  const peakForecast =
    forecastValues.length === 0 ? null : Math.max(...forecastValues);
  const maxValue = Math.max(1, peakActual ?? 0, peakForecast ?? 0);
  const roundedMaxValue = roundedChartMax(maxValue);
  const plotWidth = CHART_WIDTH - CHART_PADDING.left - CHART_PADDING.right;
  const plotHeight = CHART_HEIGHT - CHART_PADDING.top - CHART_PADDING.bottom;

  function xForIndex(index: number): number {
    if (points.length === 1) return CHART_PADDING.left + plotWidth / 2;
    return CHART_PADDING.left + (plotWidth * index) / (points.length - 1);
  }

  function yForValue(value: number): number {
    return (
      CHART_PADDING.top + plotHeight - (plotHeight * value) / roundedMaxValue
    );
  }

  function coordinatesForValue(index: number, value: number): Coordinates {
    return {
      x: xForIndex(index),
      y: yForValue(value),
    };
  }

  return {
    actualPaths: linePath(points, (point) => point.actualUnitsSold, {
      coordinatesForValue,
    }),
    forecastPaths: linePath(points, (point) => point.forecastedUnits, {
      coordinatesForValue,
    }),
    labelPoints: labelPointsForAxis(points),
    peakActual,
    peakForecast,
    ticks: [roundedMaxValue, Math.round(roundedMaxValue / 2), 0],
    xForIndex,
    yForValue,
  };
}

function linePath(
  points: ReadonlyArray<UnitDemandTrendlinePoint>,
  valueForPoint: (point: UnitDemandTrendlinePoint) => number | null,
  helpers: {
    coordinatesForValue(index: number, value: number): Coordinates;
  },
): string[] {
  const segments: string[] = [];
  let currentSegment: string | null = null;

  points.forEach((point, index) => {
    const value = valueForPoint(point);
    if (value === null) {
      if (currentSegment !== null) segments.push(currentSegment);
      currentSegment = null;
      return;
    }

    const coordinates = helpers.coordinatesForValue(index, value);
    const command = `${coordinates.x.toFixed(2)} ${coordinates.y.toFixed(2)}`;
    currentSegment =
      currentSegment === null
        ? `M ${command}`
        : `${currentSegment} L ${command}`;
  });

  if (currentSegment !== null) segments.push(currentSegment);
  return segments;
}

function labelPointsForAxis(
  points: ReadonlyArray<UnitDemandTrendlinePoint>,
): ReadonlyArray<{ index: number; point: UnitDemandTrendlinePoint }> {
  const labelIndexes = new Set<number>([
    0,
    Math.floor((points.length - 1) / 2),
    points.length - 1,
  ]);
  const labels: Array<{ index: number; point: UnitDemandTrendlinePoint }> = [];

  for (const index of labelIndexes) {
    const point = points[index];
    if (point !== undefined) labels.push({ index, point });
  }

  return labels;
}

function activePointIndexes(
  points: ReadonlyArray<UnitDemandTrendlinePoint>,
): ReadonlyArray<number> {
  const indexes: number[] = [];

  points.forEach((point, index) => {
    if (point.actualUnitsSold !== null || point.forecastedUnits !== null) {
      indexes.push(index);
    }
  });

  return indexes;
}

function hitBandForActiveIndex({
  activeIndexes,
  activePosition,
  xForIndex,
}: {
  activeIndexes: ReadonlyArray<number>;
  activePosition: number;
  xForIndex(index: number): number;
}): HitBand {
  const currentIndex = activeIndexes[activePosition];
  if (currentIndex === undefined) {
    return {
      x: CHART_PADDING.left,
      width: CHART_WIDTH - CHART_PADDING.left - CHART_PADDING.right,
    };
  }

  const currentX = xForIndex(currentIndex);
  const previousIndex = activeIndexes[activePosition - 1];
  const nextIndex = activeIndexes[activePosition + 1];
  const left =
    previousIndex === undefined
      ? CHART_PADDING.left
      : (xForIndex(previousIndex) + currentX) / 2;
  const right =
    nextIndex === undefined
      ? CHART_WIDTH - CHART_PADDING.right
      : (currentX + xForIndex(nextIndex)) / 2;

  return {
    x: left,
    width: Math.max(0, right - left),
  };
}

function roundedChartMax(value: number): number {
  if (value <= 10) return 10;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  return Math.ceil(value / magnitude) * magnitude;
}

function formatUnits(value: number): string {
  return UNIT_FORMATTER.format(value);
}

function formatNullableUnits(value: number | null): string {
  if (value === null) return "n/a";
  return formatUnits(value);
}

function formatVariance(point: UnitDemandTrendlinePoint): string {
  if (point.actualUnitsSold === null || point.forecastedUnits === null) {
    return "n/a";
  }
  const variance = point.actualUnitsSold - point.forecastedUnits;
  if (variance > 0) return `+${formatUnits(variance)}`;
  return formatUnits(variance);
}

function tooltipLabel(point: UnitDemandTrendlinePoint): string {
  return `${point.date}: forecast ${formatNullableUnits(point.forecastedUnits)}, actual ${formatNullableUnits(point.actualUnitsSold)}, variance ${formatVariance(point)}`;
}

function activePointY(
  actualY: number | null,
  forecastY: number | null,
): number | null {
  if (actualY !== null && forecastY !== null)
    return Math.min(actualY, forecastY);
  return actualY ?? forecastY;
}

function tooltipPosition(input: { x: number; y: number }): Coordinates {
  const preferredX = input.x + 10;
  const maxX = CHART_WIDTH - CHART_PADDING.right - TOOLTIP_WIDTH;
  const x = Math.min(Math.max(preferredX, CHART_PADDING.left), maxX);
  const preferredY = input.y - TOOLTIP_HEIGHT - 10;
  const fallbackY = input.y + 10;
  const y =
    preferredY >= CHART_PADDING.top
      ? preferredY
      : Math.min(
          fallbackY,
          CHART_HEIGHT - CHART_PADDING.bottom - TOOLTIP_HEIGHT,
        );
  return { x, y };
}
