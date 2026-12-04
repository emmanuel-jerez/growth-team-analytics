// @vitest-environment jsdom

import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { MetricSummaryGrid } from "./MetricSummaryGrid";

afterEach(() => cleanup());

describe("MetricSummaryGrid", () => {
  it.each([
    {
      count: 5 as const,
      expectedClasses: [
        "grid-cols-2",
        "[&>*:last-child]:col-span-2",
        "sm:grid-cols-5",
        "sm:[&>*:last-child]:col-span-1",
      ],
    },
    {
      count: 6 as const,
      expectedClasses: ["grid-cols-2", "sm:grid-cols-3", "lg:grid-cols-6"],
    },
    {
      count: 9 as const,
      expectedClasses: [
        "grid-cols-2",
        "[&>*:last-child]:col-span-2",
        "sm:grid-cols-3",
        "sm:[&>*:last-child]:col-span-1",
        "xl:grid-cols-9",
      ],
    },
  ])(
    "defines the balanced $count-metric layout",
    ({ count, expectedClasses }) => {
      const { container } = render(
        <MetricSummaryGrid metricCount={count}>
          <div>Metric</div>
        </MetricSummaryGrid>,
      );
      const grid = container.querySelector(
        `[data-metric-summary-count="${count}"]`,
      );

      expect(grid).not.toBeNull();
      for (const expectedClass of expectedClasses) {
        expect(grid?.classList.contains(expectedClass)).toBe(true);
      }
    },
  );
});
