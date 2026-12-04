import type { AgentToolResponse } from "~/lib/agent-tools/agent-tools.types";
import type { DailySummaryWindow } from "~/lib/agent-tools/daily-summary.server";

export type AgentToolsDailySummaryResponse =
  AgentToolResponse<DailySummaryWindow>;
