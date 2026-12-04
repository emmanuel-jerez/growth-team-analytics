import type { AgentToolResponse } from "~/lib/agent-tools/agent-tools.types";
import type { IngestHealthReport } from "~/lib/agent-tools/ingest-health.server";

export type AgentToolsIngestHealthResponse =
  AgentToolResponse<IngestHealthReport>;
