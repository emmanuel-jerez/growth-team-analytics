import { clerkClient } from "@clerk/react-router/server";
import type { User } from "@clerk/react-router/server";

import { emailFromClaims, emailFromClerkUser } from "./audit-identity";

export interface AdminAuditActor {
  clerkUserId: string;
  email: string | null;
}

export async function actorFromAdminAuth(
  args: Parameters<typeof clerkClient>[0],
  auth: unknown,
): Promise<AdminAuditActor | null> {
  if (process.env["NODE_ENV"] === "development") {
    return {
      clerkUserId: "local-dev",
      email: "local-dev@beautyco.local",
    };
  }

  if (!isRecord(auth)) return null;
  const userId = auth["userId"];
  if (typeof userId !== "string") return null;
  const user = await clerkUserFromAuth(args, userId);
  return {
    clerkUserId: userId,
    email: emailFromClerkUser(user) ?? emailFromClaims(auth["sessionClaims"]),
  };
}

async function clerkUserFromAuth(
  args: Parameters<typeof clerkClient>[0],
  userId: string,
): Promise<User | null> {
  try {
    return await clerkClient(args).users.getUser(userId);
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
