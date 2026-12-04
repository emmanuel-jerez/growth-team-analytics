import { hasAnyAppAccessScope } from "~/lib/auth/access-scopes.server";
import type { AppAccessScope } from "~/lib/auth/access-scopes.types";

const UNIT_DEMAND_MUTATION_ACCESS_SCOPES: ReadonlyArray<AppAccessScope> = [
  "unit_demand",
  "admin",
];

export interface UnitDemandMutationAccessEnv {
  nodeEnv: string | undefined;
  vercelEnv: string | undefined;
}

export interface UnitDemandMutationAccessResult {
  canMutate: boolean;
  denialMessage: string | null;
}

const DEFAULT_DENIAL_MESSAGE =
  "Your account cannot change unit demand forecasts.";

export function resolveUnitDemandMutationAccess(
  auth: unknown,
  env: UnitDemandMutationAccessEnv = readUnitDemandMutationAccessEnv(),
): UnitDemandMutationAccessResult {
  if (env.nodeEnv === "development") {
    return { canMutate: true, denialMessage: null };
  }
  if (!isRecord(auth)) {
    return { canMutate: false, denialMessage: DEFAULT_DENIAL_MESSAGE };
  }
  if (env.vercelEnv === "preview") {
    if (typeof auth["userId"] !== "string") {
      return { canMutate: false, denialMessage: DEFAULT_DENIAL_MESSAGE };
    }
    return { canMutate: true, denialMessage: null };
  }

  return {
    canMutate: hasUnitDemandAccessScope(auth),
    denialMessage: DEFAULT_DENIAL_MESSAGE,
  };
}

function readUnitDemandMutationAccessEnv(): UnitDemandMutationAccessEnv {
  return {
    nodeEnv: process.env["NODE_ENV"],
    vercelEnv: process.env["VERCEL_ENV"],
  };
}

function hasUnitDemandAccessScope(auth: Record<string, unknown>): boolean {
  return hasAnyAppAccessScope(auth, UNIT_DEMAND_MUTATION_ACCESS_SCOPES);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
