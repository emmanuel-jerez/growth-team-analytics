/**
 * Agent tool: ingest health — recent `ingest_runs`, Meta token health, and
 * Meta URL-spend coverage diagnostics. Agents must consult this before
 * trusting numbers from the other tools ("trust today's numbers or not").
 *
 * Read-only. Auth: `Authorization: Bearer` with a dedicated agent tools
 * consumer token; see `docs/agent-tools.md`. Query params: optional `days`
 * lookback (default 7, maximum 30).
 */

import { requireAgentToolsAuth } from "~/lib/agent-tools/auth.server";
import {
  fetchIngestHealthReport,
  INGEST_HEALTH_DEFAULT_LOOKBACK_DAYS,
  INGEST_HEALTH_MAX_LOOKBACK_DAYS,
} from "~/lib/agent-tools/ingest-health.server";
import { agentToolError, agentToolSuccess } from "~/lib/agent-tools/responses";

const PUBLIC_FAILURE_ERROR = "ingest health lookup failed";

export async function loader({
  request,
}: {
  request: Request;
}): Promise<Response> {
  const unauthorized: Response | null = requireAgentToolsAuth(request);
  if (unauthorized !== null) return unauthorized;

  const daysParam: string | null = new URL(request.url).searchParams.get(
    "days",
  );
  const lookbackDays: number | null = parseLookbackDays(daysParam);
  if (lookbackDays === null) {
    return agentToolError(
      `days must be an integer between 1 and ${String(INGEST_HEALTH_MAX_LOOKBACK_DAYS)}`,
      400,
    );
  }

  try {
    return agentToolSuccess(await fetchIngestHealthReport(lookbackDays));
  } catch (error: unknown) {
    logRouteError(error);
    return agentToolError(PUBLIC_FAILURE_ERROR, 500);
  }
}

function parseLookbackDays(value: string | null): number | null {
  if (value === null || value.trim() === "") {
    return INGEST_HEALTH_DEFAULT_LOOKBACK_DAYS;
  }
  if (!/^\d+$/.test(value)) return null;
  const parsed: number = Number(value);
  if (parsed < 1 || parsed > INGEST_HEALTH_MAX_LOOKBACK_DAYS) {
    return null;
  }
  return parsed;
}

function logRouteError(error: unknown): void {
  const message: string =
    error instanceof Error ? error.message : String(error);
  console.error(`[agent-tools/ingest-health] failed: ${message}`);
}
