import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { runAttributionProductsIngestWithDefaults } from "~/lib/ingest/attribution-products-ingest.server";
import type { RunAttributionProductsIngestResult } from "~/lib/ingest/attribution-products.types";
import { loader } from "./api.cron.attribution-products-ingest";
import type {
  CronAttributionProductsIngestFailure,
  CronAttributionProductsIngestResponse,
  CronAttributionProductsIngestSuccess,
} from "./api.cron.attribution-products-ingest.types";

import {
  observeIngestRecovery,
  reportIngestFailure,
} from "~/lib/operational-alerts/operational-alerts.server";

vi.mock("~/lib/ingest/attribution-products-ingest.server", () => ({
  runAttributionProductsIngestWithDefaults: vi.fn(),
}));

vi.mock("~/lib/operational-alerts/operational-alerts.server", () => ({
  observeIngestRecovery: vi.fn(),
  reportIngestFailure: vi.fn(),
}));

const runMock = vi.mocked(runAttributionProductsIngestWithDefaults);
const reportIngestFailureMock = vi.mocked(reportIngestFailure);
const observeIngestRecoveryMock = vi.mocked(observeIngestRecovery);
const VALID_SECRET = "test-cron-secret";

function makeArgs(headers: Record<string, string> = {}): {
  request: Request;
} {
  return {
    request: new Request(
      "https://example.invalid/api/cron/attribution-products-ingest",
      { headers },
    ),
  };
}

async function readBody(
  response: Response,
): Promise<CronAttributionProductsIngestResponse> {
  const value: unknown = await response.json();
  if (!isCronResponse(value)) {
    throw new Error(`unexpected response body: ${JSON.stringify(value)}`);
  }
  return value;
}

function isCronResponse(
  value: unknown,
): value is CronAttributionProductsIngestResponse {
  return (
    typeof value === "object" &&
    value !== null &&
    "ok" in value &&
    (value.ok === true || value.ok === false)
  );
}

function assertSuccess(
  body: CronAttributionProductsIngestResponse,
): asserts body is CronAttributionProductsIngestSuccess {
  if (!body.ok) throw new Error(`expected success body, got ${body.error}`);
}

function assertFailure(
  body: CronAttributionProductsIngestResponse,
): asserts body is CronAttributionProductsIngestFailure {
  if (body.ok) throw new Error("expected failure body");
}

describe("api.cron.attribution-products-ingest loader", () => {
  const originalSecret = process.env["CRON_SECRET"];

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-30T16:00:00.000Z"));
    runMock.mockReset();
    reportIngestFailureMock.mockReset();
    observeIngestRecoveryMock.mockReset();
    runMock.mockImplementation(async () => {
      throw new Error(
        "runAttributionProductsIngestWithDefaults not stubbed for this test",
      );
    });
    process.env["CRON_SECRET"] = VALID_SECRET;
  });

  afterEach(() => {
    vi.useRealTimers();
    if (originalSecret === undefined) {
      delete process.env["CRON_SECRET"];
    } else {
      process.env["CRON_SECRET"] = originalSecret;
    }
  });

  it("fails closed when CRON_SECRET is unset", async () => {
    delete process.env["CRON_SECRET"];

    const response = await loader(
      makeArgs({ authorization: `Bearer ${VALID_SECRET}` }),
    );
    const body = await readBody(response);

    expect(response.status).toBe(401);
    assertFailure(body);
    expect(body.error).toBe("CRON_SECRET not configured");
    expect(runMock).not.toHaveBeenCalled();
  });

  it("rejects a missing or incorrect bearer token", async () => {
    for (const headers of [{}, { authorization: "Bearer wrong-token" }]) {
      const response = await loader(makeArgs(headers));
      const body = await readBody(response);
      expect(response.status).toBe(401);
      assertFailure(body);
      expect(body.error).toBe("unauthorized");
    }
    expect(runMock).not.toHaveBeenCalled();
  });

  it("delegates an authorized run with a finite 30-day restatement", async () => {
    const fakeResult: RunAttributionProductsIngestResult = {
      ingestRunId: "00000000-0000-0000-0000-0000000000aa",
      status: "succeeded",
      rowsWritten: 400,
      duplicatesCollapsed: 2,
      window: { since: "2026-06-30", until: "2026-07-29" },
    };
    runMock.mockResolvedValueOnce(fakeResult);

    const response = await loader(
      makeArgs({
        authorization: `Bearer ${VALID_SECRET}`,
        "x-vercel-cron": "1",
      }),
    );
    const body = await readBody(response);

    expect(response.status).toBe(200);
    assertSuccess(body);
    expect(body).toEqual({
      ok: true,
      ingestRunId: fakeResult.ingestRunId,
      rowsWritten: 400,
      duplicatesCollapsed: 2,
      window: { since: "2026-06-30", until: "2026-07-29" },
    });
    expect(runMock).toHaveBeenCalledWith(
      expect.objectContaining({
        unattended: true,
        isTty: false,
        explicitWindow: { since: "2026-06-30", until: "2026-07-29" },
      }),
    );
    expect(observeIngestRecoveryMock).toHaveBeenCalledWith({
      source: "amazon_attribution_products",
      window: fakeResult.window,
    });
  });

  it("returns a sanitized 500 for upstream timeouts or errors", async () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const rawMessage = "timeout with authenticated upstream detail";
    runMock.mockRejectedValueOnce(new Error(rawMessage));

    const response = await loader(
      makeArgs({ authorization: `Bearer ${VALID_SECRET}` }),
    );
    const body = await readBody(response);

    expect(response.status).toBe(500);
    assertFailure(body);
    expect(body.error).toBe("attribution products ingest failed");
    expect(body.error).not.toContain(rawMessage);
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
      source: "amazon_attribution_products",
      error: failure,
    });
    consoleErrorSpy.mockRestore();
  });
});
