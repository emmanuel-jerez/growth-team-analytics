interface ClerkAuditUser {
  primaryEmailAddress: { emailAddress: string } | null;
  emailAddresses: readonly { emailAddress: string }[];
}

export function actorDisplayName(input: {
  email: string | null;
  clerkUserId: string | null;
}): string {
  return input.email ?? input.clerkUserId ?? "Unknown actor";
}

export function emailFromClaims(claims: unknown): string | null {
  if (!isRecord(claims)) return null;
  for (const key of [
    "email",
    "primaryEmail",
    "primary_email",
    "primary_email_address",
    "primaryEmailAddress",
  ]) {
    const email = normalizeEmail(claims[key]);
    if (email !== null) return email;
  }
  return null;
}

export function emailFromClerkUser(user: ClerkAuditUser | null): string | null {
  if (user === null) return null;
  const primaryEmail = normalizeEmail(user.primaryEmailAddress?.emailAddress);
  if (primaryEmail !== null) return primaryEmail;
  for (const emailAddress of user.emailAddresses) {
    const email = normalizeEmail(emailAddress.emailAddress);
    if (email !== null) return email;
  }
  return null;
}

function normalizeEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
