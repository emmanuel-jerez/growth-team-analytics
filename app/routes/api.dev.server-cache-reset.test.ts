import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { invalidateCroSplitTestReportCache } from "~/lib/attribution/cro-split-test-report-cache.server";
import { invalidateAdGroupAnnotationInputCache } from "~/lib/intelligems-url-testing/ad-group-annotation-input-cache.server";
import { invalidateAmazonRevenueMonthDescriptorCache } from "~/lib/months/month-descriptor-cache.server";
import { action } from "./api.dev.server-cache-reset";
import type { DevServerCacheResetResponse } from "./api.dev.server-cache-reset.types";

vi.mock("~/lib/attribution/cro-split-test-report-cache.server", () => ({
  invalidateCroSplitTestReportCache: vi.fn(),
}));
vi.mock(
  "~/lib/intelligems-url-testing/ad-group-annotation-input-cache.server",
  () => ({
    invalidateAdGroupAnnotationInputCache: vi.fn(),
  }),
);
vi.mock("~/lib/months/month-descriptor-cache.server", () => ({
  invalidateAmazonRevenueMonthDescriptorCache: vi.fn(),
}));

const invalidateCroReportMock = vi.mocked(invalidateCroSplitTestReportCache);
const invalidateAnnotationInputMock = vi.mocked(
  invalidateAdGroupAnnotationInputCache,
);
const invalidateMonthDescriptorMock = vi.mocked(
  invalidateAmazonRevenueMonthDescriptorCache,
);

function makeArgs(method: string): { request: Request } {
  return {
    request: new Request("https://example.invalid/api/dev/server-cache-reset", {
      method,
    }),
  };
}

function isCacheResetResponse(
  value: unknown,
): value is DevServerCacheResetResponse {
  return (
    typeof value === "object" &&
    value !== null &&
    "success" in value &&
    typeof value.success === "boolean"
  );
}

async function readBody(
  response: Response,
): Promise<DevServerCacheResetResponse> {
  const json: unknown = await response.json();
  if (!isCacheResetResponse(json)) {
    throw new Error(`unexpected response body: ${JSON.stringify(json)}`);
  }
  return json;
}

function expectNoInvalidations(): void {
  expect(invalidateMonthDescriptorMock).not.toHaveBeenCalled();
  expect(invalidateAnnotationInputMock).not.toHaveBeenCalled();
  expect(invalidateCroReportMock).not.toHaveBeenCalled();
}

describe("api.dev.server-cache-reset action", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("resets every server data cache in development", async () => {
    vi.stubEnv("NODE_ENV", "development");

    const response = action(makeArgs("POST"));

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    await expect(readBody(response)).resolves.toEqual({ success: true });
    expect(invalidateMonthDescriptorMock).toHaveBeenCalledTimes(1);
    expect(invalidateAnnotationInputMock).toHaveBeenCalledTimes(1);
    expect(invalidateCroReportMock).toHaveBeenCalledTimes(1);
  });

  it("fails closed with 404 outside development", async () => {
    vi.stubEnv("NODE_ENV", "production");

    const response = action(makeArgs("POST"));

    expect(response.status).toBe(404);
    await expect(readBody(response)).resolves.toEqual({
      success: false,
      error: "not found",
    });
    expectNoInvalidations();
  });

  it("rejects non-POST methods in development", async () => {
    vi.stubEnv("NODE_ENV", "development");

    const response = action(makeArgs("DELETE"));

    expect(response.status).toBe(405);
    await expect(readBody(response)).resolves.toEqual({
      success: false,
      error: "method not allowed",
    });
    expectNoInvalidations();
  });
});
