import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fetchAttributionGridSlice } from "~/lib/agent-tools/attribution-grid.server";
import { validateSlugFilters } from "~/lib/agent-tools/slug-filters.server";
import { loader } from "./api.agent-tools.attribution-grid";

vi.mock("~/lib/agent-tools/slug-filters.server", () => ({
  validateSlugFilters: vi.fn(),
}));

vi.mock("~/lib/agent-tools/attribution-grid.server", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("~/lib/agent-tools/attribution-grid.server")
    >();
  return { ...actual, fetchAttributionGridSlice: vi.fn() };
});

const fetchMock = vi.mocked(fetchAttributionGridSlice);
const validateMock = vi.mocked(validateSlugFilters);
const VALID_TOKEN = "slack-token";

function makeArgs(url: string, token?: string): { request: Request } {
  return {
    request: new Request(url, {
      headers: token === undefined ? {} : { authorization: `Bearer ${token}` },
    }),
  };
}

describe("api.agent-tools.attribution-grid loader", () => {
  const savedToken = process.env["AGENT_TOOLS_TOKEN_SLACK"];

  beforeEach(() => {
    fetchMock.mockReset();
    validateMock.mockReset();
    validateMock.mockResolvedValue({ ok: true });
    process.env["AGENT_TOOLS_TOKEN_SLACK"] = VALID_TOKEN;
  });

  afterEach(() => {
    if (savedToken === undefined) {
      delete process.env["AGENT_TOOLS_TOKEN_SLACK"];
    } else {
      process.env["AGENT_TOOLS_TOKEN_SLACK"] = savedToken;
    }
  });

  it("returns 400 when the date range is invalid", async () => {
    const response = await loader(
      makeArgs(
        "https://example.invalid/api/agent-tools/attribution-grid?since=2026-07-09&until=2026-07-01",
        VALID_TOKEN,
      ),
    );

    expect(response.status).toBe(400);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("passes optional cell filters through and returns the slice", async () => {
    const slice = {
      since: "2026-07-01",
      until: "2026-07-07",
      currency: "USD" as const,
      cells: [],
      truncated: false,
    };
    fetchMock.mockResolvedValueOnce(slice);

    const response = await loader(
      makeArgs(
        "https://example.invalid/api/agent-tools/attribution-grid?since=2026-07-01&until=2026-07-07&channel=meta&country=USA",
        VALID_TOKEN,
      ),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ success: true, data: slice });
    expect(fetchMock).toHaveBeenCalledWith(
      { since: "2026-07-01", until: "2026-07-07", days: 7 },
      { channelSlug: "meta", countryCode: "USA", productSlug: undefined },
    );
  });

  it("returns 400 with the validator's message for an unknown slug", async () => {
    validateMock.mockResolvedValueOnce({
      ok: false,
      error: 'unknown country "CANADA"; valid values: CAN, USA',
    });

    const response = await loader(
      makeArgs(
        "https://example.invalid/api/agent-tools/attribution-grid?since=2026-07-01&until=2026-07-07&country=CANADA",
        VALID_TOKEN,
      ),
    );

    expect(response.status).toBe(400);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await response.json()).toEqual({
      success: false,
      error: 'unknown country "CANADA"; valid values: CAN, USA',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns a sanitized 500 when the query fails", async () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    fetchMock.mockRejectedValueOnce(new Error("sensitive detail"));

    const response = await loader(
      makeArgs(
        "https://example.invalid/api/agent-tools/attribution-grid?since=2026-07-01&until=2026-07-07",
        VALID_TOKEN,
      ),
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      success: false,
      error: "attribution grid lookup failed",
    });
    consoleErrorSpy.mockRestore();
  });
});
