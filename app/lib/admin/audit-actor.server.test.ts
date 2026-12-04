import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RouterContextProvider } from "react-router";

import { actorFromAdminAuth } from "./audit-actor.server";

/**
 * Only the fields `emailFromClerkUser` reads. The real Clerk `User` is far
 * wider, and the mocked `clerkClient` never validates the shape it returns.
 */
interface StubClerkUser {
  primaryEmailAddress: { emailAddress: string } | null;
  emailAddresses: Array<{ emailAddress: string }>;
}

const { clerkClientMock, getUserMock } = vi.hoisted(() => ({
  clerkClientMock: vi.fn(),
  getUserMock: vi.fn<(userId: string) => Promise<StubClerkUser>>(),
}));

vi.mock("@clerk/react-router/server", () => ({
  clerkClient: clerkClientMock,
}));

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  clerkClientMock.mockReset();
  getUserMock.mockReset();
  clerkClientMock.mockReturnValue({ users: { getUser: getUserMock } });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("actorFromAdminAuth", () => {
  it("returns the local development actor without contacting Clerk", async () => {
    vi.stubEnv("NODE_ENV", "development");

    await expect(actorFromAdminAuth(adminArgs(), null)).resolves.toEqual({
      clerkUserId: "local-dev",
      email: "local-dev@beautyco.local",
    });
    expect(clerkClientMock).not.toHaveBeenCalled();
  });

  it("returns null when the auth value is not an object", async () => {
    await expect(actorFromAdminAuth(adminArgs(), null)).resolves.toBeNull();
    await expect(
      actorFromAdminAuth(adminArgs(), "session-token"),
    ).resolves.toBeNull();
    await expect(
      actorFromAdminAuth(adminArgs(), undefined),
    ).resolves.toBeNull();
    expect(clerkClientMock).not.toHaveBeenCalled();
  });

  it("returns null when the auth object carries no string user id", async () => {
    await expect(actorFromAdminAuth(adminArgs(), {})).resolves.toBeNull();
    await expect(
      actorFromAdminAuth(adminArgs(), { userId: null }),
    ).resolves.toBeNull();
    await expect(
      actorFromAdminAuth(adminArgs(), { userId: 42 }),
    ).resolves.toBeNull();
    expect(clerkClientMock).not.toHaveBeenCalled();
  });

  it("resolves the audit email from the Clerk user's primary address", async () => {
    const args = adminArgs();
    getUserMock.mockResolvedValue({
      primaryEmailAddress: { emailAddress: "ops@beautyco.example" },
      emailAddresses: [{ emailAddress: "secondary@beautyco.example" }],
    });

    await expect(
      actorFromAdminAuth(args, {
        userId: "user_ops",
        sessionClaims: { email: "claims@beautyco.example" },
      }),
    ).resolves.toEqual({
      clerkUserId: "user_ops",
      email: "ops@beautyco.example",
    });
    expect(clerkClientMock).toHaveBeenCalledWith(args);
    expect(getUserMock).toHaveBeenCalledWith("user_ops");
  });

  it("falls back to the first listed address when Clerk reports no primary", async () => {
    getUserMock.mockResolvedValue({
      primaryEmailAddress: null,
      emailAddresses: [{ emailAddress: "listed@beautyco.example" }],
    });

    await expect(
      actorFromAdminAuth(adminArgs(), { userId: "user_ops" }),
    ).resolves.toEqual({
      clerkUserId: "user_ops",
      email: "listed@beautyco.example",
    });
  });

  it("falls back to the session claims when the Clerk user has no address", async () => {
    getUserMock.mockResolvedValue({
      primaryEmailAddress: null,
      emailAddresses: [],
    });

    await expect(
      actorFromAdminAuth(adminArgs(), {
        userId: "user_ops",
        sessionClaims: { primary_email_address: "claims@beautyco.example" },
      }),
    ).resolves.toEqual({
      clerkUserId: "user_ops",
      email: "claims@beautyco.example",
    });
  });

  it("still identifies the actor when the Clerk lookup throws", async () => {
    getUserMock.mockRejectedValue(new Error("Clerk API unavailable"));

    await expect(
      actorFromAdminAuth(adminArgs(), {
        userId: "user_ops",
        sessionClaims: { email: "claims@beautyco.example" },
      }),
    ).resolves.toEqual({
      clerkUserId: "user_ops",
      email: "claims@beautyco.example",
    });
  });

  it("records a null email when neither Clerk nor the claims expose one", async () => {
    getUserMock.mockRejectedValue(new Error("Clerk API unavailable"));

    await expect(
      actorFromAdminAuth(adminArgs(), {
        userId: "user_ops",
        sessionClaims: { email: "   " },
      }),
    ).resolves.toEqual({
      clerkUserId: "user_ops",
      email: null,
    });
  });
});

function adminArgs(): Parameters<typeof actorFromAdminAuth>[0] {
  const request = new Request("https://analytics.example.com/protected/admin", {
    method: "POST",
  });
  return {
    request,
    url: new URL(request.url),
    params: {},
    pattern: "/protected/admin",
    context: new RouterContextProvider(),
  };
}
