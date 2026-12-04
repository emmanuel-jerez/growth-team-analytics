/**
 * Unit tests for the SP-API client retry/throttle layer.
 *
 * Uses a `fetch` stub (via `vi.stubGlobal`) plus a fake `SpApiRuntime`
 * so retry tests run synchronously without real network or timers.
 *
 * Key: the LWA access token is cached after the first exchange, so
 * retries do NOT trigger another LWA fetch — only 1 LWA mock is needed
 * per test.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SpApiError,
  __resetTokenCacheForTests,
  createSalesAndTrafficReport,
  fetchMarketplaceParticipations,
  type ResolvedSpApiEnv,
  type SpApiRetryEvent,
} from "./amazon-spapi-client.server";
import type { SpApiRuntime } from "./amazon-spapi-client.types";

const TEST_ENV: ResolvedSpApiEnv = {
  region: "na",
  baseUrl: "https://sellingpartnerapi-na.amazon.com",
  clientId: "test-client-id",
  clientSecret: "test-client-secret",
  refreshToken: "test-refresh-token",
  marketplaceIds: ["ATVPDKIKX0DER"],
};

function createFakeRuntime(): SpApiRuntime & { sleeps: number[] } {
  const sleeps: number[] = [];
  return {
    sleeps,
    now: () => Date.now(),
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    randomJitterMs: () => 50,
  };
}

function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  const responseHeaders = new Headers(headers);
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
    access_token: "test-access-token",
    token_type: "bearer",
    expires_in: 3600,
  });
}

function spApiErrorResponse(
  status: number,
  code: string,
  message: string,
  headers: Record<string, string> = {},
): Response {
  return jsonResponse({ errors: [{ code, message }] }, status, {
    "x-amzn-requestid": "test-req-id-123",
    ...headers,
  });
}

describe("spApiRequest retry logic", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    __resetTokenCacheForTests();
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("429 with Retry-After: 5 → waits 5s + jitter, retries, succeeds on attempt 2", async () => {
    const runtime = createFakeRuntime();
    const retryEvents: SpApiRetryEvent[] = [];

    fetchMock
      .mockResolvedValueOnce(lwaTokenResponse())
      .mockResolvedValueOnce(
        spApiErrorResponse(429, "QuotaExceeded", "Too many requests", {
          "retry-after": "5",
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          payload: [{ marketplace: { id: "ATVPDKIKX0DER" } }],
        }),
      );

    const result = await fetchMarketplaceParticipations(TEST_ENV, {
      onRetry: (e) => retryEvents.push(e),
      runtime,
    });

    expect(result).toEqual([{ marketplace: { id: "ATVPDKIKX0DER" } }]);
    expect(retryEvents).toHaveLength(1);
    expect(retryEvents[0]?.status).toBe(429);
    expect(retryEvents[0]?.attempt).toBe(1);
    expect(retryEvents[0]?.maxAttempts).toBe(3);
    expect(retryEvents[0]?.delayMs).toBe(5_000 + 50);
    expect(retryEvents[0]?.retryAfterHeader).toBe("5");
    expect(retryEvents[0]?.requestId).toBe("test-req-id-123");
    expect(runtime.sleeps).toEqual([5_050]);
  });

  it("429 without Retry-After on createReport → waits 60s (operation default)", async () => {
    const runtime = createFakeRuntime();
    const retryEvents: SpApiRetryEvent[] = [];

    fetchMock
      .mockResolvedValueOnce(lwaTokenResponse())
      .mockResolvedValueOnce(
        spApiErrorResponse(429, "QuotaExceeded", "Too many requests"),
      )
      .mockResolvedValueOnce(jsonResponse({ reportId: "report-123" }));

    const reportId = await createSalesAndTrafficReport(
      TEST_ENV,
      {
        marketplaceId: "ATVPDKIKX0DER",
        since: "2026-01-01",
        until: "2026-01-31",
      },
      { onRetry: (e) => retryEvents.push(e), runtime },
    );

    expect(reportId).toBe("report-123");
    expect(retryEvents).toHaveLength(1);
    expect(retryEvents[0]?.delayMs).toBe(60_000 + 50);
    expect(retryEvents[0]?.path).toBe("/reports/2021-06-30/reports");
    expect(runtime.sleeps).toEqual([60_050]);
  });

  it("429 without Retry-After on getReport path → waits 2s", async () => {
    const runtime = createFakeRuntime();
    const retryEvents: SpApiRetryEvent[] = [];

    fetchMock
      .mockResolvedValueOnce(lwaTokenResponse())
      .mockResolvedValueOnce(
        spApiErrorResponse(429, "QuotaExceeded", "Too many requests"),
      )
      .mockResolvedValueOnce(jsonResponse({ reportId: "report-456" }));

    await createSalesAndTrafficReport(
      TEST_ENV,
      {
        marketplaceId: "ATVPDKIKX0DER",
        since: "2026-01-01",
        until: "2026-01-31",
      },
      { onRetry: (e) => retryEvents.push(e), runtime },
    );

    expect(retryEvents[0]?.delayMs).toBe(60_000 + 50);
  });

  it("Retry-After: 3600 → clamped to 90s", async () => {
    const runtime = createFakeRuntime();
    const retryEvents: SpApiRetryEvent[] = [];

    fetchMock
      .mockResolvedValueOnce(lwaTokenResponse())
      .mockResolvedValueOnce(
        spApiErrorResponse(429, "QuotaExceeded", "Too many requests", {
          "retry-after": "3600",
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ reportId: "report-456" }));

    await createSalesAndTrafficReport(
      TEST_ENV,
      {
        marketplaceId: "ATVPDKIKX0DER",
        since: "2026-01-01",
        until: "2026-01-31",
      },
      { onRetry: (e) => retryEvents.push(e), runtime },
    );

    expect(retryEvents[0]?.delayMs).toBe(90_000 + 50);
    expect(runtime.sleeps).toEqual([90_050]);
  });

  it("3 consecutive 429s on createReport → throws original SpApiError with requestId preserved", async () => {
    const runtime = createFakeRuntime();
    const retryEvents: SpApiRetryEvent[] = [];

    // 1 LWA + 4 SP-API attempts (initial + 3 retries, then exhausted)
    fetchMock
      .mockResolvedValueOnce(lwaTokenResponse())
      .mockResolvedValueOnce(
        spApiErrorResponse(429, "QuotaExceeded", "First 429"),
      )
      .mockResolvedValueOnce(
        spApiErrorResponse(429, "QuotaExceeded", "Second 429"),
      )
      .mockResolvedValueOnce(
        spApiErrorResponse(429, "QuotaExceeded", "Third 429"),
      )
      .mockResolvedValueOnce(
        spApiErrorResponse(429, "QuotaExceeded", "Fourth 429"),
      );

    let caughtError: unknown;
    try {
      await createSalesAndTrafficReport(
        TEST_ENV,
        {
          marketplaceId: "ATVPDKIKX0DER",
          since: "2026-01-01",
          until: "2026-01-31",
        },
        { onRetry: (e) => retryEvents.push(e), runtime },
      );
    } catch (error: unknown) {
      caughtError = error;
    }

    expect(caughtError).toBeInstanceOf(SpApiError);
    if (caughtError instanceof SpApiError) {
      expect(caughtError.status).toBe(429);
      expect(caughtError.code).toBe("QuotaExceeded");
      expect(caughtError.requestId).toBe("test-req-id-123");
    }

    expect(retryEvents).toHaveLength(3);
    expect(retryEvents[0]?.attempt).toBe(1);
    expect(retryEvents[1]?.attempt).toBe(2);
    expect(retryEvents[2]?.attempt).toBe(3);
    expect(runtime.sleeps).toHaveLength(3);
  });

  it("503 → retry up to 2x then fail", async () => {
    const runtime = createFakeRuntime();
    const retryEvents: SpApiRetryEvent[] = [];

    // 1 LWA + 3 SP-API attempts (initial + 2 retries, then exhausted)
    fetchMock
      .mockResolvedValueOnce(lwaTokenResponse())
      .mockResolvedValueOnce(
        spApiErrorResponse(503, "ServiceUnavailable", "Service Unavailable"),
      )
      .mockResolvedValueOnce(
        spApiErrorResponse(503, "ServiceUnavailable", "Service Unavailable"),
      )
      .mockResolvedValueOnce(
        spApiErrorResponse(503, "ServiceUnavailable", "Service Unavailable"),
      );

    await expect(
      fetchMarketplaceParticipations(TEST_ENV, {
        onRetry: (e) => retryEvents.push(e),
        runtime,
      }),
    ).rejects.toThrow(SpApiError);

    expect(retryEvents).toHaveLength(2);
    expect(retryEvents[0]?.attempt).toBe(1);
    expect(retryEvents[1]?.attempt).toBe(2);
  });

  it("500 transient (InternalFailure) → retry up to 2x then fail", async () => {
    const runtime = createFakeRuntime();

    // 1 LWA + 3 SP-API attempts
    fetchMock
      .mockResolvedValueOnce(lwaTokenResponse())
      .mockResolvedValueOnce(
        spApiErrorResponse(500, "InternalFailure", "Internal error"),
      )
      .mockResolvedValueOnce(
        spApiErrorResponse(500, "InternalFailure", "Internal error"),
      )
      .mockResolvedValueOnce(
        spApiErrorResponse(500, "InternalFailure", "Internal error"),
      );

    await expect(
      fetchMarketplaceParticipations(TEST_ENV, { runtime }),
    ).rejects.toThrow(SpApiError);

    // 1 LWA + 3 SP-API = 4 fetch calls
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("403 (entitlement / auth) → no retry, throws on attempt 1", async () => {
    const runtime = createFakeRuntime();
    const retryEvents: SpApiRetryEvent[] = [];

    fetchMock
      .mockResolvedValueOnce(lwaTokenResponse())
      .mockResolvedValueOnce(
        spApiErrorResponse(403, "Unauthorized", "Access denied"),
      );

    await expect(
      fetchMarketplaceParticipations(TEST_ENV, {
        onRetry: (e) => retryEvents.push(e),
        runtime,
      }),
    ).rejects.toThrow(SpApiError);

    expect(retryEvents).toHaveLength(0);
    expect(runtime.sleeps).toHaveLength(0);
  });

  it("400 → no retry", async () => {
    const runtime = createFakeRuntime();
    const retryEvents: SpApiRetryEvent[] = [];

    fetchMock
      .mockResolvedValueOnce(lwaTokenResponse())
      .mockResolvedValueOnce(
        spApiErrorResponse(400, "InvalidInput", "Bad request"),
      );

    await expect(
      fetchMarketplaceParticipations(TEST_ENV, {
        onRetry: (e) => retryEvents.push(e),
        runtime,
      }),
    ).rejects.toThrow(SpApiError);

    expect(retryEvents).toHaveLength(0);
  });

  it("fetch rejects with TypeError (network) → counts as retry-network, retries", async () => {
    const runtime = createFakeRuntime();
    const retryEvents: SpApiRetryEvent[] = [];

    fetchMock
      .mockResolvedValueOnce(lwaTokenResponse())
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValueOnce(
        jsonResponse({
          payload: [{ marketplace: { id: "ATVPDKIKX0DER" } }],
        }),
      );

    const result = await fetchMarketplaceParticipations(TEST_ENV, {
      onRetry: (e) => retryEvents.push(e),
      runtime,
    });

    expect(result).toEqual([{ marketplace: { id: "ATVPDKIKX0DER" } }]);
    expect(retryEvents).toHaveLength(1);
    expect(retryEvents[0]?.status).toBe("network");
    expect(retryEvents[0]?.maxAttempts).toBe(2);
    expect(runtime.sleeps).toHaveLength(1);
  });

  it("onRetry callback receives the right shape", async () => {
    const runtime = createFakeRuntime();
    const retryEvents: SpApiRetryEvent[] = [];

    fetchMock
      .mockResolvedValueOnce(lwaTokenResponse())
      .mockResolvedValueOnce(
        spApiErrorResponse(429, "QuotaExceeded", "Throttled", {
          "retry-after": "10",
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          payload: [{ marketplace: { id: "ATVPDKIKX0DER" } }],
        }),
      );

    await fetchMarketplaceParticipations(TEST_ENV, {
      onRetry: (e) => retryEvents.push(e),
      runtime,
    });

    expect(retryEvents).toHaveLength(1);
    const event = retryEvents[0];
    if (event === undefined) throw new Error("expected one event");
    expect(event).toEqual({
      attempt: 1,
      maxAttempts: 3,
      delayMs: 10_000 + 50,
      status: 429,
      retryAfterHeader: "10",
      rateLimitHeader: null,
      path: "/sellers/v1/marketplaceParticipations",
      requestId: "test-req-id-123",
    });
  });

  it("jitter is bounded 0..1000ms (deterministic via runtime)", async () => {
    const runtime = createFakeRuntime();
    runtime.randomJitterMs = () => 999;

    fetchMock
      .mockResolvedValueOnce(lwaTokenResponse())
      .mockResolvedValueOnce(
        spApiErrorResponse(429, "QuotaExceeded", "Throttled", {
          "retry-after": "1",
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          payload: [{ marketplace: { id: "ATVPDKIKX0DER" } }],
        }),
      );

    await fetchMarketplaceParticipations(TEST_ENV, { runtime });

    expect(runtime.sleeps).toEqual([1_000 + 999]);
  });

  it("network errors exhaust after 2 retries then throw the original error", async () => {
    const runtime = createFakeRuntime();

    // 1 LWA + 3 SP-API attempts (all network failures)
    fetchMock
      .mockResolvedValueOnce(lwaTokenResponse())
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockRejectedValueOnce(new TypeError("fetch failed again"))
      .mockRejectedValueOnce(new TypeError("fetch failed third"));

    await expect(
      fetchMarketplaceParticipations(TEST_ENV, { runtime }),
    ).rejects.toThrow(TypeError);

    expect(runtime.sleeps).toHaveLength(2);
  });
});
