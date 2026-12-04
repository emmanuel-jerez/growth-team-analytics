/**
 * Registry of all checked-in Managed Agent definitions. The sync script
 * treats this list as the source of truth for what exists remotely.
 */

import { dailyBriefingAgent } from "./daily-briefing";
import { dataHealthWatchdogAgent } from "./data-health-watchdog";
import type { ManagedAgentDefinition } from "./managed-agents.types";

export const managedAgentDefinitions: readonly ManagedAgentDefinition[] = [
  dataHealthWatchdogAgent,
  dailyBriefingAgent,
];
