import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MetaTokenManualRotationRequiredError,
  runMetaTokenHealthCheck,
  type MetaTokenHealthDependencies,
} from "./meta-token-health.server";
import type { MetaTokenDebugStatus } from "./meta-marketing-client.types";

const NOW_SECONDS = 1_800_000_000;
const NOW_MS = NOW_SECONDS * 1_000;

function validDebugStatus(expiresAt: number): MetaTokenDebugStatus {
  return {
    appId: "app-1",
    application: "Growth App",
    expiresAt,
    isValid: true,
    issuedAt: NOW_SECONDS - 10_000,
    scopes: ["ads_read", "business_management"],
    type: "SYSTEM_USER",
    userId: "user-1",
  };
}

function makeDependencies(): MetaTokenHealthDependencies {
  return {
    debugToken: vi.fn(async () => validDebugStatus(0)),
    smokeTest: vi.fn(async () => undefined),
    now: () => NOW_MS,
  };
}

describe("runMetaTokenHealthCheck", () => {
  const originalEnv = {
    META_ACCESS_TOKEN: process.env["META_ACCESS_TOKEN"],
    META_APP_ID: process.env["META_APP_ID"],
    META_APP_SECRET: process.env["META_APP_SECRET"],
  };

  beforeEach(() => {
    process.env["META_ACCESS_TOKEN"] = "current-token";
    process.env["META_APP_ID"] = "app-1";
    process.env["META_APP_SECRET"] = "secret-1";
  });

  afterEach(() => {
    restoreEnv("META_ACCESS_TOKEN", originalEnv.META_ACCESS_TOKEN);
    restoreEnv("META_APP_ID", originalEnv.META_APP_ID);
    restoreEnv("META_APP_SECRET", originalEnv.META_APP_SECRET);
  });

  it("treats expires_at 0 as a valid non-expiring token", async () => {
    const dependencies = makeDependencies();

    const result = await runMetaTokenHealthCheck({ dependencies });

    expect(result).toEqual({
      status: "valid",
      expiresAt: null,
      expiresInSeconds: null,
      scopesCount: 2,
      smokeTested: false,
    });
    expect(dependencies.smokeTest).not.toHaveBeenCalled();
  });

  it("reports remaining lifetime for expiring tokens without refreshing them", async () => {
    const dependencies = makeDependencies();
    vi.mocked(dependencies.debugToken).mockResolvedValueOnce(
      validDebugStatus(NOW_SECONDS + 45 * 86_400),
    );

    const result = await runMetaTokenHealthCheck({ dependencies });

    expect(result).toEqual({
      status: "valid",
      expiresAt: NOW_SECONDS + 45 * 86_400,
      expiresInSeconds: 45 * 86_400,
      scopesCount: 2,
      smokeTested: false,
    });
  });

  it("can run an optional read-only smoke test", async () => {
    const dependencies = makeDependencies();

    const result = await runMetaTokenHealthCheck({
      dependencies,
      smokeTest: true,
    });

    expect(result.smokeTested).toBe(true);
    expect(dependencies.smokeTest).toHaveBeenCalledWith("current-token");
  });

  it("fails loudly when the debug status says the token is invalid", async () => {
    const dependencies = makeDependencies();
    vi.mocked(dependencies.debugToken).mockResolvedValueOnce({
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

    await expect(runMetaTokenHealthCheck({ dependencies })).rejects.toThrow(
      MetaTokenManualRotationRequiredError,
    );
    expect(dependencies.smokeTest).not.toHaveBeenCalled();
  });
});

function restoreEnv(key: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[key];
    return;
  }
  process.env[key] = value;
}
