/**
 * Guardrail: every `api.agent-tools.*` route registered in `app/routes.ts`
 * must fail closed on auth and must never return a public-cacheable
 * `Cache-Control`. Agent tool routes are resource routes (the loader
 * `Response` is served as-is, no `headers` export applies), so this asserts
 * on actual loader responses per `docs/route-cache-policy.md`.
 */

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AGENT_TOOLS_TOKEN_ENV_VARS } from "~/lib/agent-tools/auth.server";

const HERE: string = dirname(fileURLToPath(import.meta.url));
const ROUTES_CONFIG_PATH: string = resolve(HERE, "../routes.ts");
const EXPECTED_ROUTE_COUNT = 4;

type RouteLoader = (args: { request: Request }) => Promise<Response>;

function readAgentToolRouteFiles(): string[] {
  const source: string = readFileSync(ROUTES_CONFIG_PATH, "utf8");
  const pattern: RegExp = /"(routes\/api\.agent-tools\.[^"]+)"/g;
  const files: string[] = [];
  let match: RegExpExecArray | null = pattern.exec(source);
  while (match !== null) {
    const captured: string | undefined = match[1];
    if (captured !== undefined) {
      files.push(captured);
    }
    match = pattern.exec(source);
  }
  return files;
}

function toImportSpecifier(routeFile: string): string {
  const stripped: string = routeFile
    .replace(/^routes\//, "")
    .replace(/\.tsx?$/, "");
  return `./${stripped}`;
}

function isRouteLoader(value: unknown): value is RouteLoader {
  return typeof value === "function";
}

async function importLoader(routeFile: string): Promise<RouteLoader> {
  const mod: Record<string, unknown> = await import(
    toImportSpecifier(routeFile)
  );
  const loaderExport: unknown = mod["loader"];
  if (!isRouteLoader(loaderExport)) {
    throw new Error(`${routeFile} exports no loader function`);
  }
  return loaderExport;
}

function makeRequest(headers: Record<string, string> = {}): {
  request: Request;
} {
  return {
    request: new Request("https://example.invalid/agent-tools-test", {
      headers,
    }),
  };
}

const agentToolRouteFiles: string[] = readAgentToolRouteFiles();
const savedTokens: Map<string, string | undefined> = new Map();

beforeEach(() => {
  for (const name of AGENT_TOOLS_TOKEN_ENV_VARS) {
    savedTokens.set(name, process.env[name]);
    delete process.env[name];
  }
});

afterEach(() => {
  for (const name of AGENT_TOOLS_TOKEN_ENV_VARS) {
    const saved: string | undefined = savedTokens.get(name);
    if (saved === undefined) {
      delete process.env[name];
    } else {
      process.env[name] = saved;
    }
  }
});

describe("agent tool routes", () => {
  it("discovers the agent tool routes from app/routes.ts", () => {
    expect(agentToolRouteFiles).toHaveLength(EXPECTED_ROUTE_COUNT);
  });

  it.each(agentToolRouteFiles)(
    "%s fails closed with private, no-store when no token is configured",
    async (routeFile: string) => {
      const loader: RouteLoader = await importLoader(routeFile);

      const response: Response = await loader(
        makeRequest({ authorization: "Bearer anything" }),
      );

      expect(response.status).toBe(401);
      expect(response.headers.get("Cache-Control")).toBe("private, no-store");
      const body: unknown = await response.json();
      expect(body).toEqual({
        success: false,
        error: "agent tools tokens not configured",
      });
    },
  );

  it.each(agentToolRouteFiles)(
    "%s rejects a wrong bearer token with private, no-store",
    async (routeFile: string) => {
      process.env["AGENT_TOOLS_TOKEN_MANAGED"] = "managed-token";
      process.env["AGENT_TOOLS_TOKEN_SLACK"] = "slack-token";
      const loader: RouteLoader = await importLoader(routeFile);

      const response: Response = await loader(
        makeRequest({ authorization: "Bearer wrong-token" }),
      );

      expect(response.status).toBe(401);
      expect(response.headers.get("Cache-Control")).toBe("private, no-store");
      const body: unknown = await response.json();
      expect(body).toEqual({ success: false, error: "unauthorized" });
    },
  );

  it.each(agentToolRouteFiles)(
    "%s rejects a missing Authorization header",
    async (routeFile: string) => {
      process.env["AGENT_TOOLS_TOKEN_MANAGED"] = "managed-token";
      const loader: RouteLoader = await importLoader(routeFile);

      const response: Response = await loader(makeRequest());

      expect(response.status).toBe(401);
      expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    },
  );
});
