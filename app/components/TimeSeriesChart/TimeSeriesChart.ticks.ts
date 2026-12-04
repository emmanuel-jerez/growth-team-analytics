import type { TimeSeriesChartValueKind } from "./TimeSeriesChart.types";

const TICK_COUNT = 4;

export interface TimeSeriesChartYAxis {
  maxValue: number;
  ticks: ReadonlyArray<number>;
}

export function buildTimeSeriesChartYAxis(
  observedMax: number,
  valueKind: TimeSeriesChartValueKind,
): TimeSeriesChartYAxis {
  if (valueKind === "count") return buildCountYAxis(observedMax);

  const maxValue: number = roundedChartMax(observedMax);
  return {
    maxValue,
    ticks: Array.from(
      { length: TICK_COUNT },
      (_, index) => (maxValue * index) / (TICK_COUNT - 1),
    ),
  };
}

function buildCountYAxis(observedMax: number): TimeSeriesChartYAxis {
  const integerMax: number = Math.max(1, Math.ceil(observedMax));
  if (integerMax < TICK_COUNT) {
    return {
      maxValue: integerMax,
      ticks: Array.from({ length: integerMax + 1 }, (_, index) => index),
    };
  }

  const step: number = Math.ceil(integerMax / (TICK_COUNT - 1));
  const maxValue: number = step * (TICK_COUNT - 1);
  return {
    maxValue,
    ticks: Array.from({ length: TICK_COUNT }, (_, index) => step * index),
  };
}

function roundedChartMax(value: number): number {
  if (value <= 0) return 1;
  const magnitude: number = 10 ** Math.floor(Math.log10(value));
  const normalized: number = value / magnitude;
  const roundedNormalized: number =
    normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return roundedNormalized * magnitude;
}
