import { describe, expect, it } from "vitest";

import { resolveUrlMappingMutationAccess } from "./mutation-access.server";

describe("resolveUrlMappingMutationAccess", () => {
  it("allows local development mutations without Clerk auth", () => {
    expect(
      resolveUrlMappingMutationAccess(null, {
        nodeEnv: "development",
        vercelEnv: undefined,
      }),
    ).toEqual({ canMutate: true, denialMessage: null });
  });

  it("allows production mutations for admin or marketer access scopes", () => {
    expect(
      resolveUrlMappingMutationAccess(authWithAccessScopes(["marketer"]), {
        nodeEnv: "production",
        vercelEnv: "production",
      }).canMutate,
    ).toBe(true);

    expect(
      resolveUrlMappingMutationAccess(
        authWithAccessScopes(["admin", "unit_demand"]),
        {
          nodeEnv: "production",
          vercelEnv: "production",
        },
      ).canMutate,
    ).toBe(true);
  });

  it("allows production mutations when access scopes come through metadata", () => {
    expect(
      resolveUrlMappingMutationAccess(authWithMetadataAccessScopes(["admin"]), {
        nodeEnv: "production",
        vercelEnv: "production",
      }).canMutate,
    ).toBe(true);
  });

  it("rejects production mutations without an admin or marketer access scope", () => {
    expect(
      resolveUrlMappingMutationAccess(authWithAccessScopes(["unit_demand"]), {
        nodeEnv: "production",
        vercelEnv: "production",
      }).canMutate,
    ).toBe(false);

    expect(
      resolveUrlMappingMutationAccess(
        {
          has: (params: { role: string }) => params.role === "org:admin",
          isAuthenticated: true,
          orgRole: "org:admin",
          sessionClaims: {},
          userId: "user_2",
        },
        {
          nodeEnv: "production",
          vercelEnv: "production",
        },
      ).canMutate,
    ).toBe(false);

    expect(
      resolveUrlMappingMutationAccess(
        {
          isAuthenticated: true,
          userId: "user_3",
          sessionClaims: { metadata: { role: "admin" } },
        },
        {
          nodeEnv: "production",
          vercelEnv: "production",
        },
      ).canMutate,
    ).toBe(false);
  });

  it("allows signed-in preview mutations without admin or marketer scopes", () => {
    expect(
      resolveUrlMappingMutationAccess(
        { userId: "user_1", sessionClaims: { accessScopes: [] } },
        {
          nodeEnv: "production",
          vercelEnv: "preview",
        },
      ),
    ).toEqual({ canMutate: true, denialMessage: null });
  });

  it("rejects signed-out preview mutations", () => {
    const result = resolveUrlMappingMutationAccess(
      { sessionClaims: { org_role: "admin" } },
      {
        nodeEnv: "production",
        vercelEnv: "preview",
      },
    );

    expect(result.canMutate).toBe(false);
    expect(result.denialMessage).toBe(
      "Your account cannot change URL mappings.",
    );
  });
});

function authWithAccessScopes(scopes: ReadonlyArray<string>): unknown {
  return {
    isAuthenticated: true,
    sessionClaims: { accessScopes: scopes },
    userId: "user_1",
  };
}

function authWithMetadataAccessScopes(scopes: ReadonlyArray<string>): unknown {
  return {
    isAuthenticated: true,
    sessionClaims: { metadata: { accessScopes: scopes } },
    userId: "user_1",
  };
}
