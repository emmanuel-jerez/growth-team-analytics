import { describe, expect, it } from "vitest";

import { dailyBriefingAgent } from "./daily-briefing";
import { managedAgentDefinitions } from "./index";
import type { ManagedAgentDefinition } from "./managed-agents.types";
import {
  canonicalJson,
  canonicalModel,
  describeAction,
  planSync,
  resolveSyncMode,
} from "./sync-plan";
import type { RemoteAgent } from "./sync-plan";

function makeDefinition(
  overrides: Partial<ManagedAgentDefinition> = {},
): ManagedAgentDefinition {
  return {
    name: "test-agent",
    description: "A test agent",
    model: "claude-opus-4-8",
    system: "You are a test agent.",
    tools: [
      {
        type: "agent_toolset_20260401",
        default_config: { enabled: false },
        configs: [{ name: "bash", enabled: true }],
      },
    ],
    schedule: {
      cronExpression: "0 15 * * *",
      timezone: "Etc/UTC",
      kickoffMessage: "Run.",
    },
    ...overrides,
  };
}

function makeRemote(overrides: Partial<RemoteAgent> = {}): RemoteAgent {
  const definition = makeDefinition();
  return {
    id: "agent_01",
    version: "1772585501101368014",
    name: definition.name,
    description: definition.description,
    model: canonicalModel(definition.model),
    system: definition.system,
    tools: definition.tools,
    ...overrides,
  };
}

describe("planSync", () => {
  it("creates agents that do not exist remotely", () => {
    const definition = makeDefinition();
    expect(planSync([definition], [])).toEqual([
      { type: "create", definition },
    ]);
  });

  it("skips agents whose remote config already matches", () => {
    expect(planSync([makeDefinition()], [makeRemote()])).toEqual([
      { type: "skip", agentId: "agent_01", name: "test-agent" },
    ]);
  });

  it("updates when the system prompt differs", () => {
    const definition = makeDefinition();
    const actions = planSync(
      [definition],
      [makeRemote({ system: "Old prompt." })],
    );
    expect(actions).toEqual([
      {
        type: "update",
        agentId: "agent_01",
        currentVersion: "1772585501101368014",
        definition,
      },
    ]);
  });

  it("updates when the model differs", () => {
    const actions = planSync(
      [makeDefinition()],
      [makeRemote({ model: "claude-opus-4-7" })],
    );
    expect(actions[0]?.type).toBe("update");
  });

  it("treats tools as equal regardless of object key order", () => {
    const remoteToolsWithReorderedKeys: unknown = JSON.parse(
      '[{"configs":[{"enabled":true,"name":"bash"}],"default_config":{"enabled":false},"type":"agent_toolset_20260401"}]',
    );
    const actions = planSync(
      [makeDefinition()],
      [makeRemote({ tools: remoteToolsWithReorderedKeys })],
    );
    expect(actions[0]?.type).toBe("skip");
  });

  it("skips when the remote tools only add default always_allow policies", () => {
    // The live API echoes tools back with permission_policy defaults
    // populated at every level; that must not read as drift.
    const remoteTools: unknown = JSON.parse(
      '[{"type":"agent_toolset_20260401","default_config":{"enabled":false,"permission_policy":{"type":"always_allow"}},"configs":[{"name":"bash","enabled":true,"permission_policy":{"type":"always_allow"}}]}]',
    );
    const actions = planSync(
      [makeDefinition()],
      [makeRemote({ tools: remoteTools })],
    );
    expect(actions[0]?.type).toBe("skip");
  });

  it("updates when a remote tool carries a non-default permission policy", () => {
    const remoteTools: unknown = JSON.parse(
      '[{"type":"agent_toolset_20260401","default_config":{"enabled":false},"configs":[{"name":"bash","enabled":true,"permission_policy":{"type":"always_ask"}}]}]',
    );
    const actions = planSync(
      [makeDefinition()],
      [makeRemote({ tools: remoteTools })],
    );
    expect(actions[0]?.type).toBe("update");
  });

  it("updates when a tool is actually different", () => {
    const remoteTools: unknown = JSON.parse(
      '[{"type":"agent_toolset_20260401","default_config":{"enabled":true},"configs":[]}]',
    );
    const actions = planSync(
      [makeDefinition()],
      [makeRemote({ tools: remoteTools })],
    );
    expect(actions[0]?.type).toBe("update");
  });

  it("ignores unmanaged remote agents", () => {
    const definition = makeDefinition();
    const unrelated = makeRemote({ id: "agent_02", name: "someone-else" });
    expect(planSync([definition], [unrelated])).toEqual([
      { type: "create", definition },
    ]);
  });

  it("throws on duplicate definition names", () => {
    expect(() =>
      planSync([makeDefinition(), makeDefinition()], []),
    ).toThrowError(/Duplicate agent name/);
  });

  it("throws when two remote agents share a managed name", () => {
    expect(() =>
      planSync(
        [makeDefinition()],
        [makeRemote(), makeRemote({ id: "agent_02" })],
      ),
    ).toThrowError(/Duplicate agent name/);
  });

  it("allows duplicate names among unmanaged remote agents", () => {
    const unrelatedA = makeRemote({ id: "agent_02", name: "someone-else" });
    const unrelatedB = makeRemote({ id: "agent_03", name: "someone-else" });
    const actions = planSync([makeDefinition()], [unrelatedA, unrelatedB]);
    expect(actions[0]?.type).toBe("create");
  });
});

describe("resolveSyncMode", () => {
  it("is plan-only without flags — a bare invocation never writes", () => {
    expect(resolveSyncMode(["node", "sync.ts"])).toBe("plan-only");
  });

  it("applies only with an explicit --yes", () => {
    expect(resolveSyncMode(["node", "sync.ts", "--yes"])).toBe("apply");
  });

  it("lets --dry-run win over --yes so a confused invocation stays read-only", () => {
    expect(resolveSyncMode(["node", "sync.ts", "--yes", "--dry-run"])).toBe(
      "dry-run",
    );
    expect(resolveSyncMode(["node", "sync.ts", "--dry-run"])).toBe("dry-run");
  });
});

describe("canonicalJson", () => {
  it("sorts keys at every depth", () => {
    const a: unknown = JSON.parse('{"b":{"d":1,"c":[{"f":2,"e":3}]},"a":0}');
    const b: unknown = JSON.parse('{"a":0,"b":{"c":[{"e":3,"f":2}],"d":1}}');
    expect(canonicalJson(a)).toBe(canonicalJson(b));
  });
});

/**
 * How the API echoes back an agent created with `{id, effort: "high"}`: the
 * shorthand expanded to its object form, plus the defaults the server fills
 * in for the fields the definition left out.
 */
const REMOTE_ECHO_HIGH: Record<string, unknown> = {
  id: "claude-opus-5",
  speed: "standard",
  effort: { type: "high" },
};

describe("canonicalModel", () => {
  it("passes a bare model string through", () => {
    expect(canonicalModel("claude-opus-5")).toBe("claude-opus-5");
  });

  it("reduces an id-only config to the bare model string", () => {
    expect(canonicalModel({ id: "claude-opus-5" })).toBe("claude-opus-5");
  });

  it("strips server-default fields (speed standard, effort xhigh)", () => {
    expect(
      canonicalModel({
        id: "claude-opus-5",
        speed: "standard",
        effort: { type: "xhigh" },
      }),
    ).toBe("claude-opus-5");
  });

  it("matches a definition's effort shorthand against the API's object echo", () => {
    // The load-bearing case for a pinned effort: the definition writes
    // `effort: "high"`, the API echoes `{type: "high"}` alongside the
    // defaults it fills in. Both sides must reduce to the same string or a
    // no-op sync plans an update forever.
    expect(canonicalModel({ id: "claude-opus-5", effort: "high" })).toBe(
      canonicalModel(REMOTE_ECHO_HIGH),
    );
  });

  it("keeps a pinned effort distinguishable from the bare model string", () => {
    expect(canonicalModel({ id: "claude-opus-5", effort: "high" })).not.toBe(
      "claude-opus-5",
    );
  });

  it("keeps non-default extra config (e.g. speed) visible to the diff", () => {
    const canonical = canonicalModel({ id: "claude-opus-5", speed: "fast" });
    expect(canonical).not.toBe("claude-opus-5");
    expect(canonical).toContain("fast");
  });
});

describe("describeAction", () => {
  it("renders a create line's model as a readable string, not [object Object]", () => {
    // The plan is the artifact a human reads before applying, and the create
    // line is the only one that names the model.
    const line = describeAction({
      type: "create",
      definition: makeDefinition({
        model: { id: "claude-opus-5", effort: "high" },
      }),
    });
    expect(line).not.toContain("[object Object]");
    expect(line).toContain("claude-opus-5");
    expect(line).toContain("high");
  });

  it("still renders a bare model string plainly", () => {
    const line = describeAction({
      type: "create",
      definition: makeDefinition({ model: "claude-opus-5" }),
    });
    expect(line).toContain("(model claude-opus-5)");
  });
});

describe("planSync model comparison", () => {
  const pinnedEffort = makeDefinition({
    model: { id: "claude-opus-5", effort: "high" },
  });

  it("skips when the remote echo carries the same pinned effort", () => {
    const remote = makeRemote({ model: canonicalModel(REMOTE_ECHO_HIGH) });
    expect(planSync([pinnedEffort], [remote])[0]?.type).toBe("skip");
  });

  it("updates when the remote runs the same model at a different effort", () => {
    const remote = makeRemote({ model: canonicalModel("claude-opus-5") });
    expect(planSync([pinnedEffort], [remote])[0]?.type).toBe("update");
  });
});

describe("checked-in definitions", () => {
  it("pin the model and reasoning effort explicitly", () => {
    // Effort is agent-level configuration only — a session override is
    // ignored — so these definitions are the sole place it can be set.
    for (const definition of managedAgentDefinitions) {
      expect(definition.model).toEqual({
        id: "claude-opus-5",
        effort: "high",
      });
    }
  });

  it("have unique names and produce a create-only plan against an empty workspace", () => {
    const actions = planSync(managedAgentDefinitions, []);
    expect(actions).toHaveLength(managedAgentDefinitions.length);
    expect(actions.every((action) => action.type === "create")).toBe(true);
  });

  it("record schedules without exposing them to the synced fields", () => {
    // The wire body is name/description/model/system/tools; the schedule is
    // go-live config. Guard that every definition still records one.
    for (const definition of managedAgentDefinitions) {
      expect(definition.schedule.cronExpression).toMatch(
        /^\S+ \S+ \S+ \S+ \S+$/,
      );
      expect(definition.schedule.timezone).toBe("Etc/UTC");
      expect(definition.schedule.kickoffMessage.length).toBeGreaterThan(0);
    }
  });

  it("run the watchdog before the briefing", () => {
    const watchdog = managedAgentDefinitions.find(
      (definition) => definition.name === "growth-data-health-watchdog",
    );
    expect(watchdog).toBeDefined();
    expect(watchdog?.schedule.cronExpression).toBe("0 15 * * *");
    // The briefing is weekly and the watchdog daily, so Monday's watchdog run
    // is the one that lands before it. `schedule-guardrail.test.ts` checks
    // that ordering properly; this pins the literal pair.
    expect(dailyBriefingAgent.schedule.cronExpression).toBe("30 15 * * 1");
  });
});
