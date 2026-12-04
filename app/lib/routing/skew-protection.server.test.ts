import { describe, expect, it } from "vitest";

import {
  appendSkewProtectionCookie,
  buildSkewProtectionCookie,
} from "./skew-protection.server";

describe("buildSkewProtectionCookie", () => {
  it("builds an assets-scoped __vdpl cookie when skew protection is enabled", () => {
    expect(
      buildSkewProtectionCookie({
        VERCEL_SKEW_PROTECTION_ENABLED: "1",
        VERCEL_DEPLOYMENT_ID: "dpl_abc123",
      }),
    ).toBe(
      "__vdpl=dpl_abc123; Path=/assets; SameSite=Strict; Secure; HttpOnly",
    );
  });

  it("returns null when skew protection is not enabled", () => {
    expect(
      buildSkewProtectionCookie({ VERCEL_DEPLOYMENT_ID: "dpl_abc123" }),
    ).toBeNull();
    expect(
      buildSkewProtectionCookie({
        VERCEL_SKEW_PROTECTION_ENABLED: "0",
        VERCEL_DEPLOYMENT_ID: "dpl_abc123",
      }),
    ).toBeNull();
  });

  it("returns null when the deployment id is missing or empty", () => {
    expect(
      buildSkewProtectionCookie({ VERCEL_SKEW_PROTECTION_ENABLED: "1" }),
    ).toBeNull();
    expect(
      buildSkewProtectionCookie({
        VERCEL_SKEW_PROTECTION_ENABLED: "1",
        VERCEL_DEPLOYMENT_ID: "",
      }),
    ).toBeNull();
  });
});

describe("appendSkewProtectionCookie", () => {
  it("appends the cookie without clobbering existing Set-Cookie headers", () => {
    const responseHeaders = new Headers();
    responseHeaders.append("Set-Cookie", "existing=1; Path=/");

    appendSkewProtectionCookie(responseHeaders, {
      VERCEL_SKEW_PROTECTION_ENABLED: "1",
      VERCEL_DEPLOYMENT_ID: "dpl_abc123",
    });

    expect(responseHeaders.getSetCookie()).toEqual([
      "existing=1; Path=/",
      "__vdpl=dpl_abc123; Path=/assets; SameSite=Strict; Secure; HttpOnly",
    ]);
  });

  it("leaves headers untouched when skew protection is disabled", () => {
    const responseHeaders = new Headers();

    appendSkewProtectionCookie(responseHeaders, {});

    expect(responseHeaders.getSetCookie()).toEqual([]);
  });
});
