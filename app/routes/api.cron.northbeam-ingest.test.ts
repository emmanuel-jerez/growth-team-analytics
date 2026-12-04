import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { runNorthbeamIngestWithDefaults } from "~/lib/ingest/northbeam-ingest.server";
import type { RunNorthbeamIngestResult } from "~/lib/ingest/northbeam-ingest.types";
import {
  observeIngestRecovery,
  reportIngestFailure,
} from "~/lib/operational-alerts/operational-alerts.server";
import { config, loader } from "./api.cron.northbeam-ingest";
import type {
  CronNorthbeamIngestFailure,
  CronNorthbeamIngestResponse,
  CronNorthbeamIngestSuccess,
} from "./api.cron.northbeam-ingest.types";

vi.mock("~/lib/ingest/northbeam-ingest.server", () => ({
  runNorthbeamIngestWithDefaults: vi.fn(),
}));

vi.mock("~/lib/operational-alerts/operational-alerts.server", () => ({
  observeIngestRecovery: vi.fn(),
  reportIngestFailure: vi.fn(),
}));

const runMock = vi.mocked(runNorthbeamIngestWithDefaults);
const reportIngestFailureMock = vi.mocked(reportIngestFailure);
const observeIngestRecoveryMock = vi.mocked(observeIngestRecovery);
const VALID_SECRET = "test-cron-secret";

const SUCCESSFUL_RUN: RunNorthbeamIngestResult = {
  ingestRunId: "00000000-0000-0000-0000-0000000000ab",
  status: "succeeded",
  window: { since: "2026-07-31", until: "2026-08-13" },
  rowsWritten: 1_150,
  duplicatesCollapsed: 0,
};

function makeArgs(headers: Record<string, string> = {}): { request: Request } {
  return {
    request: new Request("https://example.invalid/api/cron/northbeam-ingest", {
      headers,
    }),
  };
}

async function readBody(
  response: Response,
): Promise<CronNorthbeamIngestResponse> {
  const json: unknown = await response.json();
  if (!isCronResponse(json)) {
    throw new Error(`unexpected response body: ${JSON.stringify(json)}`);
  }
  return json;
}

function isCronResponse(value: unknown): value is CronNorthbeamIngestResponse {
  return (
    typeof value === "object" &&
    value !== null &&
    "ok" in value &&
    (value.ok === true || value.ok === false)
  );
}

function assertSuccess(
  body: CronNorthbeamIngestResponse,
): asserts body is CronNorthbeamIngestSuccess {
  if (!body.ok) throw new Error(`expected success body, got ${body.error}`);
}

function assertFailure(
  body: CronNorthbeamIngestResponse,
): asserts body is CronNorthbeamIngestFailure {
  if (body.ok) throw new Error("expected failure body");
}

describe("api.cron.northbeam-ingest loader", () => {
  const originalSecret = process.env["CRON_SECRET"];

  beforeEach(() => {
    runMock.mockReset();
    reportIngestFailureMock.mockReset();
    observeIngestRecoveryMock.mockReset();
    process.env["CRON_SECRET"] = VALID_SECRET;
  });

  afterEach(() => {
    if (originalSecret === undefined) delete process.env["CRON_SECRET"];
    else process.env["CRON_SECRET"] = originalSecret;
  });

  it("refuses missing or invalid cron credentials without ingesting", async () => {
    const missingResponse = await loader(makeArgs());
    const invalidResponse = await loader(
      makeArgs({ authorization: "Bearer wrong-token" }),
    );

    expect(missingResponse.status).toBe(401);
    expect(invalidResponse.status).toBe(401);
    assertFailure(await readBody(missingResponse));
    assertFailure(await readBody(invalidResponse));
    expect(runMock).not.toHaveBeenCalled();
  });

  it("refuses when CRON_SECRET is unset without ingesting", async () => {
    delete process.env["CRON_SECRET"];

    const response = await loader(
      makeArgs({ authorization: `Bearer ${VALID_SECRET}` }),
    );

    expect(response.status).toBe(401);
    const body = await readBody(response);
    assertFailure(body);
    expect(body.error).toBe("CRON_SECRET not configured");
    expect(runMock).not.toHaveBeenCalled();
  });

  it("runs an authorized ingest unattended and inside the function budget", async () => {
    runMock.mockResolvedValueOnce(SUCCESSFUL_RUN);
    const beforeRequestMs = Date.now();

    const response = await loader(
      makeArgs({
        authorization: `Bearer ${VALID_SECRET}`,
        "x-vercel-cron": "1",
      }),
    );

    expect(response.status).toBe(200);
    const body = await readBody(response);
    assertSuccess(body);
    expect(body).toEqual({
      ok: true,
      ingestRunId: SUCCESSFUL_RUN.ingestRunId,
      rowsWritten: SUCCESSFUL_RUN.rowsWritten,
      window: SUCCESSFUL_RUN.window,
    });
    expect(runMock).toHaveBeenCalledWith(
      expect.objectContaining({ unattended: true, isTty: false }),
    );
    // The deadline has to leave room inside `maxDuration` for the ingest to
    // record its failure and for the alert to post.
    const deadlineAtMs = runMock.mock.calls[0]?.[0]?.deadlineAtMs;
    expect(deadlineAtMs).toBeGreaterThanOrEqual(
      beforeRequestMs + 13 * 60 * 1000,
    );
    expect(deadlineAtMs).toBeLessThanOrEqual(Date.now() + 13 * 60 * 1000);
    expect(deadlineAtMs).toBeLessThan(
      beforeRequestMs + config.maxDuration * 1000,
    );
  });

  it("observes recovery for the window it just wrote", async () => {
    runMock.mockResolvedValueOnce(SUCCESSFUL_RUN);

    await loader(makeArgs({ authorization: `Bearer ${VALID_SECRET}` }));

    expect(observeIngestRecoveryMock).toHaveBeenCalledWith({
      source: "northbeam",
      window: SUCCESSFUL_RUN.window,
    });
  });

  it("returns a sanitized error and alerts when the scheduled run fails", async () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const rawMessage = "boom: https://storage.test/signed?token=secret";
    const failure = new Error(rawMessage);
    runMock.mockRejectedValueOnce(failure);

    const response = await loader(
      makeArgs({ authorization: `Bearer ${VALID_SECRET}` }),
    );

    expect(response.status).toBe(500);
    const body = await readBody(response);
    assertFailure(body);
    expect(body.error).toBe("northbeam ingest failed");
    expect(body.error).not.toContain(rawMessage);
    expect(reportIngestFailureMock).toHaveBeenCalledWith({
      source: "northbeam",
      error: failure,
    });
    expect(observeIngestRecoveryMock).not.toHaveBeenCalled();
    consoleErrorSpy.mockRestore();
  });
});
