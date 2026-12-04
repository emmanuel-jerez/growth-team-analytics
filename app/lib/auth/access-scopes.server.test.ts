import { describe, expect, it } from "vitest";

import {
  hasAnyAppAccessScope,
  hasAppAccessScope,
} from "./access-scopes.server";

describe("Clerk app access scopes", () => {
  it("reads the selective session token accessScopes claim", () => {
    const auth = authWithClaims({ accessScopes: ["admin", "unit_demand"] });

    expect(hasAppAccessScope(auth, "admin")).toBe(true);
    expect(hasAppAccessScope(auth, "unit_demand")).toBe(true);
    expect(hasAppAccessScope(auth, "marketer")).toBe(false);
  });

  it("reads accessScopes from public metadata when metadata is added to claims", () => {
    const auth = authWithClaims({
      metadata: { accessScopes: ["marketer"] },
    });

    expect(hasAnyAppAccessScope(auth, ["admin", "marketer"])).toBe(true);
    expect(hasAnyAppAccessScope(auth, ["admin", "unit_demand"])).toBe(false);
  });

  it("accepts one access scope string for small session token claims", () => {
    expect(
      hasAppAccessScope(
        authWithClaims({ accessScopes: "unit_demand" }),
        "unit_demand",
      ),
    ).toBe(true);
  });

  it("rejects signed-out users and role-only Clerk auth objects", () => {
    expect(hasAppAccessScope({ sessionClaims: null }, "admin")).toBe(false);
    expect(
      hasAppAccessScope(
        {
          has: (params: { role: string }) => params.role === "org:admin",
          isAuthenticated: true,
          orgRole: "org:admin",
          sessionClaims: {},
          userId: "user_1",
        },
        "admin",
      ),
    ).toBe(false);
  });

  it("ignores unsafe metadata and unrecognized claim values", () => {
    expect(
      hasAppAccessScope(
        authWithClaims({
          accessScopes: ["owner", 123, null],
          unsafeMetadata: { accessScopes: ["admin"] },
        }),
        "admin",
      ),
    ).toBe(false);
  });
});

function authWithClaims(sessionClaims: Record<string, unknown>): {
  isAuthenticated: true;
  sessionClaims: Record<string, unknown>;
  userId: string;
} {
  return {
    isAuthenticated: true,
    sessionClaims,
    userId: "user_1",
  };
}
