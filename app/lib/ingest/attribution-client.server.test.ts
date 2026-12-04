/**
 * Unit tests for the Attribution API client.
 *
 * Uses a `fetch` stub plus a fake `AttributionRuntime` so retry tests
 * run synchronously without real network or timers. The LWA token is
 * cached after the first exchange, so retries reuse the same token —
 * only one LWA mock is needed per test.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AttributionApiError,
  US_PROFILE_ID,
  __resetAttributionTokenCacheForTests,
  fetchAttributionAdvertisers,
  fetchAttributionReport,
  type ResolvedAttributionEnv,
} from "./attribution-client.server";
import type {
  AttributionRetryEvent,
  AttributionRuntime,
} from "./attribution-client.types";

const TEST_ENV: ResolvedAttributionEnv = {
  baseUrl: "https://advertising-api.amazon.com",
  clientId: "test-ads-client-id",
  clientSecret: "test-ads-client-secret",
  refreshToken: "test-ads-refresh-token",
  profileId: US_PROFILE_ID,
};

function createFakeRuntime(): AttributionRuntime & { sleeps: number[] } {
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

function lwaTokenResponse(): Response {
  return jsonResponse({
    access_token: "test-ads-access-token",
    token_type: "bearer",
    expires_in: 3600,
  });
}

function attributionErrorResponse(
  status: number,
  code: string,
  message: string,
  headers: Record<string, string> = {},
): Response {
  return jsonResponse({ code, message }, status, headers);
}

describe("attributionRequest retry logic", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    __resetAttributionTokenCacheForTests();
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("429 with Retry-After: 5 → waits 5s + jitter, retries, succeeds on attempt 2", async () => {
    const runtime = createFakeRuntime();
    const retryEvents: AttributionRetryEvent[] = [];

    fetchMock
      .mockResolvedValueOnce(lwaTokenResponse())
      .mockResolvedValueOnce(
        attributionErrorResponse(429, "TooManyRequests", "Throttled", {
          "retry-after": "5",
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ advertisers: [] }));

    const result = await fetchAttributionAdvertisers(TEST_ENV, {
      onRetry: (e: AttributionRetryEvent) => retryEvents.push(e),
      runtime,
    });

    expect(result).toEqual([]);
    expect(retryEvents).toHaveLength(1);
    expect(retryEvents[0]?.status).toBe(429);
    expect(retryEvents[0]?.attempt).toBe(1);
    expect(retryEvents[0]?.maxAttempts).toBe(3);
    expect(retryEvents[0]?.delayMs).toBe(5_000 + 50);
    expect(retryEvents[0]?.retryAfterHeader).toBe("5");
    expect(retryEvents[0]?.path).toBe("/attribution/advertisers");
    expect(runtime.sleeps).toEqual([5_050]);
  });

  it("429 without Retry-After → falls back to 60s default", async () => {
    const runtime = createFakeRuntime();
    const retryEvents: AttributionRetryEvent[] = [];

    fetchMock
      .mockResolvedValueOnce(lwaTokenResponse())
      .mockResolvedValueOnce(
        attributionErrorResponse(429, "TooManyRequests", "Throttled"),
      )
      .mockResolvedValueOnce(jsonResponse({ advertisers: [] }));

    await fetchAttributionAdvertisers(TEST_ENV, {
      onRetry: (e: AttributionRetryEvent) => retryEvents.push(e),
      runtime,
    });

    expect(retryEvents[0]?.delayMs).toBe(60_000 + 50);
    expect(runtime.sleeps).toEqual([60_050]);
  });

  it("Retry-After: 3600 → clamped to 90s", async () => {
    const runtime = createFakeRuntime();
    const retryEvents: AttributionRetryEvent[] = [];

    fetchMock
      .mockResolvedValueOnce(lwaTokenResponse())
      .mockResolvedValueOnce(
        attributionErrorResponse(429, "TooManyRequests", "Throttled", {
          "retry-after": "3600",
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ advertisers: [] }));

    await fetchAttributionAdvertisers(TEST_ENV, {
      onRetry: (e: AttributionRetryEvent) => retryEvents.push(e),
      runtime,
    });

    expect(retryEvents[0]?.delayMs).toBe(90_000 + 50);
    expect(runtime.sleeps).toEqual([90_050]);
  });

  it("3 consecutive 429s → throws AttributionApiError after retries exhausted", async () => {
    const runtime = createFakeRuntime();
    const retryEvents: AttributionRetryEvent[] = [];

    // 1 LWA + 4 Attribution attempts (initial + 3 retries)
    fetchMock
      .mockResolvedValueOnce(lwaTokenResponse())
      .mockResolvedValueOnce(
        attributionErrorResponse(429, "TooManyRequests", "First"),
      )
      .mockResolvedValueOnce(
        attributionErrorResponse(429, "TooManyRequests", "Second"),
      )
      .mockResolvedValueOnce(
        attributionErrorResponse(429, "TooManyRequests", "Third"),
      )
      .mockResolvedValueOnce(
        attributionErrorResponse(429, "TooManyRequests", "Fourth"),
      );

    let caughtError: unknown;
    try {
      await fetchAttributionAdvertisers(TEST_ENV, {
        onRetry: (e: AttributionRetryEvent) => retryEvents.push(e),
        runtime,
      });
    } catch (error: unknown) {
      caughtError = error;
    }

    expect(caughtError).toBeInstanceOf(AttributionApiError);
    if (caughtError instanceof AttributionApiError) {
      expect(caughtError.status).toBe(429);
      expect(caughtError.code).toBe("TooManyRequests");
    }
    expect(retryEvents).toHaveLength(3);
  });

  it("503 → retry up to 2x then fail", async () => {
    const runtime = createFakeRuntime();
    const retryEvents: AttributionRetryEvent[] = [];

    fetchMock
      .mockResolvedValueOnce(lwaTokenResponse())
      .mockResolvedValueOnce(
        attributionErrorResponse(503, "ServiceUnavailable", "Down"),
      )
      .mockResolvedValueOnce(
        attributionErrorResponse(503, "ServiceUnavailable", "Down"),
      )
      .mockResolvedValueOnce(
        attributionErrorResponse(503, "ServiceUnavailable", "Down"),
      );

    await expect(
      fetchAttributionAdvertisers(TEST_ENV, {
        onRetry: (e: AttributionRetryEvent) => retryEvents.push(e),
        runtime,
      }),
    ).rejects.toThrow(AttributionApiError);

    expect(retryEvents).toHaveLength(2);
  });

  it("500 ServerError (transient) → retry up to 2x then fail", async () => {
    const runtime = createFakeRuntime();

    fetchMock
      .mockResolvedValueOnce(lwaTokenResponse())
      .mockResolvedValueOnce(
        attributionErrorResponse(500, "ServerError", "Internal"),
      )
      .mockResolvedValueOnce(
        attributionErrorResponse(500, "ServerError", "Internal"),
      )
      .mockResolvedValueOnce(
        attributionErrorResponse(500, "ServerError", "Internal"),
      );

    await expect(
      fetchAttributionAdvertisers(TEST_ENV, { runtime }),
    ).rejects.toThrow(AttributionApiError);

    // 1 LWA + 3 Attribution = 4 fetch calls
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("403 → no retry, throws immediately", async () => {
    const runtime = createFakeRuntime();
    const retryEvents: AttributionRetryEvent[] = [];

    fetchMock
      .mockResolvedValueOnce(lwaTokenResponse())
      .mockResolvedValueOnce(
        attributionErrorResponse(403, "Unauthorized", "Forbidden"),
      );

    await expect(
      fetchAttributionAdvertisers(TEST_ENV, {
        onRetry: (e: AttributionRetryEvent) => retryEvents.push(e),
        runtime,
      }),
    ).rejects.toThrow(AttributionApiError);

    expect(retryEvents).toHaveLength(0);
  });

  it("400 → no retry", async () => {
    const runtime = createFakeRuntime();
    const retryEvents: AttributionRetryEvent[] = [];

    fetchMock
      .mockResolvedValueOnce(lwaTokenResponse())
      .mockResolvedValueOnce(
        attributionErrorResponse(400, "InvalidInput", "Bad"),
      );

    await expect(
      fetchAttributionAdvertisers(TEST_ENV, {
        onRetry: (e: AttributionRetryEvent) => retryEvents.push(e),
        runtime,
      }),
    ).rejects.toThrow(AttributionApiError);

    expect(retryEvents).toHaveLength(0);
  });

  it("network error (TypeError) → retries up to 2x", async () => {
    const runtime = createFakeRuntime();
    const retryEvents: AttributionRetryEvent[] = [];

    fetchMock
      .mockResolvedValueOnce(lwaTokenResponse())
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValueOnce(jsonResponse({ advertisers: [] }));

    const result = await fetchAttributionAdvertisers(TEST_ENV, {
      onRetry: (e: AttributionRetryEvent) => retryEvents.push(e),
      runtime,
    });

    expect(result).toEqual([]);
    expect(retryEvents).toHaveLength(1);
    expect(retryEvents[0]?.status).toBe("network");
    expect(retryEvents[0]?.maxAttempts).toBe(2);
  });

  it("accepts the current advertiser response when name is omitted", async () => {
    fetchMock
      .mockResolvedValueOnce(lwaTokenResponse())
      .mockResolvedValueOnce(
        jsonResponse({ advertisers: [{ advertiserId: "advertiser-1" }] }),
      );

    await expect(fetchAttributionAdvertisers(TEST_ENV)).resolves.toEqual([
      { advertiserId: "advertiser-1" },
    ]);
  });
});

describe("fetchAttributionReport pagination", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    __resetAttributionTokenCacheForTests();
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("terminates on missing cursorId (single-page response)", async () => {
    fetchMock.mockResolvedValueOnce(lwaTokenResponse()).mockResolvedValueOnce(
      jsonResponse({
        reports: [
          { date: "20260417", campaignId: "BELLYCREAM_META_USA_20260203" },
          { date: "20260418", campaignId: "BELLYCREAM_META_USA_20260203" },
        ],
        size: 2,
      }),
    );

    const rows = await fetchAttributionReport(TEST_ENV, {
      reportType: "PERFORMANCE",
      groupBy: "ADGROUP",
      startDate: "20260401",
      endDate: "20260430",
      metrics: "Click-throughs,attributedSales14d",
    });

    expect(rows).toHaveLength(2);
    expect(rows[0]?.campaignId).toBe("BELLYCREAM_META_USA_20260203");
    expect(fetchMock).toHaveBeenCalledTimes(2); // 1 LWA + 1 report
  });

  it("terminates on empty cursorId string", async () => {
    fetchMock.mockResolvedValueOnce(lwaTokenResponse()).mockResolvedValueOnce(
      jsonResponse({
        reports: [{ date: "20260417", campaignId: "X" }],
        size: 1,
        cursorId: "",
      }),
    );

    const rows = await fetchAttributionReport(TEST_ENV, {
      reportType: "PERFORMANCE",
      groupBy: "ADGROUP",
      startDate: "20260401",
      endDate: "20260430",
      metrics: "Click-throughs",
    });

    expect(rows).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("paginates: follows cursorId until empty, accumulates rows across pages", async () => {
    fetchMock
      .mockResolvedValueOnce(lwaTokenResponse())
      .mockResolvedValueOnce(
        jsonResponse({
          reports: [{ date: "20260401", campaignId: "A" }],
          size: 1,
          cursorId: "cursor-page-2",
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          reports: [{ date: "20260402", campaignId: "B" }],
          size: 1,
          cursorId: "cursor-page-3",
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          reports: [{ date: "20260403", campaignId: "C" }],
          size: 1,
          cursorId: "",
        }),
      );

    const rows = await fetchAttributionReport(TEST_ENV, {
      reportType: "PERFORMANCE",
      groupBy: "ADGROUP",
      startDate: "20260401",
      endDate: "20260430",
      metrics: "Click-throughs",
    });

    expect(rows.map((r) => r.campaignId)).toEqual(["A", "B", "C"]);
    expect(fetchMock).toHaveBeenCalledTimes(4); // 1 LWA + 3 pages
  });

  it("fails closed when pagination repeats a cursor", async () => {
    fetchMock
      .mockResolvedValueOnce(lwaTokenResponse())
      .mockResolvedValueOnce(
        jsonResponse({
          reports: [{ date: "20260401", campaignId: "A" }],
          cursorId: "repeated-cursor",
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          reports: [{ date: "20260402", campaignId: "B" }],
          cursorId: "repeated-cursor",
        }),
      );

    await expect(
      fetchAttributionReport(TEST_ENV, {
        reportType: "PRODUCTS",
        startDate: "20260401",
        endDate: "20260430",
        metrics: "attributedSales14d",
      }),
    ).rejects.toThrow(/repeated cursorId/);
  });

  it("sends the right request headers and body", async () => {
    fetchMock
      .mockResolvedValueOnce(lwaTokenResponse())
      .mockResolvedValueOnce(jsonResponse({ reports: [], size: 0 }));

    await fetchAttributionReport(TEST_ENV, {
      reportType: "PERFORMANCE",
      groupBy: "ADGROUP",
      startDate: "20260401",
      endDate: "20260430",
      metrics: "Click-throughs,attributedSales14d",
      advertiserIds: "593854868485927241",
    });

    const reportCall = fetchMock.mock.calls[1];
    if (reportCall === undefined) throw new Error("expected report call");
    const url: unknown = reportCall[0];
    const init: unknown = reportCall[1];
    expect(url).toBe("https://advertising-api.amazon.com/attribution/report");
    if (
      typeof init !== "object" ||
      init === null ||
      !("headers" in init) ||
      !("body" in init)
    ) {
      throw new Error("expected request init");
    }
    const headers: unknown = init.headers;
    const body: unknown = init.body;
    if (typeof headers !== "object" || headers === null) {
      throw new Error("expected headers object");
    }
    if (typeof body !== "string") {
      throw new Error("expected string body");
    }
    const headersRecord: Record<string, unknown> = { ...headers };
    expect(headersRecord["Amazon-Advertising-API-ClientId"]).toBe(
      TEST_ENV.clientId,
    );
    expect(headersRecord["Amazon-Advertising-API-Scope"]).toBe(US_PROFILE_ID);
    expect(headersRecord["Authorization"]).toBe("Bearer test-ads-access-token");
    const parsedBody: unknown = JSON.parse(body);
    expect(parsedBody).toEqual({
      reportType: "PERFORMANCE",
      groupBy: "ADGROUP",
      startDate: "20260401",
      endDate: "20260430",
      metrics: "Click-throughs,attributedSales14d",
      count: 5000,
      cursorId: "",
      advertiserIds: "593854868485927241",
    });
  });

  it("sends PRODUCTS without a groupBy field", async () => {
    fetchMock
      .mockResolvedValueOnce(lwaTokenResponse())
      .mockResolvedValueOnce(jsonResponse({ reports: [], size: 0 }));

    await fetchAttributionReport(TEST_ENV, {
      reportType: "PRODUCTS",
      startDate: "20260722",
      endDate: "20260728",
      metrics: "attributedSales14d,brandHaloAttributedSales14d",
    });

    const reportCall = fetchMock.mock.calls[1];
    if (reportCall === undefined) throw new Error("expected report call");
    const init: unknown = reportCall[1];
    if (
      typeof init !== "object" ||
      init === null ||
      !("body" in init) ||
      typeof init.body !== "string"
    ) {
      throw new Error("expected request body");
    }
    expect(JSON.parse(init.body)).toEqual({
      reportType: "PRODUCTS",
      startDate: "20260722",
      endDate: "20260728",
      metrics: "attributedSales14d,brandHaloAttributedSales14d",
      count: 5000,
      cursorId: "",
    });
  });

  it("preserves passthrough metric fields (string-valued per spike)", async () => {
    fetchMock.mockResolvedValueOnce(lwaTokenResponse()).mockResolvedValueOnce(
      jsonResponse({
        reports: [
          {
            date: "20260417",
            campaignId: "BELLYCREAM_META_USA_20260203",
            adGroupId: "TOF_SPANISH_7 REASONS WHY",
            publisher: "About",
            "Click-throughs": "1500",
            attributedSales14d: "39.99",
            brb_bonus_amount: "3.92",
          },
        ],
        size: 1,
      }),
    );

    const rows = await fetchAttributionReport(TEST_ENV, {
      reportType: "PERFORMANCE",
      groupBy: "ADGROUP",
      startDate: "20260417",
      endDate: "20260417",
      metrics: "Click-throughs,attributedSales14d,brb_bonus_amount",
    });

    expect(rows[0]?.["Click-throughs"]).toBe("1500");
    expect(rows[0]?.["attributedSales14d"]).toBe("39.99");
    expect(rows[0]?.["brb_bonus_amount"]).toBe("3.92");
  });
});
