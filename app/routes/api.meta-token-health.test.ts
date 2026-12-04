import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MetaTokenManualRotationRequiredError,
  runMetaTokenHealthCheck,
} from "~/lib/ingest/meta-token-health.server";
import { loader } from "./api.meta-token-health";
import type {
  MetaTokenHealthFailure,
  MetaTokenHealthResponse,
  MetaTokenHealthSuccess,
} from "./api.meta-token-health.types";

import {
  observeMetaTokenRecovery,
  reportMetaTokenFailure,
} from "~/lib/operational-alerts/operational-alerts.server";

vi.mock("~/lib/ingest/meta-token-health.server", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("~/lib/ingest/meta-token-health.server")
    >();
  return {
    ...actual,
    runMetaTokenHealthCheck: vi.fn(),
  };
});

vi.mock("~/lib/operational-alerts/operational-alerts.server", () => ({
  observeMetaTokenRecovery: vi.fn(),
  reportMetaTokenFailure: vi.fn(),
}));

const runMock = vi.mocked(runMetaTokenHealthCheck);
const reportMetaTokenFailureMock = vi.mocked(reportMetaTokenFailure);
const observeMetaTokenRecoveryMock = vi.mocked(observeMetaTokenRecovery);
const VALID_SECRET = "test-cron-secret";

function makeArgs(headers: Record<string, string> = {}): {
  request: Request;
} {
  return {
    request: new Request("https://example.invalid/api/meta-token-health", {
      headers,
    }),
  };
}

async function readBody(response: Response): Promise<MetaTokenHealthResponse> {
  const json: unknown = await response.json();
  if (!isHealthResponse(json)) {
    throw new Error(`unexpected response body: ${JSON.stringify(json)}`);
  }
  return json;
}

function isHealthResponse(value: unknown): value is MetaTokenHealthResponse {
  if (typeof value !== "object" || value === null) return false;
  if (!("ok" in value)) return false;
  const ok: unknown = value.ok;
  return ok === true || ok === false;
}

function assertSuccess(
  body: MetaTokenHealthResponse,
): asserts body is MetaTokenHealthSuccess {
  if (!body.ok) throw new Error("expected success body");
}

function assertFailure(
  body: MetaTokenHealthResponse,
): asserts body is MetaTokenHealthFailure {
  if (body.ok) throw new Error("expected failure body");
}

describe("api.meta-token-health loader", () => {
  const originalSecret = process.env["CRON_SECRET"];

  beforeEach(() => {
    runMock.mockReset();
    reportMetaTokenFailureMock.mockReset();
    observeMetaTokenRecoveryMock.mockReset();
    runMock.mockImplementation(async () => {
      throw new Error("runMetaTokenHealthCheck not stubbed for this test");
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

  it("returns 401 when CRON_SECRET is unset and never invokes the health check", async () => {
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

  it("returns valid token health without mutating the token", async () => {
    runMock.mockResolvedValueOnce({
      status: "valid",
      expiresAt: null,
      expiresInSeconds: null,
      scopesCount: 2,
      smokeTested: false,
    });

    const response = await loader(
      makeArgs({ authorization: `Bearer ${VALID_SECRET}` }),
    );

    expect(response.status).toBe(200);
    const body = await readBody(response);
    assertSuccess(body);
    expect(body).toEqual<MetaTokenHealthSuccess>({
      ok: true,
      status: "valid",
      expiresAt: null,
      expiresInSeconds: null,
      scopesCount: 2,
      smokeTested: false,
    });
    expect(runMock).toHaveBeenCalledWith();
    expect(observeMetaTokenRecoveryMock).toHaveBeenCalledTimes(1);
    expect(reportMetaTokenFailureMock).not.toHaveBeenCalled();
  });

  it("returns a manual-rotation status when the token is invalid", async () => {
    const consoleWarnSpy = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    runMock.mockRejectedValueOnce(new MetaTokenManualRotationRequiredError());

    const response = await loader(
      makeArgs({ authorization: `Bearer ${VALID_SECRET}` }),
    );

    expect(response.status).toBe(500);
    const body = await readBody(response);
    assertFailure(body);
    expect(body).toEqual({
      ok: false,
      status: "manual_rotation_required",
      error: "manual rotation required",
    });
    expect(consoleWarnSpy).toHaveBeenCalledWith(
      "[meta-token-health] manual rotation required: Meta access token is not valid; manual rotation is required",
    );
    expect(consoleErrorSpy).not.toHaveBeenCalled();
    consoleWarnSpy.mockRestore();
    consoleErrorSpy.mockRestore();
  });

  it("returns 500 with a generic error string when the health check rejects", async () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const rawMessage = "boom: sensitive token debug payload";
    runMock.mockRejectedValueOnce(new Error(rawMessage));

    const response = await loader(
      makeArgs({ authorization: `Bearer ${VALID_SECRET}` }),
    );

    expect(response.status).toBe(500);
    const body = await readBody(response);
    assertFailure(body);
    expect(body.error).toBe("token health check failed");
    expect(body.error).not.toContain(rawMessage);
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      `[meta-token-health] failed: ${rawMessage}`,
    );
    consoleErrorSpy.mockRestore();
  });

  it("alerts on a dead token as a manual rotation", async () => {
    const consoleWarnSpy = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);
    const failure = new MetaTokenManualRotationRequiredError();
    runMock.mockRejectedValueOnce(failure);

    await loader(makeArgs({ authorization: `Bearer ${VALID_SECRET}` }));

    expect(reportMetaTokenFailureMock).toHaveBeenCalledWith({
      error: failure,
      manualRotationRequired: true,
    });
    consoleWarnSpy.mockRestore();
  });

  it("alerts on a check that could not run without calling it a rotation", async () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const failure = new Error("graph api unreachable");
    runMock.mockRejectedValueOnce(failure);

    await loader(makeArgs({ authorization: `Bearer ${VALID_SECRET}` }));

    expect(reportMetaTokenFailureMock).toHaveBeenCalledWith({
      error: failure,
      manualRotationRequired: false,
    });
    expect(observeMetaTokenRecoveryMock).not.toHaveBeenCalled();
    consoleErrorSpy.mockRestore();
  });
});
