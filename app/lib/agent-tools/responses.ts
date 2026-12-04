/**
 * JSON response helpers for the agent tool endpoints.
 *
 * Every response — success or failure — carries
 * `Cache-Control: private, no-store` per `docs/route-cache-policy.md`. These
 * endpoints serve revenue data to authenticated agents and must never be
 * edge-cacheable.
 */

import type { AgentToolResponse } from "./agent-tools.types";

const AGENT_TOOLS_CACHE_CONTROL = "private, no-store";

export function agentToolJson<T>(
  body: AgentToolResponse<T>,
  status: number,
): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": AGENT_TOOLS_CACHE_CONTROL },
  });
}

export function agentToolSuccess<T>(data: T): Response {
  return agentToolJson<T>({ success: true, data }, 200);
}

export function agentToolError(error: string, status: number): Response {
  return agentToolJson<never>({ success: false, error }, status);
}
