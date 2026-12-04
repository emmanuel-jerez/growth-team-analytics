/**
 * Tests for the shared marketplace-local date helpers.
 *
 * `computeDefaultWindow` (which also relies on `pacificDateString` /
 * `addDays`) is covered in
 * `app/lib/ingest/amazon-ingest.server.test.ts`; this file focuses
 * on `markPendingRows`, which the home dashboard uses to flag rows
 * inside Amazon's ~72h restatement window.
 */

import { describe, expect, it } from "vitest";
import { markPendingRows } from "./marketplace-date.server";

const SAMPLE_ROWS = [
  { date: "2026-04-25", dayOfWeek: "Saturday", totalRevenue: 100 },
  { date: "2026-04-26", dayOfWeek: "Sunday", totalRevenue: 110 },
  { date: "2026-04-27", dayOfWeek: "Monday", totalRevenue: 120 },
  { date: "2026-04-28", dayOfWeek: "Tuesday", totalRevenue: 130 },
  { date: "2026-04-29", dayOfWeek: "Wednesday", totalRevenue: 140 },
  { date: "2026-04-30", dayOfWeek: "Thursday", totalRevenue: 150 },
  { date: "2026-05-01", dayOfWeek: "Friday", totalRevenue: 160 },
];

describe("markPendingRows", () => {
  it("marks today + yesterday + day-before-yesterday in marketplace-local as pending", () => {
    // 2026-05-01 17:30 Pacific ⇒ today = 2026-05-01,
    // pending window = [2026-04-29, 2026-04-30, 2026-05-01].
    const now = new Date(Date.UTC(2026, 4, 2, 0, 30, 0));
    const result = markPendingRows(SAMPLE_ROWS, now);
    const pendingDates = result.filter((r) => r.isPending).map((r) => r.date);
    expect(pendingDates).toEqual(["2026-04-29", "2026-04-30", "2026-05-01"]);
  });

  it("marks earlier days as not pending", () => {
    const now = new Date(Date.UTC(2026, 4, 2, 0, 30, 0));
    const result = markPendingRows(SAMPLE_ROWS, now);
    const notPendingDates = result
      .filter((r) => !r.isPending)
      .map((r) => r.date);
    expect(notPendingDates).toEqual([
      "2026-04-25",
      "2026-04-26",
      "2026-04-27",
      "2026-04-28",
    ]);
  });

  it("respects the Pacific day boundary when UTC has already rolled over", () => {
    // 2026-05-02 06:00 UTC == 2026-05-01 23:00 Pacific (still May 1).
    const now = new Date(Date.UTC(2026, 4, 2, 6, 0, 0));
    const result = markPendingRows(SAMPLE_ROWS, now);
    const pendingDates = result.filter((r) => r.isPending).map((r) => r.date);
    expect(pendingDates).toEqual(["2026-04-29", "2026-04-30", "2026-05-01"]);
  });

  it("preserves all original fields on each row", () => {
    const now = new Date(Date.UTC(2026, 4, 2, 0, 30, 0));
    const result = markPendingRows(SAMPLE_ROWS, now);
    expect(result).toHaveLength(SAMPLE_ROWS.length);
    for (let i = 0; i < SAMPLE_ROWS.length; i += 1) {
      const original = SAMPLE_ROWS[i];
      const stamped = result[i];
      if (original === undefined || stamped === undefined) {
        throw new Error("unreachable: indices verified by length check");
      }
      expect(stamped.date).toBe(original.date);
      expect(stamped.dayOfWeek).toBe(original.dayOfWeek);
      expect(stamped.totalRevenue).toBe(original.totalRevenue);
    }
  });
});
