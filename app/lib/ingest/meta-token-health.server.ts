/**
 * Meta system-user token health helper.
 *
 * This is deliberately read-only. The production Meta system-user token is a
 * manually managed, non-expiring token; the app must not exchange it through
 * `/oauth/access_token` or write a replacement back to Bitwarden.
 */

import { pathToFileURL } from "node:url";
import {
  debugMetaAccessToken,
  fetchInsights,
  resolveMetaEnv,
  resolveMetaTokenDebugEnv,
} from "./meta-marketing-client.server";
import type {
  MetaTokenDebugStatus,
  ResolvedMetaTokenDebugEnv,
} from "./meta-marketing-client.types";

const SECONDS_PER_DAY = 86_400;
const DEFAULT_SMOKE_TEST_LOOKBACK_DAYS = 7;
const MANUAL_ROTATION_REQUIRED_MESSAGE =
  "Meta access token is not valid; manual rotation is required";

export interface MetaTokenHealthDependencies {
  debugToken: (env: ResolvedMetaTokenDebugEnv) => Promise<MetaTokenDebugStatus>;
  smokeTest: (accessToken: string) => Promise<void>;
  now: () => number;
}

export interface MetaTokenHealthOptions {
  smokeTest?: boolean | undefined;
  dependencies?: Partial<MetaTokenHealthDependencies> | undefined;
}

export interface MetaTokenHealthValidResult {
  status: "valid";
  expiresAt: number | null;
  expiresInSeconds: number | null;
  scopesCount: number;
  smokeTested: boolean;
}

export class MetaTokenManualRotationRequiredError extends Error {
  constructor() {
    super(MANUAL_ROTATION_REQUIRED_MESSAGE);
    this.name = "MetaTokenManualRotationRequiredError";
  }
}

function resolveDependencies(
  overrides: Partial<MetaTokenHealthDependencies> | undefined,
): MetaTokenHealthDependencies {
  return {
    debugToken: overrides?.debugToken ?? debugMetaAccessToken,
    smokeTest: overrides?.smokeTest ?? smokeTestMetaAccess,
    now: overrides?.now ?? Date.now,
  };
}

function secondsUntilExpiry(expiresAt: number, nowMs: number): number {
  return Math.max(0, expiresAt - Math.floor(nowMs / 1_000));
}

function formatExpiry(expiresInSeconds: number | null): string {
  if (expiresInSeconds === null) return "never";
  const days: number = Math.floor(expiresInSeconds / SECONDS_PER_DAY);
  const hours: number = Math.floor(
    (expiresInSeconds % SECONDS_PER_DAY) / 3_600,
  );
  return `${days}d ${hours}h`;
}

function isoDateDaysAgo(nowMs: number, daysAgo: number): string {
  const date = new Date(nowMs - daysAgo * SECONDS_PER_DAY * 1_000);
  return date.toISOString().slice(0, 10);
}

async function smokeTestMetaAccess(accessToken: string): Promise<void> {
  const baseEnv = resolveMetaEnv();
  const nowMs: number = Date.now();
  const since: string = isoDateDaysAgo(nowMs, DEFAULT_SMOKE_TEST_LOOKBACK_DAYS);
  const until: string = isoDateDaysAgo(nowMs, 1);
  await fetchInsights(
    {
      ...baseEnv,
      accessToken,
    },
    { since, until },
  );
}

export async function runMetaTokenHealthCheck(
  options: MetaTokenHealthOptions = {},
): Promise<MetaTokenHealthValidResult> {
  const env = resolveMetaTokenDebugEnv();
  const dependencies = resolveDependencies(options.dependencies);
  const shouldSmokeTest: boolean = options.smokeTest ?? false;

  console.log(
    `[meta-token-health] checking Meta system-user token using Graph ${env.apiVersion} ...`,
  );
  const status: MetaTokenDebugStatus = await dependencies.debugToken(env);
  if (!status.isValid) {
    throw new MetaTokenManualRotationRequiredError();
  }

  const expiresInSeconds: number | null =
    status.expiresAt === 0
      ? null
      : secondsUntilExpiry(status.expiresAt, dependencies.now());
  console.log(
    `[meta-token-health] token is valid; expiresIn=${formatExpiry(expiresInSeconds)} scopes=${status.scopes.length}.`,
  );

  if (shouldSmokeTest) {
    await dependencies.smokeTest(env.accessToken);
    console.log("[meta-token-health] smoke test completed successfully.");
  }

  return {
    status: "valid",
    expiresAt: status.expiresAt === 0 ? null : status.expiresAt,
    expiresInSeconds,
    scopesCount: status.scopes.length,
    smokeTested: shouldSmokeTest,
  };
}

const entryArg: string | undefined = process.argv[1];
const isDirectInvocation =
  entryArg !== undefined && import.meta.url === pathToFileURL(entryArg).href;

if (isDirectInvocation) {
  void (async (): Promise<void> => {
    try {
      await runMetaTokenHealthCheck({ smokeTest: true });
    } catch (error: unknown) {
      const message: string =
        error instanceof Error ? error.message : String(error);
      console.error(`[meta-token-health] failed: ${message}`);
      process.exit(1);
    }
  })();
}
