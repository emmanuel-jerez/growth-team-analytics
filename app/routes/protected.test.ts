import { getAuth } from "@clerk/react-router/server";
import { RouterContextProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { middleware } from "./protected";

vi.mock("@clerk/react-router/server", () => ({
  getAuth: vi.fn(),
}));

const getAuthMock = vi.mocked(getAuth);
const originalNodeEnv = process.env["NODE_ENV"];

afterEach(() => {
  if (originalNodeEnv === undefined) {
    delete process.env["NODE_ENV"];
  } else {
    process.env["NODE_ENV"] = originalNodeEnv;
  }
  getAuthMock.mockReset();
});

describe("protected route auth middleware", () => {
  it("bypasses Clerk auth in local development", async () => {
    process.env["NODE_ENV"] = "development";

    await expect(callProtectedMiddleware()).resolves.toBeUndefined();
    expect(getAuthMock).not.toHaveBeenCalled();
  });

  it("redirects signed-out production requests to sign-in", async () => {
    process.env["NODE_ENV"] = "production";
    getAuthMock.mockResolvedValue(signedOutAuth());

    await expect(callProtectedMiddleware()).rejects.toMatchObject({
      status: 302,
    });
    expect(getAuthMock).toHaveBeenCalledTimes(1);
  });

  it("allows signed-in requests without an active organization", async () => {
    process.env["NODE_ENV"] = "production";
    getAuthMock.mockResolvedValue(signedInAuthWithoutOrganization());

    await expect(
      callProtectedMiddleware(
        "https://analytics.example.com/admin/url-mappings?status=active",
      ),
    ).resolves.toBeUndefined();
    expect(getAuthMock).toHaveBeenCalledTimes(1);
  });

  it("allows signed-in requests with an active organization", async () => {
    process.env["NODE_ENV"] = "production";
    getAuthMock.mockResolvedValue(signedInOrgAuth());

    await expect(callProtectedMiddleware()).resolves.toBeUndefined();
    expect(getAuthMock).toHaveBeenCalledTimes(1);
  });
});

async function callProtectedMiddleware(
  url = "https://analytics.example.com/",
): Promise<void> {
  const requireAuth = middleware[0];
  if (requireAuth === undefined) {
    throw new Error("Expected protected auth middleware to be registered.");
  }

  await requireAuth(
    {
      request: new Request(url),
      url: new URL(url),
      params: {},
      pattern: "/",
      context: new RouterContextProvider(),
    },
    async () => new Response(),
  );
}

function signedOutAuth(): Awaited<ReturnType<typeof getAuth>> {
  return {
    actor: null,
    debug: () => ({}),
    factorVerificationAge: null,
    getToken: async () => null,
    has: () => false,
    isAuthenticated: false,
    orgId: null,
    orgPermissions: null,
    orgRole: null,
    orgSlug: null,
    sessionClaims: null,
    sessionId: null,
    sessionStatus: null,
    tokenType: "session_token",
    userId: null,
  };
}

function signedInAuthWithoutOrganization(): Awaited<
  ReturnType<typeof getAuth>
> {
  return {
    actor: undefined,
    debug: () => ({}),
    factorVerificationAge: null,
    getToken: async () => null,
    has: () => false,
    isAuthenticated: true,
    orgId: undefined,
    orgPermissions: undefined,
    orgRole: undefined,
    orgSlug: undefined,
    sessionClaims: {
      __raw: "token",
      exp: 1,
      iat: 1,
      iss: "https://clerk.example.test",
      nbf: 1,
      sid: "sess_1",
      sub: "user_1",
    },
    sessionId: "sess_1",
    sessionStatus: null,
    tokenType: "session_token",
    userId: "user_1",
  };
}

function signedInOrgAuth(): Awaited<ReturnType<typeof getAuth>> {
  return {
    has: (params) => params.role === "org:admin",
    actor: undefined,
    debug: () => ({}),
    factorVerificationAge: null,
    getToken: async () => null,
    isAuthenticated: true,
    orgId: "org_3FbRiy5FdFmlwviriehcjZD7ezA",
    orgPermissions: undefined,
    orgRole: "org:admin",
    orgSlug: "beauty-co-1782341912888286610",
    sessionClaims: {
      __raw: "token",
      exp: 1,
      iat: 1,
      iss: "https://clerk.example.test",
      nbf: 1,
      org_id: "org_3FbRiy5FdFmlwviriehcjZD7ezA",
      org_role: "org:admin",
      org_slug: "beauty-co-1782341912888286610",
      sid: "sess_1",
      sub: "user_1",
    },
    sessionId: "sess_1",
    sessionStatus: null,
    tokenType: "session_token",
    userId: "user_1",
  };
}
