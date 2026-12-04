/**
 * Types for checked-in Anthropic Managed Agent definitions.
 *
 * Each definition is the source of truth for one server-hosted agent
 * (same philosophy as migrations): `pnpm managed-agents:sync` creates or
 * updates the remote agent objects from these files. Schedules are recorded
 * here as config only — the sync script never creates or activates a
 * scheduled deployment. Go-live is MR 3's isolated step; see
 * `docs/managed-agents.md`.
 */

/**
 * Cron schedule for the agent's scheduled deployment. Informational in this
 * repo until go-live: the sync script validates but never applies it.
 */
export interface ManagedAgentSchedule {
  /** POSIX cron expression (minute hour day-of-month month day-of-week). */
  cronExpression: string;
  /** IANA timezone identifier. Keep `Etc/UTC` — ingest crons are UTC. */
  timezone: string;
  /**
   * The `user.message` text each scheduled firing starts the session with.
   */
  kickoffMessage: string;
}

/**
 * Anthropic prebuilt agent toolset reference (wire shape for
 * `POST /v1/agents` `tools[]`). Enable tools narrowly: these agents only
 * need enough to call the app's read-only HTTP endpoints.
 */
export interface AgentToolsetTool {
  type: "agent_toolset_20260401";
  default_config: { enabled: boolean };
  configs: { name: string; enabled: boolean }[];
}

export type ManagedAgentTool = AgentToolsetTool;

/**
 * Reasoning effort the agent runs at. Agent-level configuration only: an
 * effort set on a per-session model override is ignored, so this definition
 * is the only place it can be chosen.
 */
export type ManagedAgentEffort = "low" | "medium" | "high" | "xhigh" | "max";

/**
 * Model config wire shape (`POST /v1/agents` `model`). The bare-string form
 * accepts every server default; the object form pins one explicitly. Written
 * as a type alias rather than an interface so it stays assignable to
 * `Record<string, unknown>` for the diff normalizer in `sync-plan.ts`.
 */
export type ManagedAgentModel = {
  /** Claude model ID, for example `claude-opus-5`. */
  id: string;
  /** Reasoning effort; omitted means whatever the server defaults to. */
  effort?: ManagedAgentEffort;
};

export interface ManagedAgentDefinition {
  /** Unique agent name — the sync script matches remote agents by name. */
  name: string;
  /** Short human description stored on the remote agent object. */
  description: string;
  /** Claude model ID, or a model config pinning non-default fields. */
  model: string | ManagedAgentModel;
  /** Full system prompt. */
  system: string;
  /** Tool configuration synced to the remote agent object. */
  tools: ManagedAgentTool[];
  /** Recorded schedule; applied only at go-live (MR 3), never by sync. */
  schedule: ManagedAgentSchedule;
}
