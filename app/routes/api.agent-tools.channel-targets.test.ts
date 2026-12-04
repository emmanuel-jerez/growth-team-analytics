import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fetchChannelTargetsLookup } from "~/lib/agent-tools/channel-targets.server";
import { validateSlugFilters } from "~/lib/agent-tools/slug-filters.server";
import { loader } from "./api.agent-tools.channel-targets";

vi.mock("~/lib/agent-tools/slug-filters.server", () => ({
  validateSlugFilters: vi.fn(),
}));

vi.mock("~/lib/agent-tools/channel-targets.server", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("~/lib/agent-tools/channel-targets.server")
    >();
  return { ...actual, fetchChannelTargetsLookup: vi.fn() };
});

const fetchMock = vi.mocked(fetchChannelTargetsLookup);
const validateMock = vi.mocked(validateSlugFilters);
const VALID_TOKEN = "managed-token";

function makeArgs(url: string, token?: string): { request: Request } {
  return {
    request: new Request(url, {
      headers: token === undefined ? {} : { authorization: `Bearer ${token}` },
    }),
  };
}

describe("api.agent-tools.channel-targets loader", () => {
  const savedToken = process.env["AGENT_TOOLS_TOKEN_MANAGED"];

  beforeEach(() => {
    fetchMock.mockReset();
    validateMock.mockReset();
    validateMock.mockResolvedValue({ ok: true });
    process.env["AGENT_TOOLS_TOKEN_MANAGED"] = VALID_TOKEN;
  });

  afterEach(() => {
    if (savedToken === undefined) {
      delete process.env["AGENT_TOOLS_TOKEN_MANAGED"];
    } else {
      process.env["AGENT_TOOLS_TOKEN_MANAGED"] = savedToken;
    }
  });

  it("returns 400 for an invalid date", async () => {
    const response = await loader(
      makeArgs(
        "https://example.invalid/api/agent-tools/channel-targets?date=07/14/2026",
        VALID_TOKEN,
      ),
    );

    expect(response.status).toBe(400);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns 400 when product is given without channel and country", async () => {
    const response = await loader(
      makeArgs(
        "https://example.invalid/api/agent-tools/channel-targets?product=neck_cream",
        VALID_TOKEN,
      ),
    );

    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("passes filters and an explicit date through to the lookup", async () => {
    const lookup = { asOfDate: "2026-07-01", targets: [], resolved: null };
    fetchMock.mockResolvedValueOnce(lookup);

    const response = await loader(
      makeArgs(
        "https://example.invalid/api/agent-tools/channel-targets?channel=meta&country=USA&product=neck_cream&date=2026-07-01",
        VALID_TOKEN,
      ),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ success: true, data: lookup });
    expect(fetchMock).toHaveBeenCalledWith("2026-07-01", {
      channelSlug: "meta",
      countryCode: "USA",
      productSlug: "neck_cream",
    });
  });

  it("defaults the as-of date to today (UTC)", async () => {
    fetchMock.mockResolvedValueOnce({
      asOfDate: "x",
      targets: [],
      resolved: null,
    });

    await loader(
      makeArgs(
        "https://example.invalid/api/agent-tools/channel-targets",
        VALID_TOKEN,
      ),
    );

    const asOfDate: unknown = fetchMock.mock.calls[0]?.[0];
    expect(asOfDate).toBe(new Date().toISOString().slice(0, 10));
  });

  it("returns 400 with the validator's message for an unknown slug", async () => {
    validateMock.mockResolvedValueOnce({
      ok: false,
      error: 'unknown channel "facebook"; valid values: meta, tiktok',
    });

    const response = await loader(
      makeArgs(
        "https://example.invalid/api/agent-tools/channel-targets?channel=facebook",
        VALID_TOKEN,
      ),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      success: false,
      error: 'unknown channel "facebook"; valid values: meta, tiktok',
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
        "https://example.invalid/api/agent-tools/channel-targets",
        VALID_TOKEN,
      ),
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      success: false,
      error: "channel targets lookup failed",
    });
    consoleErrorSpy.mockRestore();
  });
});
