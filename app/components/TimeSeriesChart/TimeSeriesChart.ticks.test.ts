import { describe, expect, it } from "vitest";

import { buildTimeSeriesChartYAxis } from "./TimeSeriesChart.ticks";

describe("TimeSeriesChart Y-axis ticks", () => {
  it.each([
    { maximum: 0, ticks: [0, 1] },
    { maximum: 1, ticks: [0, 1] },
    { maximum: 2, ticks: [0, 1, 2] },
    { maximum: 3, ticks: [0, 1, 2, 3] },
    { maximum: 5, ticks: [0, 2, 4, 6] },
  ])("builds distinct integer ticks through $maximum", ({ maximum, ticks }) => {
    const axis = buildTimeSeriesChartYAxis(maximum, "count");

    expect(axis.ticks).toEqual(ticks);
    expect(axis.maxValue).toBe(ticks.at(-1));
    expect(new Set(axis.ticks).size).toBe(axis.ticks.length);
    expect(axis.ticks.every(Number.isInteger)).toBe(true);
  });

  it("preserves continuous currency and ratio tick spacing", () => {
    expect(buildTimeSeriesChartYAxis(1250, "continuous")).toEqual({
      maxValue: 2000,
      ticks: [0, 2000 / 3, 4000 / 3, 2000],
    });
    expect(buildTimeSeriesChartYAxis(1.2, "continuous")).toEqual({
      maxValue: 2,
      ticks: [0, 2 / 3, 4 / 3, 2],
    });
  });
});
