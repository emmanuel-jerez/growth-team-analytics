import { describe, expect, it } from "vitest";

import {
  buildAttributionProductsIngestHealth,
  type AttributionProductsHealthObservedRow,
  type AttributionProductsHealthRunRow,
} from "./ingest-health.server";

const NOW = new Date("2026-07-30T16:00:00.000Z");

function run(
  overrides: Partial<AttributionProductsHealthRunRow> = {},
): AttributionProductsHealthRunRow {
  return {
    id: "00000000-0000-0000-0000-000000000088",
    status: "succeeded",
    windowStart: "2026-06-30",
    windowEnd: "2026-07-29",
    finishedAt: new Date("2026-07-30T15:55:00.000Z"),
    sourceAsOf: null,
    rowsWritten: 120,
    ...overrides,
  };
}

function observed(
  overrides: Partial<AttributionProductsHealthObservedRow> = {},
): AttributionProductsHealthObservedRow {
  return {
    observedSince: "2026-06-30",
    observedUntil: "2026-07-29",
    rowCount: "120",
    advertiserCount: "2",
    campaignCount: "18",
    ...overrides,
  };
}

describe("buildAttributionProductsIngestHealth", () => {
  it("reports current bounded coverage and exact advertiser/campaign counts", () => {
    expect(
      buildAttributionProductsIngestHealth({
        latestRun: run(),
        lastSuccess: run(),
        observed: observed(),
        now: NOW,
      }),
    ).toEqual({
      status: "current",
      latestRunStatus: "succeeded",
      lastSuccessAt: "2026-07-30T15:55:00.000Z",
      sourceAsOf: "2026-07-29T23:59:59.999Z",
      requestedRange: { since: "2026-06-30", until: "2026-07-29" },
      observedRange: { since: "2026-06-30", until: "2026-07-29" },
      recordedRowsWritten: 120,
      rowCount: 120,
      advertiserCount: 2,
      campaignCount: 18,
    });
  });

  it("uses an explicit source-as-of and marks old successful data stale", () => {
    const lastSuccess = run({
      finishedAt: new Date("2026-07-30T15:55:00.000Z"),
      sourceAsOf: new Date("2026-07-27T15:59:59.999Z"),
    });
    const health = buildAttributionProductsIngestHealth({
      latestRun: lastSuccess,
      lastSuccess,
      observed: observed(),
      now: NOW,
    });

    expect(health.status).toBe("stale");
    expect(health.sourceAsOf).toBe("2026-07-27T15:59:59.999Z");
  });

  it("marks a recently completed historical backfill stale", () => {
    const historicalRun = run({
      windowStart: "2026-05-01",
      windowEnd: "2026-05-30",
      finishedAt: new Date("2026-07-30T15:59:00.000Z"),
      sourceAsOf: new Date("2026-07-30T15:58:00.000Z"),
    });
    const health = buildAttributionProductsIngestHealth({
      latestRun: historicalRun,
      lastSuccess: historicalRun,
      observed: observed({
        observedSince: "2026-05-01",
        observedUntil: "2026-05-30",
      }),
      now: NOW,
    });

    expect(health.status).toBe("stale");
    expect(health.sourceAsOf).toBe("2026-07-30T15:58:00.000Z");
  });

  it("marks a newer failed run partial without exposing its error payload", () => {
    const health = buildAttributionProductsIngestHealth({
      latestRun: run({
        id: "00000000-0000-0000-0000-000000000099",
        status: "failed",
        finishedAt: new Date("2026-07-30T15:58:00.000Z"),
        rowsWritten: 0,
      }),
      lastSuccess: run(),
      observed: observed(),
      now: NOW,
    });

    expect(health.status).toBe("partial");
    expect(health.latestRunStatus).toBe("failed");
    expect(Object.keys(health)).not.toContain("errorMessage");
  });

  it("marks recorded/fact row-count drift partial", () => {
    const health = buildAttributionProductsIngestHealth({
      latestRun: run(),
      lastSuccess: run(),
      observed: observed({ rowCount: "119" }),
      now: NOW,
    });

    expect(health.status).toBe("partial");
    expect(health.recordedRowsWritten).toBe(120);
    expect(health.rowCount).toBe(119);
  });

  it("keeps a successful empty report current without inventing dates", () => {
    const emptyRun = run({ rowsWritten: 0 });
    const health = buildAttributionProductsIngestHealth({
      latestRun: emptyRun,
      lastSuccess: emptyRun,
      observed: observed({
        observedSince: null,
        observedUntil: null,
        rowCount: "0",
        advertiserCount: "0",
        campaignCount: "0",
      }),
      now: NOW,
    });

    expect(health.status).toBe("current");
    expect(health.observedRange).toBeNull();
    expect(health.rowCount).toBe(0);
  });

  it("distinguishes missing history from a failed first attempt", () => {
    expect(
      buildAttributionProductsIngestHealth({
        latestRun: null,
        lastSuccess: null,
        observed: null,
        now: NOW,
      }).status,
    ).toBe("missing");
    expect(
      buildAttributionProductsIngestHealth({
        latestRun: run({ status: "failed", finishedAt: NOW, rowsWritten: 0 }),
        lastSuccess: null,
        observed: null,
        now: NOW,
      }).status,
    ).toBe("partial");
  });
});
