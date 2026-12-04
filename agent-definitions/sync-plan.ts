/**
 * Pure planning logic for `pnpm managed-agents:sync`: compares checked-in
 * definitions against the remote agent objects and decides which agents to
 * create, update, or leave alone. Kept free of I/O so it is unit-testable.
 */

import type {
  ManagedAgentDefinition,
  ManagedAgentModel,
} from "./managed-agents.types";

/** Normalized view of a remote agent, as returned by the Anthropic API. */
export interface RemoteAgent {
  id: string;
  /**
   * Decimal string, carried losslessly as a defensive guard. Anthropic's
   * docs implied huge numeric timestamps (beyond `Number.MAX_SAFE_INTEGER`);
   * observed live values are small integers such as `1`. Strings stay
   * correct either way.
   */
  version: string;
  name: string;
  description: string;
  model: string;
  system: string;
  tools: unknown;
}

/**
 * Write gate for the sync CLI. Only an explicit `--yes` applies; `--dry-run`
 * always wins so a confused `--dry-run --yes` invocation stays read-only,
 * and a bare invocation is plan-only. Pure so the gate is unit-testable.
 */
export type SyncMode = "dry-run" | "plan-only" | "apply";

export function resolveSyncMode(argv: readonly string[]): SyncMode {
  if (argv.includes("--dry-run")) {
    return "dry-run";
  }
  if (argv.includes("--yes")) {
    return "apply";
  }
  return "plan-only";
}

export type SyncAction =
  | { type: "create"; definition: ManagedAgentDefinition }
  | {
      type: "update";
      agentId: string;
      currentVersion: string;
      definition: ManagedAgentDefinition;
    }
  | { type: "skip"; agentId: string; name: string };

/**
 * One line of the printed plan. The model goes through `canonicalModel`
 * because a definition may carry a config object rather than a bare string:
 * interpolating that directly prints `[object Object]`, and this line is the
 * human-facing artifact `docs/managed-agents.md` tells you to read before
 * applying. Lives here rather than in `sync.ts` so it is testable without
 * importing that module's top-level `main()`.
 */
export function describeAction(action: SyncAction): string {
  switch (action.type) {
    case "create":
      return `create  ${action.definition.name} (model ${canonicalModel(action.definition.model)})`;
    case "update":
      return `update  ${action.definition.name} (agent ${action.agentId}, from version ${action.currentVersion})`;
    case "skip":
      return `skip    ${action.name} (agent ${action.agentId} already matches)`;
  }
}

/**
 * Builds the sync plan. Matches definitions to remote agents by name.
 * Throws on duplicate names on either side — a duplicate would make the
 * match ambiguous and risk updating the wrong agent.
 */
export function planSync(
  definitions: readonly ManagedAgentDefinition[],
  remoteAgents: readonly RemoteAgent[],
): SyncAction[] {
  assertUniqueNames(
    definitions.map((definition) => definition.name),
    "checked-in definitions",
  );
  const managedNames = new Set(definitions.map((d) => d.name));
  assertUniqueNames(
    remoteAgents
      .map((agent) => agent.name)
      .filter((name) => managedNames.has(name)),
    "remote agents",
  );

  const remoteByName = new Map<string, RemoteAgent>(
    remoteAgents.map((agent) => [agent.name, agent]),
  );

  return definitions.map((definition): SyncAction => {
    const remote = remoteByName.get(definition.name);
    if (remote === undefined) {
      return { type: "create", definition };
    }
    if (definitionMatchesRemote(definition, remote)) {
      return { type: "skip", agentId: remote.id, name: definition.name };
    }
    return {
      type: "update",
      agentId: remote.id,
      currentVersion: remote.version,
      definition,
    };
  });
}

/**
 * True when the remote agent already carries the definition's synced fields.
 * Only compares fields the sync writes; the schedule is deliberately not
 * synced (see `docs/managed-agents.md`). Tool comparison is structural via
 * canonical JSON, so a remote-side representation difference at worst causes
 * a redundant update (a new version), never a missed one.
 */
export function definitionMatchesRemote(
  definition: ManagedAgentDefinition,
  remote: RemoteAgent,
): boolean {
  return (
    canonicalModel(definition.model) === remote.model &&
    definition.system === remote.system &&
    definition.description === remote.description &&
    canonicalJson(stripDefaultPermissionPolicies(definition.tools)) ===
      canonicalJson(stripDefaultPermissionPolicies(remote.tools))
  );
}

/**
 * Server-populated model defaults, verified against the live API
 * (2026-07-23) for an agent created with a bare model string: the echo comes
 * back as `{id, speed: "standard", effort: {type: "xhigh"}}`. Fields matching
 * these defaults are stripped before diffing so a no-op sync plans skip,
 * while a non-default value (`speed: "fast"`, or an effort a definition pins
 * deliberately) stays visible and is repaired by an update.
 *
 * These were observed on Opus 4.x agents. A definition that pins the field
 * itself does not depend on them; one that omits the field does, so re-check
 * this table if a no-op sync ever plans a model update after a model change.
 */
const MODEL_FIELD_DEFAULTS: Record<string, string> = {
  speed: '"standard"',
  effort: '{"type":"xhigh"}',
};

/**
 * Canonical string form of a model config for diffing, applied to **both**
 * sides so the comparison is symmetric. A config carrying only `id` plus
 * server defaults reduces to the bare model string; anything else must
 * compare unequal to a bare string so the drift is repaired by an update,
 * never skipped. `effort` is accepted in either wire form — a definition
 * writes the `"high"` shorthand, the API echoes `{type: "high"}` — and both
 * reduce to the object form.
 */
export function canonicalModel(
  model: string | ManagedAgentModel | Record<string, unknown>,
): string {
  if (typeof model === "string") {
    return model;
  }
  const remaining: Record<string, unknown> = {};
  for (const [key, rawValue] of Object.entries(model)) {
    const value =
      key === "effort" && typeof rawValue === "string"
        ? { type: rawValue }
        : rawValue;
    if (MODEL_FIELD_DEFAULTS[key] === canonicalJson(value)) {
      continue;
    }
    remaining[key] = value;
  }
  const id = remaining["id"];
  if (Object.keys(remaining).length === 1 && typeof id === "string") {
    return id;
  }
  return canonicalJson(remaining);
}

const ALWAYS_ALLOW_POLICY_JSON = '{"type":"always_allow"}';

/**
 * Strips `permission_policy` entries that equal the server default
 * (`{type: "always_allow"}`) at every depth before diffing tools. Verified
 * against the live API (2026-07-23): the server populates that default on
 * `default_config` and every per-tool config when echoing an agent back, so
 * without stripping, every no-op sync would plan an update forever. A
 * non-default policy (`always_ask`) is preserved and stays visible to the
 * diff. Applied to both sides so an explicitly-written `always_allow` in a
 * definition also compares equal.
 */
export function stripDefaultPermissionPolicies(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripDefaultPermissionPolicies);
  }
  if (value !== null && typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, entryValue] of Object.entries(value)) {
      if (
        key === "permission_policy" &&
        canonicalJson(entryValue) === ALWAYS_ALLOW_POLICY_JSON
      ) {
        continue;
      }
      result[key] = stripDefaultPermissionPolicies(entryValue);
    }
    return result;
  }
  return value;
}

function assertUniqueNames(names: readonly string[], label: string): void {
  const seen = new Set<string>();
  for (const name of names) {
    if (seen.has(name)) {
      throw new Error(`Duplicate agent name "${name}" among ${label}`);
    }
    seen.add(name);
  }
}

/** JSON serialization with object keys sorted at every depth. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeysDeep(value));
}

function sortKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortKeysDeep);
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value).sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    return Object.fromEntries(
      entries.map(([key, entryValue]) => [key, sortKeysDeep(entryValue)]),
    );
  }
  return value;
}
