/**
 * Tests for the Vercel Cron Amazon-ingest route.
 *
 * Covers the auth boundary (CRON_SECRET unset, missing header, wrong
 * token, correct token) and the success/failure JSON shape. The
 * underlying ingest helper is mocked so the route stays hermetic — no
 * SP-API, no DB.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runAmazonIngestWithDefaults } from "~/lib/ingest/amazon-ingest.server";
import type { RunAmazonIngestResult } from "~/lib/ingest/amazon-ingest.types";
import { config, loader } from "./api.cron.amazon-ingest";

import {
  observeIngestRecovery,
  reportIngestFailure,
} from "~/lib/operational-alerts/operational-alerts.server";

vi.mock("~/lib/ingest/amazon-ingest.server", () => ({
  runAmazonIngestWithDefaults: vi.fn(),
}));

vi.mock("~/lib/operational-alerts/operational-alerts.server", () => ({
  observeIngestRecovery: vi.fn(),
  reportIngestFailure: vi.fn(),
}));

const runMock = vi.mocked(runAmazonIngestWithDefaults);
const reportIngestFailureMock = vi.mocked(reportIngestFailure);
const observeIngestRecoveryMock = vi.mocked(observeIngestRecovery);
import type {
  CronAmazonIngestFailure,
  CronAmazonIngestResponse,
  CronAmazonIngestSuccess,
} from "./api.cron.amazon-ingest.types";

const VALID_SECRET = "test-cron-secret";

function makeArgs(headers: Record<string, string> = {}): {
  request: Request;
} {
  return {
    request: new Request("https://example.invalid/api/cron/amazon-ingest", {
      headers,
    }),
  };
}

async function readBody(response: Response): Promise<CronAmazonIngestResponse> {
  const json: unknown = await response.json();
  if (!isCronResponse(json)) {
    throw new Error(`unexpected response body: ${JSON.stringify(json)}`);
  }
  return json;
}

function isCronResponse(value: unknown): value is CronAmazonIngestResponse {
  if (typeof value !== "object" || value === null) return false;
  if (!("ok" in value)) return false;
  const ok: unknown = value.ok;
  return ok === true || ok === false;
}

function assertSuccess(
  body: CronAmazonIngestResponse,
): asserts body is CronAmazonIngestSuccess {
  if (!body.ok) throw new Error(`expected success body, got ${body.error}`);
}

function assertFailure(
  body: CronAmazonIngestResponse,
): asserts body is CronAmazonIngestFailure {
  if (body.ok) throw new Error("expected failure body");
}

describe("api.cron.amazon-ingest loader", () => {
  const originalSecret = process.env["CRON_SECRET"];

  it("exports the configured 30-minute Vercel duration", () => {
    expect(config).toEqual({ maxDuration: 1800 });
  });

  beforeEach(() => {
    runMock.mockReset();
    reportIngestFailureMock.mockReset();
    observeIngestRecoveryMock.mockReset();
    runMock.mockImplementation(async () => {
      throw new Error("runAmazonIngestWithDefaults not stubbed for this test");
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

  async function call(args: { request: Request }): Promise<Response> {
    return loader(args);
  }

  it("returns 401 when CRON_SECRET is unset (fail-closed) and never invokes the ingest", async () => {
    delete process.env["CRON_SECRET"];
    const response = await call(
      makeArgs({ authorization: `Bearer ${VALID_SECRET}` }),
    );
    expect(response.status).toBe(401);
    const body = await readBody(response);
    assertFailure(body);
    expect(body.error).toBe("CRON_SECRET not configured");
    expect(runMock).not.toHaveBeenCalled();
  });

  it("returns 401 when the Authorization header is missing", async () => {
    const response = await call(makeArgs());
    expect(response.status).toBe(401);
    const body = await readBody(response);
    assertFailure(body);
    expect(body.error).toBe("unauthorized");
    expect(runMock).not.toHaveBeenCalled();
  });

  it("returns 401 when the Authorization header carries the wrong token", async () => {
    const response = await call(
      makeArgs({ authorization: "Bearer wrong-token" }),
    );
    expect(response.status).toBe(401);
    const body = await readBody(response);
    assertFailure(body);
    expect(body.error).toBe("unauthorized");
    expect(runMock).not.toHaveBeenCalled();
  });

  it("returns 200 with the ingest result when authorized and the helper resolves", async () => {
    const fakeResult: RunAmazonIngestResult = {
      ingestRunId: "00000000-0000-0000-0000-000000000abc",
      status: "succeeded",
      rowsWritten: 7,
      window: { since: "2026-04-17", until: "2026-04-30" },
    };
    runMock.mockResolvedValueOnce(fakeResult);

    const response = await call(
      makeArgs({
        authorization: `Bearer ${VALID_SECRET}`,
        "x-vercel-cron": "1",
      }),
    );

    expect(response.status).toBe(200);
    const body = await readBody(response);
    assertSuccess(body);
    expect(body).toEqual<CronAmazonIngestSuccess>({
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
    expect(call0?.pollTimeoutMs).toBe(25 * 60 * 1_000);
    expect(call0?.resumeTimedOutDataKioskQuery).toBe(true);
    expect(observeIngestRecoveryMock).toHaveBeenCalledWith({
      source: "amazon_spapi",
      window: fakeResult.window,
    });
  });

  it("returns 500 with a generic error string when the ingest helper rejects", async () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const rawMessage = "boom: sensitive upstream amazon payload";
    runMock.mockRejectedValueOnce(new Error(rawMessage));

    const response = await call(
      makeArgs({ authorization: `Bearer ${VALID_SECRET}` }),
    );

    expect(response.status).toBe(500);
    const body = await readBody(response);
    assertFailure(body);
    expect(body.error).toBe("amazon ingest failed");
    expect(body.error).not.toContain(rawMessage);
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      `[cron/amazon-ingest] failed: ${rawMessage}`,
    );
    consoleErrorSpy.mockRestore();
  });

  it("raises an operational alert when the scheduled run fails", async () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const failure = new Error("upstream refused the request");
    runMock.mockRejectedValueOnce(failure);

    await call(makeArgs({ authorization: `Bearer ${VALID_SECRET}` }));

    expect(reportIngestFailureMock).toHaveBeenCalledWith({
      source: "amazon_spapi",
      error: failure,
    });
    consoleErrorSpy.mockRestore();
  });
});
