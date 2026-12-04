import { hasAnyAppAccessScope } from "~/lib/auth/access-scopes.server";
import type { AppAccessScope } from "~/lib/auth/access-scopes.types";

const ADMIN_MUTATION_ACCESS_SCOPES: ReadonlyArray<AppAccessScope> = [
  "admin",
  "marketer",
];

export interface AdminMutationAccessEnv {
  nodeEnv: string | undefined;
  vercelEnv: string | undefined;
}

export interface AdminMutationAccessOptions {
  denialMessage: string;
}

export interface AdminMutationAccessResult {
  canMutate: boolean;
  denialMessage: string | null;
}

export function resolveAdminMutationAccess(
  auth: unknown,
  env: AdminMutationAccessEnv = readAdminMutationAccessEnv(),
  options: AdminMutationAccessOptions = {
    denialMessage: "Your account cannot change this admin area.",
  },
): AdminMutationAccessResult {
  if (env.nodeEnv === "development") {
    return { canMutate: true, denialMessage: null };
  }
  if (!isRecord(auth)) {
    return { canMutate: false, denialMessage: options.denialMessage };
  }
  if (env.vercelEnv === "preview") {
    if (typeof auth["userId"] !== "string") {
      return { canMutate: false, denialMessage: options.denialMessage };
    }
    return { canMutate: true, denialMessage: null };
  }
  return {
    canMutate: hasTrustedAdminAccessScope(auth),
    denialMessage: options.denialMessage,
  };
}

function readAdminMutationAccessEnv(): AdminMutationAccessEnv {
  return {
    nodeEnv: process.env["NODE_ENV"],
    vercelEnv: process.env["VERCEL_ENV"],
  };
}

function hasTrustedAdminAccessScope(auth: Record<string, unknown>): boolean {
  return hasAnyAppAccessScope(auth, ADMIN_MUTATION_ACCESS_SCOPES);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
