import type { AgentToolResponse } from "~/lib/agent-tools/agent-tools.types";
import type { ChannelTargetsLookup } from "~/lib/agent-tools/channel-targets.server";

export type AgentToolsChannelTargetsResponse =
  AgentToolResponse<ChannelTargetsLookup>;
