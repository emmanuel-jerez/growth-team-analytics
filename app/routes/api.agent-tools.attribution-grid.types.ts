import type { AgentToolResponse } from "~/lib/agent-tools/agent-tools.types";
import type { AttributionGridSlice } from "~/lib/agent-tools/attribution-grid.server";

export type AgentToolsAttributionGridResponse =
  AgentToolResponse<AttributionGridSlice>;
