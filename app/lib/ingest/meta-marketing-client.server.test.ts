/**
 * Unit tests for the Meta Marketing API client.
 *
 * Uses a `fetch` stub plus a fake `MetaRuntime` so retry tests run
 * synchronously without real network or timers.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import insightsFixture from "./__fixtures__/meta-insights-sample.json";
import {
  MetaApiError,
  debugMetaAccessToken,
  fetchAdInsights,
  fetchInsights,
  resolveMetaEnv,
  resolveMetaTokenDebugEnv,
  type ResolvedMetaEnv,
  type ResolvedMetaTokenDebugEnv,
} from "./meta-marketing-client.server";
import type {
  MetaRetryEvent,
  MetaRuntime,
} from "./meta-marketing-client.types";

const TEST_ENV: ResolvedMetaEnv = {
  baseUrl: "https://graph.facebook.com",
  apiVersion: "v23.0",
  accessToken: "test-meta-access-token",
  adAccountId: "act_1234567890",
};

const TEST_TOKEN_DEBUG_ENV: ResolvedMetaTokenDebugEnv = {
  baseUrl: "https://graph.facebook.com",
  apiVersion: "v25.0",
  accessToken: "test-meta-access-token",
  appId: "test-app-id",
  appSecret: "test-app-secret",
};

function createFakeRuntime(): MetaRuntime & { sleeps: number[] } {
  const sleeps: number[] = [];
  return {
    sleeps,
    now: () => Date.now(),
    sleep: async (ms: number) => {
      sleeps.push(ms);
    },
    randomJitterMs: () => 50,
  };
}

function jsonResponse(
  body: unknown,
  status: number = 200,
  headers: Record<string, string> = {},
): Response {
  const responseHeaders: Headers = new Headers(headers);
  if (!responseHeaders.has("content-type")) {
    responseHeaders.set("content-type", "application/json");
  }
  return new Response(JSON.stringify(body), {
    status,
    headers: responseHeaders,
  });
}

function metaErrorResponse(
  status: number,
  code: number,
  message: string,
  headers: Record<string, string> = {},
): Response {
  return jsonResponse(
    { error: { code, message, type: "OAuthException" } },
    status,
    headers,
  );
}

describe("resolveMetaEnv", () => {
  const ORIGINAL_ENV: NodeJS.ProcessEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it("returns parsed env with defaults when only required vars set", () => {
    process.env = {
      ...ORIGINAL_ENV,
      META_ACCESS_TOKEN: "tok",
      META_AD_ACCOUNT_ID: "act_42",
    };
    delete process.env["META_BASE_URL"];
    delete process.env["META_API_VERSION"];
    const resolved: ResolvedMetaEnv = resolveMetaEnv();
    expect(resolved.baseUrl).toBe("https://graph.facebook.com");
    expect(resolved.apiVersion).toBe("v23.0");
    expect(resolved.accessToken).toBe("tok");
    expect(resolved.adAccountId).toBe("act_42");
  });

  it("throws when META_ACCESS_TOKEN missing", () => {
    process.env = {
      ...ORIGINAL_ENV,
      META_AD_ACCOUNT_ID: "act_42",
    };
    delete process.env["META_ACCESS_TOKEN"];
    expect(() => resolveMetaEnv()).toThrow(/Missing or invalid Meta/);
  });

  it("throws when META_AD_ACCOUNT_ID lacks 'act_' prefix", () => {
    process.env = {
      ...ORIGINAL_ENV,
      META_ACCESS_TOKEN: "tok",
      META_AD_ACCOUNT_ID: "1234567890",
    };
    expect(() => resolveMetaEnv()).toThrow(/act_/);
  });
});

describe("resolveMetaTokenDebugEnv", () => {
  const ORIGINAL_ENV: NodeJS.ProcessEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it("returns parsed refresh env with defaults when required vars are set", () => {
    process.env = {
      ...ORIGINAL_ENV,
      META_ACCESS_TOKEN: "tok",
      META_APP_ID: "app-id",
      META_APP_SECRET: "app-secret",
    };
    delete process.env["META_BASE_URL"];
    delete process.env["META_API_VERSION"];

    const resolved: ResolvedMetaTokenDebugEnv = resolveMetaTokenDebugEnv();

    expect(resolved).toEqual({
      baseUrl: "https://graph.facebook.com",
      apiVersion: "v23.0",
      accessToken: "tok",
      appId: "app-id",
      appSecret: "app-secret",
    });
  });

  it("throws when app credentials are missing", () => {
    process.env = {
      ...ORIGINAL_ENV,
      META_ACCESS_TOKEN: "tok",
    };
    delete process.env["META_APP_ID"];
    delete process.env["META_APP_SECRET"];

    expect(() => resolveMetaTokenDebugEnv()).toThrow(/META_APP_ID/);
    expect(() => resolveMetaTokenDebugEnv()).toThrow(/META_APP_SECRET/);
  });
});

describe("debugMetaAccessToken", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns a valid token debug status from the full Meta payload", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        data: {
          app_id: "test-app-id",
          application: "Growth Team Analytics",
          expires_at: 1_804_320_000,
          is_valid: true,
          issued_at: 1_799_136_000,
          scopes: ["ads_read"],
          type: "USER",
          user_id: "user-1",
        },
      }),
    );

    const result = await debugMetaAccessToken(TEST_TOKEN_DEBUG_ENV);

    expect(result).toEqual({
      appId: "test-app-id",
      application: "Growth Team Analytics",
      expiresAt: 1_804_320_000,
      isValid: true,
      issuedAt: 1_799_136_000,
      scopes: ["ads_read"],
      type: "USER",
      userId: "user-1",
    });

    const call = fetchMock.mock.calls[0];
    if (call === undefined) throw new Error("expected fetch call");
    const url: unknown = call[0];
    if (typeof url !== "string") throw new Error("expected string url");
    const parsedUrl: URL = new URL(url);
    expect(parsedUrl.pathname).toBe("/v25.0/debug_token");
    expect(parsedUrl.searchParams.get("input_token")).toBe(
      "test-meta-access-token",
    );
    expect(parsedUrl.searchParams.get("access_token")).toBe(
      "test-app-id|test-app-secret",
    );
  });

  it("returns a valid non-expiring token debug status when expires_at is 0", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        data: {
          app_id: "test-app-id",
          application: "Growth Team Analytics",
          expires_at: 0,
          is_valid: true,
          issued_at: 1_799_136_000,
          scopes: ["ads_read", "business_management"],
          type: "SYSTEM_USER",
          user_id: "user-1",
        },
      }),
    );

    const result = await debugMetaAccessToken(TEST_TOKEN_DEBUG_ENV);

    expect(result).toEqual({
      appId: "test-app-id",
      application: "Growth Team Analytics",
      expiresAt: 0,
      isValid: true,
      issuedAt: 1_799_136_000,
      scopes: ["ads_read", "business_management"],
      type: "SYSTEM_USER",
      userId: "user-1",
    });
  });

  it("returns an invalid token debug status from Meta's slim invalid payload", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        data: {
          error: {
            message: "Error validating access token: Session has expired",
          },
          is_valid: false,
          scopes: [],
        },
      }),
    );

    const result = await debugMetaAccessToken(TEST_TOKEN_DEBUG_ENV);

    expect(result).toEqual({
      appId: null,
      application: null,
      errorMessage: "Error validating access token: Session has expired",
      expiresAt: null,
      isValid: false,
      issuedAt: null,
      scopes: [],
      type: null,
      userId: null,
    });
  });
});

describe("metaRequest retry logic", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("429 with Retry-After: 5 → waits 5s + jitter, retries, succeeds on attempt 2", async () => {
    const runtime = createFakeRuntime();
    const retryEvents: MetaRetryEvent[] = [];

    fetchMock
      .mockResolvedValueOnce(
        metaErrorResponse(429, 17, "User request limit reached", {
          "retry-after": "5",
          "x-business-use-case-usage": JSON.stringify({
            "66782684": [
              {
                type: "ads_management",
                call_count: 95,
                total_cputime: 20,
                total_time: 30,
                estimated_time_to_regain_access: 7,
                ads_api_access_tier: "development_access",
              },
            ],
          }),
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ data: [] }));

    const rows = await fetchInsights(
      TEST_ENV,
      { since: "2026-05-01", until: "2026-05-01" },
      {
        onRetry: (e: MetaRetryEvent) => retryEvents.push(e),
        runtime,
      },
    );

    expect(rows).toEqual([]);
    expect(retryEvents).toHaveLength(1);
    expect(retryEvents[0]?.status).toBe(429);
    expect(retryEvents[0]?.attempt).toBe(1);
    expect(retryEvents[0]?.maxAttempts).toBe(3);
    expect(retryEvents[0]?.delayMs).toBe(5_000 + 50);
    expect(retryEvents[0]?.retryAfterHeader).toBe("5");
    expect(retryEvents[0]?.path).toBe("/v23.0/act_1234567890/insights");
    expect(retryEvents[0]?.businessUseCaseUsage?.entries).toEqual([
      {
        businessObjectId: "66782684",
        type: "ads_management",
        callCount: 95,
        totalCpuTime: 20,
        totalTime: 30,
        estimatedTimeToRegainAccess: 7,
        adsApiAccessTier: "development_access",
      },
    ]);
    expect(runtime.sleeps).toEqual([5_050]);
  });

  it("429 without Retry-After → falls back to 60s default", async () => {
    const runtime = createFakeRuntime();
    const retryEvents: MetaRetryEvent[] = [];

    fetchMock
      .mockResolvedValueOnce(metaErrorResponse(429, 17, "Throttled"))
      .mockResolvedValueOnce(jsonResponse({ data: [] }));

    await fetchInsights(
      TEST_ENV,
      { since: "2026-05-01", until: "2026-05-01" },
      {
        onRetry: (e: MetaRetryEvent) => retryEvents.push(e),
        runtime,
      },
    );

    expect(retryEvents[0]?.delayMs).toBe(60_000 + 50);
    expect(runtime.sleeps).toEqual([60_050]);
  });

  it("Retry-After: 3600 → clamped to 90s", async () => {
    const runtime = createFakeRuntime();
    const retryEvents: MetaRetryEvent[] = [];

    fetchMock
      .mockResolvedValueOnce(
        metaErrorResponse(429, 17, "Throttled", { "retry-after": "3600" }),
      )
      .mockResolvedValueOnce(jsonResponse({ data: [] }));

    await fetchInsights(
      TEST_ENV,
      { since: "2026-05-01", until: "2026-05-01" },
      {
        onRetry: (e: MetaRetryEvent) => retryEvents.push(e),
        runtime,
      },
    );

    expect(retryEvents[0]?.delayMs).toBe(90_000 + 50);
    expect(runtime.sleeps).toEqual([90_050]);
  });

  it("4 consecutive 429s → throws MetaApiError after retries exhausted", async () => {
    const runtime = createFakeRuntime();
    const retryEvents: MetaRetryEvent[] = [];

    fetchMock
      .mockResolvedValueOnce(metaErrorResponse(429, 17, "First"))
      .mockResolvedValueOnce(metaErrorResponse(429, 17, "Second"))
      .mockResolvedValueOnce(metaErrorResponse(429, 17, "Third"))
      .mockResolvedValueOnce(metaErrorResponse(429, 17, "Fourth"));

    let caughtError: unknown;
    try {
      await fetchInsights(
        TEST_ENV,
        { since: "2026-05-01", until: "2026-05-01" },
        {
          onRetry: (e: MetaRetryEvent) => retryEvents.push(e),
          runtime,
        },
      );
    } catch (error: unknown) {
      caughtError = error;
    }

    expect(caughtError).toBeInstanceOf(MetaApiError);
    if (caughtError instanceof MetaApiError) {
      expect(caughtError.status).toBe(429);
      expect(caughtError.code).toBe(17);
    }
    expect(retryEvents).toHaveLength(3);
  });

  it("503 → retry up to 2x then fail", async () => {
    const runtime = createFakeRuntime();
    const retryEvents: MetaRetryEvent[] = [];

    fetchMock
      .mockResolvedValueOnce(metaErrorResponse(503, 2, "Service unavailable"))
      .mockResolvedValueOnce(metaErrorResponse(503, 2, "Service unavailable"))
      .mockResolvedValueOnce(metaErrorResponse(503, 2, "Service unavailable"));

    await expect(
      fetchInsights(
        TEST_ENV,
        { since: "2026-05-01", until: "2026-05-01" },
        {
          onRetry: (e: MetaRetryEvent) => retryEvents.push(e),
          runtime,
        },
      ),
    ).rejects.toThrow(MetaApiError);

    expect(retryEvents).toHaveLength(2);
  });

  it("500 → retry up to 2x then fail", async () => {
    const runtime = createFakeRuntime();

    fetchMock
      .mockResolvedValueOnce(metaErrorResponse(500, 1, "Internal"))
      .mockResolvedValueOnce(metaErrorResponse(500, 1, "Internal"))
      .mockResolvedValueOnce(metaErrorResponse(500, 1, "Internal"));

    await expect(
      fetchInsights(
        TEST_ENV,
        { since: "2026-05-01", until: "2026-05-01" },
        { runtime },
      ),
    ).rejects.toThrow(MetaApiError);

    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("400 → no retry, throws immediately", async () => {
    const runtime = createFakeRuntime();
    const retryEvents: MetaRetryEvent[] = [];

    fetchMock.mockResolvedValueOnce(
      metaErrorResponse(400, 100, "Invalid parameter"),
    );

    await expect(
      fetchInsights(
        TEST_ENV,
        { since: "2026-05-01", until: "2026-05-01" },
        {
          onRetry: (e: MetaRetryEvent) => retryEvents.push(e),
          runtime,
        },
      ),
    ).rejects.toThrow(MetaApiError);

    expect(retryEvents).toHaveLength(0);
  });

  it("401 (invalid token) → no retry", async () => {
    const runtime = createFakeRuntime();
    const retryEvents: MetaRetryEvent[] = [];

    fetchMock.mockResolvedValueOnce(
      metaErrorResponse(401, 190, "Invalid OAuth access token"),
    );

    await expect(
      fetchInsights(
        TEST_ENV,
        { since: "2026-05-01", until: "2026-05-01" },
        {
          onRetry: (e: MetaRetryEvent) => retryEvents.push(e),
          runtime,
        },
      ),
    ).rejects.toThrow(MetaApiError);

    expect(retryEvents).toHaveLength(0);
  });

  it("network error (TypeError) → retries up to 2x", async () => {
    const runtime = createFakeRuntime();
    const retryEvents: MetaRetryEvent[] = [];

    fetchMock
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValueOnce(jsonResponse({ data: [] }));

    const rows = await fetchInsights(
      TEST_ENV,
      { since: "2026-05-01", until: "2026-05-01" },
      {
        onRetry: (e: MetaRetryEvent) => retryEvents.push(e),
        runtime,
      },
    );

    expect(rows).toEqual([]);
    expect(retryEvents).toHaveLength(1);
    expect(retryEvents[0]?.status).toBe("network");
    expect(retryEvents[0]?.maxAttempts).toBe(2);
  });
});

describe("fetchInsights request shape", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends the right URL, headers and query params", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ data: [] }));

    await fetchInsights(TEST_ENV, {
      since: "2026-05-01",
      until: "2026-05-07",
    });

    const call = fetchMock.mock.calls[0];
    if (call === undefined) throw new Error("expected fetch call");
    const url: unknown = call[0];
    const init: unknown = call[1];
    if (typeof url !== "string") throw new Error("expected string url");
    const parsedUrl: URL = new URL(url);
    expect(parsedUrl.origin).toBe("https://graph.facebook.com");
    expect(parsedUrl.pathname).toBe("/v23.0/act_1234567890/insights");
    expect(parsedUrl.searchParams.get("level")).toBe("campaign");
    expect(parsedUrl.searchParams.get("time_increment")).toBe("1");
    expect(parsedUrl.searchParams.get("fields")).toBe(
      "campaign_id,campaign_name,spend,impressions,clicks,date_start,account_currency",
    );
    expect(parsedUrl.searchParams.get("time_range")).toBe(
      '{"since":"2026-05-01","until":"2026-05-07"}',
    );

    if (
      typeof init !== "object" ||
      init === null ||
      !("headers" in init) ||
      !("method" in init)
    ) {
      throw new Error("expected request init");
    }
    expect(init.method).toBe("GET");
    const headers: unknown = init.headers;
    if (typeof headers !== "object" || headers === null) {
      throw new Error("expected headers object");
    }
    const headersRecord: Record<string, unknown> = { ...headers };
    expect(headersRecord["Authorization"]).toBe(
      "Bearer test-meta-access-token",
    );
  });

  it("preserves passthrough fields on rows", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(insightsFixture));

    const rows = await fetchInsights(TEST_ENV, {
      since: "2026-05-01",
      until: "2026-05-02",
    });

    expect(rows).toHaveLength(3);
    expect(rows[0]?.campaign_id).toBe("120200000000000001");
    expect(rows[0]?.spend).toBe("412.57");
    expect(rows[0]?.impressions).toBe("84210");
    expect(rows[0]?.clicks).toBe("1923");
    expect(rows[0]?.account_currency).toBe("USD");
    expect(rows[0]?.date_start).toBe("2026-05-01");
  });
});

describe("fetchAdInsights request shape", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("requests daily ad-level fields for the explicit date window", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ data: [] }));

    await fetchAdInsights(TEST_ENV, {
      since: "2026-05-01",
      until: "2026-05-07",
    });

    const call = fetchMock.mock.calls[0];
    if (call === undefined) throw new Error("expected fetch call");
    const url: unknown = call[0];
    const init: unknown = call[1];
    if (typeof url !== "string") throw new Error("expected string url");
    const parsedUrl: URL = new URL(url);
    expect(parsedUrl.origin).toBe("https://graph.facebook.com");
    expect(parsedUrl.pathname).toBe("/v23.0/act_1234567890/insights");
    expect(parsedUrl.searchParams.get("level")).toBe("ad");
    expect(parsedUrl.searchParams.get("time_increment")).toBe("1");
    expect(parsedUrl.searchParams.get("fields")).toBe(
      "ad_id,ad_name,adset_id,adset_name,campaign_id,campaign_name,spend,impressions,clicks,date_start,date_stop,account_currency",
    );
    expect(parsedUrl.searchParams.get("time_range")).toBe(
      '{"since":"2026-05-01","until":"2026-05-07"}',
    );

    if (
      typeof init !== "object" ||
      init === null ||
      !("headers" in init) ||
      !("method" in init)
    ) {
      throw new Error("expected request init");
    }
    expect(init.method).toBe("GET");
  });

  it("returns typed ad, adset, and campaign identity fields", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        data: [
          {
            ad_id: "120200000000000101",
            ad_name: "NC-10 Static 01",
            adset_id: "120200000000000201",
            adset_name: "Neck Cream - TOF - English - Meta - USA",
            campaign_id: "120200000000000001",
            campaign_name: "Neck Cream - Meta - USA - 2026-02-03",
            spend: "42.50",
            impressions: "1000",
            clicks: "87",
            date_start: "2026-05-01",
            date_stop: "2026-05-01",
            account_currency: "USD",
          },
        ],
      }),
    );

    const rows = await fetchAdInsights(TEST_ENV, {
      since: "2026-05-01",
      until: "2026-05-01",
    });

    expect(rows).toHaveLength(1);
    expect(rows[0]?.ad_id).toBe("120200000000000101");
    expect(rows[0]?.ad_name).toBe("NC-10 Static 01");
    expect(rows[0]?.adset_id).toBe("120200000000000201");
    expect(rows[0]?.adset_name).toBe("Neck Cream - TOF - English - Meta - USA");
    expect(rows[0]?.campaign_id).toBe("120200000000000001");
    expect(rows[0]?.campaign_name).toBe("Neck Cream - Meta - USA - 2026-02-03");
    expect(rows[0]?.spend).toBe("42.50");
    expect(rows[0]?.impressions).toBe("1000");
    expect(rows[0]?.clicks).toBe("87");
    expect(rows[0]?.date_start).toBe("2026-05-01");
    expect(rows[0]?.date_stop).toBe("2026-05-01");
    expect(rows[0]?.account_currency).toBe("USD");
  });

  it("preserves mocked export-style Website URL passthrough fields on ad rows", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        data: [
          {
            ad_id: "120200000000000101",
            ad_name: "NC-10 Static 01",
            adset_id: "120200000000000201",
            adset_name: "Neck Cream - TOF - English - Meta - USA",
            campaign_id: "120200000000000001",
            campaign_name: "Neck Cream - Meta - USA - 2026-02-03",
            spend: "42.50",
            impressions: "1000",
            clicks: "87",
            date_start: "2026-05-21",
            date_stop: "2026-05-21",
            account_currency: "USD",
            website_url: "https://amazon.beautyco.example/nc10",
          },
        ],
      }),
    );

    const rows = await fetchAdInsights(TEST_ENV, {
      since: "2026-05-21",
      until: "2026-05-21",
    });

    expect(rows[0]?.["website_url"]).toBe("https://amazon.beautyco.example/nc10");
  });
});

describe("fetchInsights pagination", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("terminates when paging.next is absent (single page)", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        data: [
          {
            campaign_id: "1",
            campaign_name: "X",
            spend: "1.00",
            impressions: "10",
            clicks: "1",
            date_start: "2026-05-01",
            account_currency: "USD",
          },
        ],
      }),
    );

    const rows = await fetchInsights(TEST_ENV, {
      since: "2026-05-01",
      until: "2026-05-01",
    });

    expect(rows).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("follows paging.next URL verbatim until absent", async () => {
    const nextUrl =
      "https://graph.facebook.com/v23.0/act_1234567890/insights?after=cursor2";
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({
          data: [
            {
              campaign_id: "1",
              campaign_name: "A",
              spend: "1",
              date_start: "2026-05-01",
              account_currency: "USD",
            },
          ],
          paging: { next: nextUrl },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          data: [
            {
              campaign_id: "2",
              campaign_name: "B",
              spend: "2",
              date_start: "2026-05-02",
              account_currency: "USD",
            },
          ],
        }),
      );

    const rows = await fetchInsights(TEST_ENV, {
      since: "2026-05-01",
      until: "2026-05-02",
    });

    expect(rows.map((r) => r.campaign_id)).toEqual(["1", "2"]);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const secondCall = fetchMock.mock.calls[1];
    if (secondCall === undefined) throw new Error("expected second call");
    const secondUrl: unknown = secondCall[0];
    if (typeof secondUrl !== "string") throw new Error("expected string url");
    // paging.next is followed verbatim — should NOT have our base query
    // re-applied on top of it.
    expect(secondUrl).toBe(nextUrl);
  });
});
