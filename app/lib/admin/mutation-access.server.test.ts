import { describe, expect, it } from "vitest";

import { resolveAdminMutationAccess } from "./mutation-access.server";

describe("resolveAdminMutationAccess", () => {
  it("allows local development mutations without Clerk auth", () => {
    expect(
      resolveAdminMutationAccess(
        null,
        {
          nodeEnv: "development",
          vercelEnv: undefined,
        },
        { denialMessage: "Denied." },
      ),
    ).toEqual({ canMutate: true, denialMessage: null });
  });

  it("keeps production mutations limited to admin or marketer access scopes", () => {
    for (const scope of ["marketer", "admin"]) {
      expect(
        resolveAdminMutationAccess(
          authWithAccessScopes([scope]),
          {
            nodeEnv: "production",
            vercelEnv: "production",
          },
          { denialMessage: "Denied." },
        ).canMutate,
      ).toBe(true);
    }
  });

  it("rejects production mutations without an admin or marketer access scope", () => {
    for (const auth of [
      authWithAccessScopes(["unit_demand"]),
      authWithAccessScopes(["viewer"]),
      authWithClerkRole("org:admin"),
      { userId: "user_role", role: "admin" },
      { userId: "user_roles", roles: ["member", "admin"] },
      { userId: "user_claim", sessionClaims: { organizationRole: "admin" } },
      {
        userId: "user_metadata",
        sessionClaims: { metadata: { role: "admin" } },
      },
    ]) {
      expect(
        resolveAdminMutationAccess(
          auth,
          {
            nodeEnv: "production",
            vercelEnv: "production",
          },
          { denialMessage: "Denied." },
        ),
      ).toEqual({ canMutate: false, denialMessage: "Denied." });
    }
  });

  it("allows signed-in preview mutations without admin or marketer scopes", () => {
    expect(
      resolveAdminMutationAccess(
        { userId: "user_1", sessionClaims: { accessScopes: [] } },
        {
          nodeEnv: "production",
          vercelEnv: "preview",
        },
        { denialMessage: "Denied." },
      ),
    ).toEqual({ canMutate: true, denialMessage: null });
  });

  it("rejects signed-out preview mutations", () => {
    expect(
      resolveAdminMutationAccess(
        { sessionClaims: { org_role: "admin" } },
        {
          nodeEnv: "production",
          vercelEnv: "preview",
        },
        { denialMessage: "Denied." },
      ),
    ).toEqual({ canMutate: false, denialMessage: "Denied." });
  });

  it("does not trust user-writable metadata role values", () => {
    expect(
      resolveAdminMutationAccess(
        {
          isAuthenticated: true,
          userId: "user_unsafe",
          sessionClaims: { unsafeMetadata: { accessScopes: ["admin"] } },
        },
        {
          nodeEnv: "production",
          vercelEnv: "production",
        },
        { denialMessage: "Denied." },
      ),
    ).toEqual({ canMutate: false, denialMessage: "Denied." });
  });
});

function authWithAccessScopes(scopes: ReadonlyArray<string>): unknown {
  return {
    isAuthenticated: true,
    sessionClaims: { accessScopes: scopes },
    userId: "user_1",
  };
}

function authWithClerkRole(role: string): unknown {
  return {
    has: (params: { role: string }) => params.role === role,
    isAuthenticated: true,
    orgId: "org_1",
    orgRole: role,
    sessionClaims: {},
    userId: "user_1",
  };
}
