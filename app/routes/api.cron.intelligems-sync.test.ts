import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runIntelligemsSyncWithDefaults } from "~/lib/ingest/intelligems-ingest.server";
import type { RunIntelligemsSyncResult } from "~/lib/ingest/intelligems-ingest.types";
import { runIntelligemsAutomaticReconciliationWithDefaults } from "~/lib/intelligems-url-testing/automatic-reconciliation.server";
import { loader } from "./api.cron.intelligems-sync";
import type {
  CronIntelligemsSyncFailure,
  CronIntelligemsSyncResponse,
  CronIntelligemsSyncSuccess,
} from "./api.cron.intelligems-sync.types";

import {
  observeIngestRecovery,
  reportIngestFailure,
} from "~/lib/operational-alerts/operational-alerts.server";

vi.mock("~/lib/ingest/intelligems-ingest.server", () => ({
  runIntelligemsSyncWithDefaults: vi.fn(),
}));

vi.mock(
  "~/lib/intelligems-url-testing/automatic-reconciliation.server",
  () => ({
    runIntelligemsAutomaticReconciliationWithDefaults: vi.fn(),
  }),
);

vi.mock("~/lib/operational-alerts/operational-alerts.server", () => ({
  observeIngestRecovery: vi.fn(),
  reportIngestFailure: vi.fn(),
}));

const runMock = vi.mocked(runIntelligemsSyncWithDefaults);
const reportIngestFailureMock = vi.mocked(reportIngestFailure);
const observeIngestRecoveryMock = vi.mocked(observeIngestRecovery);
const automationMock = vi.mocked(
  runIntelligemsAutomaticReconciliationWithDefaults,
);
const VALID_SECRET = "test-cron-secret";

function makeArgs(headers: Record<string, string> = {}): { request: Request } {
  return {
    request: new Request("https://example.invalid/api/cron/intelligems-sync", {
      headers,
    }),
  };
}

async function readBody(
  response: Response,
): Promise<CronIntelligemsSyncResponse> {
  const json: unknown = await response.json();
  if (!isCronResponse(json)) {
    throw new Error(`unexpected response body: ${JSON.stringify(json)}`);
  }
  return json;
}

function isCronResponse(value: unknown): value is CronIntelligemsSyncResponse {
  return (
    typeof value === "object" &&
    value !== null &&
    "ok" in value &&
    (value.ok === true || value.ok === false)
  );
}

function assertSuccess(
  body: CronIntelligemsSyncResponse,
): asserts body is CronIntelligemsSyncSuccess {
  if (!body.ok) throw new Error(`expected success body, got ${body.error}`);
}

function assertFailure(
  body: CronIntelligemsSyncResponse,
): asserts body is CronIntelligemsSyncFailure {
  if (body.ok) throw new Error("expected failure body");
}

describe("api.cron.intelligems-sync loader", () => {
  const originalSecret = process.env["CRON_SECRET"];

  beforeEach(() => {
    runMock.mockReset();
    reportIngestFailureMock.mockReset();
    observeIngestRecoveryMock.mockReset();
    automationMock.mockReset();
    automationMock.mockResolvedValue({
      enabled: false,
      crosswalkRecordsRefreshed: 0,
      experiencesEvaluated: 0,
      reconciled: 0,
      created: 0,
      updated: 0,
      unchanged: 0,
      excluded: 0,
      ignored: 0,
      blocked: 0,
      notificationsSent: 0,
      notificationFailures: 0,
    });
    process.env["CRON_SECRET"] = VALID_SECRET;
  });

  afterEach(() => {
    if (originalSecret === undefined) delete process.env["CRON_SECRET"];
    else process.env["CRON_SECRET"] = originalSecret;
  });

  it("refuses missing or invalid cron credentials without syncing", async () => {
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

  it("refuses when CRON_SECRET is unset without syncing", async () => {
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

  it("runs an authorized sync in unattended mode", async () => {
    const fakeResult: RunIntelligemsSyncResult = {
      ingestRunId: "00000000-0000-0000-0000-000000000abc",
      status: "succeeded",
      window: { since: "2026-07-07", until: "2026-07-07" },
      experiencesSynced: 4,
      splitUrlMembersWritten: 9,
      resolutionObservationsWritten: 4,
      captureOutcomes: {
        capturedTag: 3,
        blocked: 1,
        failed: 0,
        missingLiveEvidence: 1,
      },
      sourceAsOf: null,
    };
    runMock.mockResolvedValueOnce(fakeResult);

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
      ingestRunId: fakeResult.ingestRunId,
      experiencesSynced: fakeResult.experiencesSynced,
      splitUrlMembersWritten: fakeResult.splitUrlMembersWritten,
      window: fakeResult.window,
      automation: {
        enabled: false,
        crosswalkRecordsRefreshed: 0,
        experiencesEvaluated: 0,
        reconciled: 0,
        created: 0,
        updated: 0,
        unchanged: 0,
        excluded: 0,
        ignored: 0,
        blocked: 0,
        notificationsSent: 0,
        notificationFailures: 0,
      },
    });
    expect(runMock).toHaveBeenCalledWith(
      expect.objectContaining({ unattended: true, isTty: false }),
    );
    const input = runMock.mock.calls[0]?.[0];
    const deadlineAtMs = input?.deadlineAtMs;
    expect(deadlineAtMs).toBeGreaterThanOrEqual(
      beforeRequestMs + 25 * 60 * 1_000,
    );
    expect(deadlineAtMs).toBeLessThanOrEqual(Date.now() + 25 * 60 * 1_000);
    expect(automationMock).toHaveBeenCalledWith({
      ingestRunId: fakeResult.ingestRunId,
    });
    expect(observeIngestRecoveryMock).toHaveBeenCalledWith({
      source: "intelligems",
      window: fakeResult.window,
    });
  });

  it("does not start reconciliation when raw sync fails", async () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    runMock.mockRejectedValueOnce(new Error("sync failed"));

    const response = await loader(
      makeArgs({ authorization: `Bearer ${VALID_SECRET}` }),
    );

    expect(response.status).toBe(500);
    expect(automationMock).not.toHaveBeenCalled();
    consoleErrorSpy.mockRestore();
  });

  it("returns success when reconciliation records business-level blocks", async () => {
    const fakeResult: RunIntelligemsSyncResult = {
      ingestRunId: "00000000-0000-0000-0000-000000000def",
      status: "succeeded",
      window: { since: "2026-07-28", until: "2026-07-28" },
      experiencesSynced: 1,
      splitUrlMembersWritten: 2,
      resolutionObservationsWritten: 1,
      captureOutcomes: {
        capturedTag: 0,
        blocked: 1,
        failed: 0,
        missingLiveEvidence: 1,
      },
      sourceAsOf: null,
    };
    runMock.mockResolvedValueOnce(fakeResult);
    automationMock.mockResolvedValueOnce({
      enabled: true,
      crosswalkRecordsRefreshed: 3,
      experiencesEvaluated: 5,
      reconciled: 3,
      created: 1,
      updated: 2,
      unchanged: 0,
      excluded: 0,
      ignored: 0,
      blocked: 2,
      notificationsSent: 1,
      notificationFailures: 0,
    });

    const response = await loader(
      makeArgs({ authorization: `Bearer ${VALID_SECRET}` }),
    );
    const body = await readBody(response);

    expect(response.status).toBe(200);
    assertSuccess(body);
    expect(body.automation).toMatchObject({
      enabled: true,
      reconciled: 3,
      created: 1,
      updated: 2,
      blocked: 2,
    });
  });

  it("returns a sanitized error when syncing fails", async () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const rawMessage = "boom: sensitive Intelligems payload";
    runMock.mockRejectedValueOnce(new Error(rawMessage));

    const response = await loader(
      makeArgs({ authorization: `Bearer ${VALID_SECRET}` }),
    );

    expect(response.status).toBe(500);
    const body = await readBody(response);
    assertFailure(body);
    expect(body.error).toBe("intelligems sync failed");
    expect(body.error).not.toContain(rawMessage);
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      `[cron/intelligems-sync] failed: ${rawMessage}`,
    );
    consoleErrorSpy.mockRestore();
  });

  it("raises an operational alert when the scheduled run fails", async () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const failure = new Error("upstream refused the request");
    runMock.mockRejectedValueOnce(failure);

    await loader(makeArgs({ authorization: `Bearer ${VALID_SECRET}` }));

    expect(reportIngestFailureMock).toHaveBeenCalledWith({
      source: "intelligems",
      error: failure,
    });
    consoleErrorSpy.mockRestore();
  });

  it("observes recovery from the sync itself, not from the reconciliation after it", async () => {
    // The sync has written its dates by then. Observing afterwards would let a
    // reconciliation failure leave an open incident still claiming those dates
    // hold no data.
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const fakeResult: RunIntelligemsSyncResult = {
      ingestRunId: "00000000-0000-0000-0000-0000000000ab",
      status: "succeeded",
      experiencesSynced: 2,
      splitUrlMembersWritten: 3,
      resolutionObservationsWritten: 2,
      captureOutcomes: {
        capturedTag: 2,
        blocked: 0,
        failed: 0,
        missingLiveEvidence: 0,
      },
      window: { since: "2026-05-29", until: "2026-05-29" },
      sourceAsOf: null,
    };
    runMock.mockResolvedValueOnce(fakeResult);
    automationMock.mockRejectedValueOnce(new Error("reconciliation exploded"));

    const response = await loader(
      makeArgs({ authorization: `Bearer ${VALID_SECRET}` }),
    );

    expect(response.status).toBe(500);
    expect(observeIngestRecoveryMock).toHaveBeenCalledWith({
      source: "intelligems",
      window: fakeResult.window,
    });
    consoleErrorSpy.mockRestore();
  });
});
