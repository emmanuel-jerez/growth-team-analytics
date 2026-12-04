/**
 * Bearer-token guard for the agent tool endpoints.
 *
 * Each consumer gets its own token so it can be rotated or revoked
 * independently: `AGENT_TOOLS_TOKEN_MANAGED` (Anthropic Managed Agents),
 * `AGENT_TOOLS_TOKEN_SLACK` (Claude Tag / Slack Access bundle), and
 * `AGENT_TOOLS_TOKEN_CODEX` (local Codex MCP adapter). Token values live in
 * Bitwarden Secrets Manager; see `docs/agent-tools.md` for the rotation
 * procedure. Fails closed when no token is configured. Never uses Clerk
 * session auth.
 */

import { timingSafeEqual } from "node:crypto";

import { agentToolError } from "./responses";

export const AGENT_TOOLS_TOKEN_ENV_VARS = [
  "AGENT_TOOLS_TOKEN_MANAGED",
  "AGENT_TOOLS_TOKEN_SLACK",
  "AGENT_TOOLS_TOKEN_CODEX",
] as const;

/**
 * Returns `null` when the request carries a valid bearer token, otherwise a
 * ready-to-return 401 `Response`. Route loaders must return the response
 * unchanged so the failure path keeps the shared envelope and cache headers.
 */
export function requireAgentToolsAuth(request: Request): Response | null {
  const configuredTokens: string[] = AGENT_TOOLS_TOKEN_ENV_VARS.map(
    (name) => process.env[name],
  ).filter(
    (value): value is string => value !== undefined && value.trim() !== "",
  );

  if (configuredTokens.length === 0) {
    console.warn(
      "[agent-tools] no agent tools token is configured; refusing to serve",
    );
    return agentToolError("agent tools tokens not configured", 401);
  }

  const authHeader: string = request.headers.get("authorization") ?? "";
  for (const token of configuredTokens) {
    if (constantTimeEqual(authHeader, `Bearer ${token}`)) {
      return null;
    }
  }

  return agentToolError("unauthorized", 401);
}

/**
 * Constant-time string comparison that prevents timing side-channel attacks.
 * Pads the shorter input so `timingSafeEqual` always receives equal-length
 * buffers, then verifies lengths match afterward.
 */
function constantTimeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  const maxLen = Math.max(bufA.length, bufB.length);
  const paddedA = Buffer.alloc(maxLen);
  const paddedB = Buffer.alloc(maxLen);
  bufA.copy(paddedA);
  bufB.copy(paddedB);
  return timingSafeEqual(paddedA, paddedB) && bufA.length === bufB.length;
}
