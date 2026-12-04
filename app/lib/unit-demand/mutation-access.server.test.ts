import { describe, expect, it } from "vitest";

import { resolveUnitDemandMutationAccess } from "./mutation-access.server";

describe("resolveUnitDemandMutationAccess", () => {
  it("allows local development mutations without Clerk auth", () => {
    expect(
      resolveUnitDemandMutationAccess(null, {
        nodeEnv: "development",
        vercelEnv: undefined,
      }),
    ).toEqual({ canMutate: true, denialMessage: null });
  });

  it("allows signed-in preview mutations without unit-demand scopes", () => {
    expect(
      resolveUnitDemandMutationAccess(
        { userId: "user_1", sessionClaims: { accessScopes: [] } },
        {
          nodeEnv: "production",
          vercelEnv: "preview",
        },
      ),
    ).toEqual({ canMutate: true, denialMessage: null });
  });

  it("rejects signed-out preview mutations", () => {
    expect(
      resolveUnitDemandMutationAccess(
        { sessionClaims: { accessScopes: ["unit_demand"] } },
        {
          nodeEnv: "production",
          vercelEnv: "preview",
        },
      ),
    ).toEqual({
      canMutate: false,
      denialMessage: "Your account cannot change unit demand forecasts.",
    });
  });

  it("keeps production mutations limited to admin or unit-demand access scopes", () => {
    for (const scope of ["admin", "unit_demand"]) {
      expect(
        resolveUnitDemandMutationAccess(authWithAccessScopes([scope]), {
          nodeEnv: "production",
          vercelEnv: "production",
        }).canMutate,
      ).toBe(true);
    }
  });

  it("rejects production mutations without admin or unit-demand access scopes", () => {
    for (const auth of [
      authWithAccessScopes(["marketer"]),
      authWithAccessScopes(["viewer"]),
      authWithClerkRole("org:unit_demand"),
    ]) {
      expect(
        resolveUnitDemandMutationAccess(auth, {
          nodeEnv: "production",
          vercelEnv: "production",
        }),
      ).toEqual({
        canMutate: false,
        denialMessage: "Your account cannot change unit demand forecasts.",
      });
    }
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
    orgRole: role,
    sessionClaims: {},
    userId: "user_1",
  };
}
