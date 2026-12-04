/**
 * Agent tool: daily summary window (per-day totals, MER, contribution
 * margin) over an inclusive date range.
 *
 * Read-only. Auth: `Authorization: Bearer` with a dedicated agent tools
 * consumer token; see `docs/agent-tools.md`. Query params: `since`, `until`
 * (ISO dates, at most 92 days).
 */

import { requireAgentToolsAuth } from "~/lib/agent-tools/auth.server";
import {
  DAILY_SUMMARY_MAX_DAYS,
  fetchDailySummaryWindow,
} from "~/lib/agent-tools/daily-summary.server";
import { parseAgentToolDateRange } from "~/lib/agent-tools/date-range";
import { agentToolError, agentToolSuccess } from "~/lib/agent-tools/responses";

const PUBLIC_FAILURE_ERROR = "daily summary lookup failed";

export async function loader({
  request,
}: {
  request: Request;
}): Promise<Response> {
  const unauthorized: Response | null = requireAgentToolsAuth(request);
  if (unauthorized !== null) return unauthorized;

  const rangeResult = parseAgentToolDateRange(
    new URL(request.url).searchParams,
    DAILY_SUMMARY_MAX_DAYS,
  );
  if (!rangeResult.ok) return agentToolError(rangeResult.error, 400);

  try {
    return agentToolSuccess(await fetchDailySummaryWindow(rangeResult.range));
  } catch (error: unknown) {
    logRouteError(error);
    return agentToolError(PUBLIC_FAILURE_ERROR, 500);
  }
}

function logRouteError(error: unknown): void {
  const message: string =
    error instanceof Error ? error.message : String(error);
  console.error(`[agent-tools/daily-summary] failed: ${message}`);
}
