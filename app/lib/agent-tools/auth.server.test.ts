import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  AGENT_TOOLS_TOKEN_ENV_VARS,
  requireAgentToolsAuth,
} from "./auth.server";

function makeRequest(authorization?: string): Request {
  return new Request("https://example.invalid/api/agent-tools/test", {
    headers: authorization === undefined ? {} : { authorization },
  });
}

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

describe("requireAgentToolsAuth", () => {
  it("accepts each consumer token independently", () => {
    process.env["AGENT_TOOLS_TOKEN_MANAGED"] = "managed-token";
    process.env["AGENT_TOOLS_TOKEN_SLACK"] = "slack-token";
    process.env["AGENT_TOOLS_TOKEN_CODEX"] = "codex-token";

    expect(
      requireAgentToolsAuth(makeRequest("Bearer managed-token")),
    ).toBeNull();
    expect(requireAgentToolsAuth(makeRequest("Bearer slack-token"))).toBeNull();
    expect(requireAgentToolsAuth(makeRequest("Bearer codex-token"))).toBeNull();
  });

  it("rejects the other consumer's revoked token when only one is configured", () => {
    process.env["AGENT_TOOLS_TOKEN_MANAGED"] = "managed-token";

    const response: Response | null = requireAgentToolsAuth(
      makeRequest("Bearer slack-token"),
    );

    expect(response?.status).toBe(401);
  });

  it("treats blank-string tokens as not configured and fails closed", async () => {
    process.env["AGENT_TOOLS_TOKEN_MANAGED"] = "  ";

    const response: Response | null = requireAgentToolsAuth(
      makeRequest("Bearer   "),
    );

    expect(response?.status).toBe(401);
    const body: unknown = await response?.json();
    expect(body).toEqual({
      success: false,
      error: "agent tools tokens not configured",
    });
  });

  it("rejects a matching token with the wrong scheme", () => {
    process.env["AGENT_TOOLS_TOKEN_MANAGED"] = "managed-token";

    expect(requireAgentToolsAuth(makeRequest("managed-token"))?.status).toBe(
      401,
    );
    expect(requireAgentToolsAuth(makeRequest())?.status).toBe(401);
  });
});
