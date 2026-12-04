import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fetchIngestHealthReport } from "~/lib/agent-tools/ingest-health.server";
import { loader } from "./api.agent-tools.ingest-health";

vi.mock("~/lib/agent-tools/ingest-health.server", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("~/lib/agent-tools/ingest-health.server")
    >();
  return { ...actual, fetchIngestHealthReport: vi.fn() };
});

const fetchMock = vi.mocked(fetchIngestHealthReport);
const VALID_TOKEN = "managed-token";

const EMPTY_REPORT = {
  lookbackDays: 7,
  latestRunsBySource: [],
  problemRuns: [],
  attributionProducts: {
    status: "missing" as const,
    latestRunStatus: null,
    lastSuccessAt: null,
    sourceAsOf: null,
    requestedRange: null,
    observedRange: null,
    recordedRowsWritten: 0,
    rowCount: 0,
    advertiserCount: 0,
    campaignCount: 0,
  },
  metaToken: { status: "valid" as const, expiresInSeconds: null },
  metaUrlSpendCoverage: { asOf: null, byMatchStatus: [] },
};

function makeArgs(url: string, token?: string): { request: Request } {
  return {
    request: new Request(url, {
      headers: token === undefined ? {} : { authorization: `Bearer ${token}` },
    }),
  };
}

describe("api.agent-tools.ingest-health loader", () => {
  const savedToken = process.env["AGENT_TOOLS_TOKEN_MANAGED"];

  beforeEach(() => {
    fetchMock.mockReset();
    process.env["AGENT_TOOLS_TOKEN_MANAGED"] = VALID_TOKEN;
  });

  afterEach(() => {
    if (savedToken === undefined) {
      delete process.env["AGENT_TOOLS_TOKEN_MANAGED"];
    } else {
      process.env["AGENT_TOOLS_TOKEN_MANAGED"] = savedToken;
    }
  });

  it("defaults the lookback to 7 days", async () => {
    fetchMock.mockResolvedValueOnce(EMPTY_REPORT);

    const response = await loader(
      makeArgs(
        "https://example.invalid/api/agent-tools/ingest-health",
        VALID_TOKEN,
      ),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await response.json()).toEqual({
      success: true,
      data: EMPTY_REPORT,
    });
    expect(fetchMock).toHaveBeenCalledWith(7);
  });

  it("accepts an explicit lookback within the bound", async () => {
    fetchMock.mockResolvedValueOnce({ ...EMPTY_REPORT, lookbackDays: 30 });

    await loader(
      makeArgs(
        "https://example.invalid/api/agent-tools/ingest-health?days=30",
        VALID_TOKEN,
      ),
    );

    expect(fetchMock).toHaveBeenCalledWith(30);
  });

  it.each(["0", "31", "2.5", "abc", "1e1"])(
    "returns 400 for days=%s",
    async (days: string) => {
      const response = await loader(
        makeArgs(
          `https://example.invalid/api/agent-tools/ingest-health?days=${days}`,
          VALID_TOKEN,
        ),
      );

      expect(response.status).toBe(400);
      expect(response.headers.get("Cache-Control")).toBe("private, no-store");
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("returns a sanitized 500 when the report fails", async () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    fetchMock.mockRejectedValueOnce(new Error("sensitive detail"));

    const response = await loader(
      makeArgs(
        "https://example.invalid/api/agent-tools/ingest-health",
        VALID_TOKEN,
      ),
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      success: false,
      error: "ingest health lookup failed",
    });
    consoleErrorSpy.mockRestore();
  });
});
