import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fetchDailySummaryWindow } from "~/lib/agent-tools/daily-summary.server";
import {
  SPEND_RECONCILIATION_SCOPE,
  SPEND_RECONCILIATION_SCOPE_LABEL,
} from "~/lib/attribution/daily-spend-reconciliation";
import { loader } from "./api.agent-tools.daily-summary";

vi.mock("~/lib/agent-tools/daily-summary.server", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("~/lib/agent-tools/daily-summary.server")
    >();
  return { ...actual, fetchDailySummaryWindow: vi.fn() };
});

const fetchMock = vi.mocked(fetchDailySummaryWindow);
const VALID_TOKEN = "managed-token";

function makeArgs(url: string, token?: string): { request: Request } {
  return {
    request: new Request(url, {
      headers: token === undefined ? {} : { authorization: `Bearer ${token}` },
    }),
  };
}

describe("api.agent-tools.daily-summary loader", () => {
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

  it("returns 400 for a missing or invalid date range without querying", async () => {
    const response = await loader(
      makeArgs(
        "https://example.invalid/api/agent-tools/daily-summary",
        VALID_TOKEN,
      ),
    );

    expect(response.status).toBe(400);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns the summary window in the success envelope", async () => {
    const window = {
      since: "2026-07-01",
      until: "2026-07-07",
      currency: "USD" as const,
      spendScope: {
        label: SPEND_RECONCILIATION_SCOPE_LABEL,
        pairs: SPEND_RECONCILIATION_SCOPE,
      },
      days: [],
      totals: {
        totalAdSpend: null,
        totalAmazonRevenue: null,
        amazonRevenueWithResolvedSpend: null,
        contributionMargin: null,
        mer: null,
        spendCoveredDays: 0,
      },
    };
    fetchMock.mockResolvedValueOnce(window);

    const response = await loader(
      makeArgs(
        "https://example.invalid/api/agent-tools/daily-summary?since=2026-07-01&until=2026-07-07",
        VALID_TOKEN,
      ),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ success: true, data: window });
    expect(fetchMock).toHaveBeenCalledWith({
      since: "2026-07-01",
      until: "2026-07-07",
      days: 7,
    });
  });

  it("returns a sanitized 500 when the query fails", async () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    fetchMock.mockRejectedValueOnce(new Error("connection string leaked"));

    const response = await loader(
      makeArgs(
        "https://example.invalid/api/agent-tools/daily-summary?since=2026-07-01&until=2026-07-07",
        VALID_TOKEN,
      ),
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      success: false,
      error: "daily summary lookup failed",
    });
    consoleErrorSpy.mockRestore();
  });
});
