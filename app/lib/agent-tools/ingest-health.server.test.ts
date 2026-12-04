import { describe, expect, it } from "vitest";

import {
  toIngestRunSummary,
  type IngestRunQueryRow,
} from "./ingest-health.server";

function run(overrides: Partial<IngestRunQueryRow>): IngestRunQueryRow {
  return {
    source: "amazon_spapi",
    status: "succeeded",
    windowStart: "2026-07-01",
    windowEnd: "2026-07-07",
    startedAt: new Date("2026-07-08T00:00:00Z"),
    finishedAt: new Date("2026-07-08T00:05:00Z"),
    rowsWritten: 7,
    ...overrides,
  };
}

describe("toIngestRunSummary", () => {
  it("serializes timestamps to ISO strings", () => {
    expect(toIngestRunSummary(run({}))).toEqual({
      source: "amazon_spapi",
      status: "succeeded",
      windowStart: "2026-07-01",
      windowEnd: "2026-07-07",
      startedAt: "2026-07-08T00:00:00.000Z",
      finishedAt: "2026-07-08T00:05:00.000Z",
      rowsWritten: 7,
    });
  });

  it("keeps a null finishedAt without adding an error payload", () => {
    const summary = toIngestRunSummary(
      run({ status: "failed", finishedAt: null }),
    );

    expect(summary.finishedAt).toBeNull();
    expect(summary.status).toBe("failed");
    expect(summary).not.toHaveProperty("errorMessage");
  });
});
