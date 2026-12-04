import { describe, expect, it, vi } from "vitest";
import {
  computeDefaultIngestWindow,
  failIngestLifecycle,
  parseCliWindow,
  startIngestLifecycle,
  truncateBytes,
} from "./ingest-lifecycle.server";
import type {
  CommitIngestRunFailureInput,
  StartIngestRunInput,
} from "./ingest-lifecycle.types";

const WINDOW = { since: "2026-04-17", until: "2026-04-30" };

function createLifecycleDao(): {
  startCalls: StartIngestRunInput[];
  failureCalls: CommitIngestRunFailureInput[];
  dao: {
    startRun: (input: StartIngestRunInput) => Promise<{ id: string }>;
    commitFailure: (input: CommitIngestRunFailureInput) => Promise<void>;
  };
} {
  const startCalls: StartIngestRunInput[] = [];
  const failureCalls: CommitIngestRunFailureInput[] = [];
  return {
    startCalls,
    failureCalls,
    dao: {
      async startRun(input) {
        startCalls.push(input);
        return { id: "run-123" };
      },
      async commitFailure(input) {
        failureCalls.push(input);
      },
    },
  };
}

describe("startIngestLifecycle", () => {
  it("starts an ingest_runs row and logs the shared run shape", async () => {
    const { dao, startCalls } = createLifecycleDao();
    const logger = { log: vi.fn() };

    const result = await startIngestLifecycle({
      dao,
      source: "amazon_spapi",
      window: WINDOW,
      logPrefix: "amazon-ingest",
      logger,
    });

    expect(result).toEqual({ ingestRunId: "run-123" });
    expect(startCalls).toEqual([
      {
        source: "amazon_spapi",
        windowStart: WINDOW.since,
        windowEnd: WINDOW.until,
      },
    ]);
    expect(logger.log).toHaveBeenCalledWith(
      "[amazon-ingest] started ingest_runs.id=run-123 source=amazon_spapi window=2026-04-17..2026-04-30",
    );
  });
});

describe("failIngestLifecycle", () => {
  it("truncates and records failure messages", async () => {
    const { dao, failureCalls } = createLifecycleDao();
    const logger = { log: vi.fn() };

    const errorMessage = await failIngestLifecycle({
      dao,
      ingestRunId: "run-123",
      error: new Error("x".repeat(20)),
      logPrefix: "attribution-ingest",
      logger,
      maxErrorBytes: 8,
    });

    expect(errorMessage).toBe("xxxxxxxx");
    expect(failureCalls).toEqual([
      { runId: "run-123", errorMessage: "xxxxxxxx" },
    ]);
    expect(logger.log).toHaveBeenCalledWith(
      "[attribution-ingest] ingest_runs.id=run-123 FAILED: xxxxxxxx",
    );
  });
});

describe("computeDefaultIngestWindow", () => {
  it("returns the inclusive trailing marketplace-local window ending yesterday", () => {
    const window = computeDefaultIngestWindow(
      new Date("2026-05-01T12:00:00-07:00"),
      14,
    );

    expect(window).toEqual(WINDOW);
  });
});

describe("parseCliWindow", () => {
  it("returns null when no window flags are present", () => {
    expect(parseCliWindow([])).toBeNull();
  });

  it("returns an explicit window when both flags are present", () => {
    expect(
      parseCliWindow(["--since", "2026-01-01", "--until", "2026-01-31"]),
    ).toEqual({ since: "2026-01-01", until: "2026-01-31" });
  });

  it("rejects partial, malformed, and inverted windows", () => {
    expect(() => parseCliWindow(["--since", "2026-01-01"])).toThrow(
      "`--since` and `--until` must be provided together",
    );
    expect(() =>
      parseCliWindow(["--since", "20260101", "--until", "2026-01-31"]),
    ).toThrow("--since and --until must be YYYY-MM-DD");
    expect(() =>
      parseCliWindow(["--since", "2026-02-01", "--until", "2026-01-31"]),
    ).toThrow("must be on or before");
  });
});

describe("truncateBytes", () => {
  it("keeps values under the byte limit unchanged", () => {
    expect(truncateBytes("short", 10)).toBe("short");
  });

  it("does not exceed the requested UTF-8 byte length", () => {
    const value = truncateBytes("🙂🙂🙂", 5);

    expect(new TextEncoder().encode(value).byteLength).toBeLessThanOrEqual(5);
  });
});
