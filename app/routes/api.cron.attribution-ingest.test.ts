import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runAttributionIngestWithDefaults } from "~/lib/ingest/attribution-ingest.server";
import type { RunAttributionIngestResult } from "~/lib/ingest/attribution-ingest.types";
import { loader } from "./api.cron.attribution-ingest";
import type {
  CronAttributionIngestFailure,
  CronAttributionIngestResponse,
  CronAttributionIngestSuccess,
} from "./api.cron.attribution-ingest.types";

import {
  observeIngestRecovery,
  reportIngestFailure,
} from "~/lib/operational-alerts/operational-alerts.server";

vi.mock("~/lib/ingest/attribution-ingest.server", () => ({
  runAttributionIngestWithDefaults: vi.fn(),
}));

vi.mock("~/lib/operational-alerts/operational-alerts.server", () => ({
  observeIngestRecovery: vi.fn(),
  reportIngestFailure: vi.fn(),
}));

const runMock = vi.mocked(runAttributionIngestWithDefaults);
const reportIngestFailureMock = vi.mocked(reportIngestFailure);
const observeIngestRecoveryMock = vi.mocked(observeIngestRecovery);
const VALID_SECRET = "test-cron-secret";

function makeArgs(headers: Record<string, string> = {}): {
  request: Request;
} {
  return {
    request: new Request(
      "https://example.invalid/api/cron/attribution-ingest",
      { headers },
    ),
  };
}

async function readBody(
  response: Response,
): Promise<CronAttributionIngestResponse> {
  const json: unknown = await response.json();
  if (!isCronResponse(json)) {
    throw new Error(`unexpected response body: ${JSON.stringify(json)}`);
  }
  return json;
}

function isCronResponse(
  value: unknown,
): value is CronAttributionIngestResponse {
  if (typeof value !== "object" || value === null) return false;
  if (!("ok" in value)) return false;
  const ok: unknown = value.ok;
  return ok === true || ok === false;
}

function assertSuccess(
  body: CronAttributionIngestResponse,
): asserts body is CronAttributionIngestSuccess {
  if (!body.ok) throw new Error(`expected success body, got ${body.error}`);
}

function assertFailure(
  body: CronAttributionIngestResponse,
): asserts body is CronAttributionIngestFailure {
  if (body.ok) throw new Error("expected failure body");
}

describe("api.cron.attribution-ingest loader", () => {
  const originalSecret = process.env["CRON_SECRET"];

  beforeEach(() => {
    runMock.mockReset();
    reportIngestFailureMock.mockReset();
    observeIngestRecoveryMock.mockReset();
    runMock.mockImplementation(async () => {
      throw new Error(
        "runAttributionIngestWithDefaults not stubbed for this test",
      );
    });
    process.env["CRON_SECRET"] = VALID_SECRET;
  });

  afterEach(() => {
    if (originalSecret === undefined) {
      delete process.env["CRON_SECRET"];
    } else {
      process.env["CRON_SECRET"] = originalSecret;
    }
  });

  it("returns 401 when CRON_SECRET is unset and never invokes ingest", async () => {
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

  it("returns 401 when the Authorization header is missing", async () => {
    const response = await loader(makeArgs());

    expect(response.status).toBe(401);
    const body = await readBody(response);
    assertFailure(body);
    expect(body.error).toBe("unauthorized");
    expect(runMock).not.toHaveBeenCalled();
  });

  it("returns 401 when the Authorization header carries the wrong token", async () => {
    const response = await loader(
      makeArgs({ authorization: "Bearer wrong-token" }),
    );

    expect(response.status).toBe(401);
    const body = await readBody(response);
    assertFailure(body);
    expect(body.error).toBe("unauthorized");
    expect(runMock).not.toHaveBeenCalled();
  });

  it("returns 200 with the ingest result when authorized", async () => {
    const fakeResult: RunAttributionIngestResult = {
      ingestRunId: "00000000-0000-0000-0000-000000000fed",
      status: "succeeded",
      rowsWritten: 9,
      droppedUnstructured: 1,
      droppedNullPublisher: 2,
      window: { since: "2026-05-01", until: "2026-05-31" },
    };
    runMock.mockResolvedValueOnce(fakeResult);

    const response = await loader(
      makeArgs({
        authorization: `Bearer ${VALID_SECRET}`,
        "x-vercel-cron": "1",
      }),
    );

    expect(response.status).toBe(200);
    const body = await readBody(response);
    assertSuccess(body);
    expect(body).toEqual<CronAttributionIngestSuccess>({
      ok: true,
      ingestRunId: fakeResult.ingestRunId,
      rowsWritten: fakeResult.rowsWritten,
      window: fakeResult.window,
    });
    expect(runMock).toHaveBeenCalledTimes(1);
    const call0 = runMock.mock.calls[0]?.[0];
    expect(call0?.unattended).toBe(true);
    expect(call0?.isTty).toBe(false);
    expect(call0?.target).toBeDefined();
    expect(observeIngestRecoveryMock).toHaveBeenCalledWith({
      source: "amazon_attribution",
      window: fakeResult.window,
    });
  });

  it("returns 500 with a generic error string when ingest rejects", async () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const rawMessage = "boom: sensitive attribution payload";
    runMock.mockRejectedValueOnce(new Error(rawMessage));

    const response = await loader(
      makeArgs({ authorization: `Bearer ${VALID_SECRET}` }),
    );

    expect(response.status).toBe(500);
    const body = await readBody(response);
    assertFailure(body);
    expect(body.error).toBe("attribution ingest failed");
    expect(body.error).not.toContain(rawMessage);
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      `[cron/attribution-ingest] failed: ${rawMessage}`,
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
      source: "amazon_attribution",
      error: failure,
    });
    consoleErrorSpy.mockRestore();
  });
});
