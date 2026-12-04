import { describe, expect, it } from "vitest";

import {
  actorDisplayName,
  emailFromClaims,
  emailFromClerkUser,
} from "./audit-identity";

describe("admin audit identity", () => {
  it("uses the Clerk backend user's primary email address", () => {
    expect(
      emailFromClerkUser({
        primaryEmailAddress: { emailAddress: " ops@example.com " },
        emailAddresses: [{ emailAddress: "fallback@example.com" }],
      }),
    ).toBe("ops@example.com");
  });

  it("falls back through Clerk email claim shapes", () => {
    expect(
      emailFromClaims({
        metadata: { role: "admin" },
        primaryEmail: "ops@example.com",
      }),
    ).toBe("ops@example.com");
    expect(
      emailFromClaims({
        primary_email_address: "ops-alt@example.com",
      }),
    ).toBe("ops-alt@example.com");
  });

  it("displays the Clerk user id when historical rows have no email", () => {
    expect(actorDisplayName({ email: null, clerkUserId: "user_123" })).toBe(
      "user_123",
    );
  });
});
