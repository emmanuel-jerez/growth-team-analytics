import { describe, expect, it } from "vitest";

import { auditFleet, formatAuditReport, resolveAuditMode } from "./drift-audit";
import type { DriftFinding, LiveDeployment } from "./drift-audit";
import type { ManagedAgentDefinition } from "./managed-agents.types";
import type { RemoteAgent } from "./sync-plan";

/**
 * Fixtures mirror the live payload shapes the client parses, including the
 * server-populated model defaults an agent echo carries — otherwise the
 * "everything matches" case would report agent-config drift for the wrong
 * reason and the other assertions would be meaningless.
 */
const definition: ManagedAgentDefinition = {
  name: "growth-data-health-watchdog",
  description: "Watches ingest health",
  model: { id: "claude-opus-5", effort: "high" },
  system: "You are the watchdog.",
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
    kickoffMessage: "Run today's data-health check.",
  },
};

const agent: RemoteAgent = {
  id: "agent_01MOCK0000000000000001",
  version: "6",
  name: "growth-data-health-watchdog",
  description: "Watches ingest health",
  model: '{"effort":{"type":"high"},"id":"claude-opus-5"}',
  system: "You are the watchdog.",
  tools: [
    {
      type: "agent_toolset_20260401",
      default_config: {
        enabled: false,
        permission_policy: { type: "always_allow" },
      },
      configs: [{ name: "bash", enabled: true }],
    },
  ],
};

const deployment: LiveDeployment = {
  id: "depl_01MOCK0000000000000020",
  name: "growth-data-health-watchdog",
  status: "active",
  agentId: "agent_01MOCK0000000000000001",
  agentVersion: "6",
  cronExpression: "0 15 * * *",
  timezone: "Etc/UTC",
  kickoffMessage: "Run today's data-health check.",
};

function audit(
  overrides: {
    definitions?: readonly ManagedAgentDefinition[];
    agents?: readonly RemoteAgent[];
    deployments?: readonly LiveDeployment[];
  } = {},
): DriftFinding[] {
  return auditFleet({
    definitions: overrides.definitions ?? [definition],
    agents: overrides.agents ?? [agent],
    deployments: overrides.deployments ?? [deployment],
  });
}

function kinds(findings: readonly DriftFinding[]): string[] {
  return findings.map((finding) => finding.kind);
}

describe("auditFleet", () => {
  it("reports nothing when the deployment pins the agent's current version", () => {
    expect(audit()).toEqual([]);
  });

  it("normalizes the agent's echoed model config, so a matching fleet is not reported as drift", () => {
    // The definition writes `effort: "high"`; the API echoes
    // `{type: "high"}` plus an `always_allow` permission policy. If this
    // normalization ever regresses, every clean run would fail the pipeline.
    expect(kinds(audit())).not.toContain("agent-config-drift");
  });

  it("catches the pinned-version gap that no other command reports", () => {
    const findings = audit({
      agents: [{ ...agent, version: "6" }],
      deployments: [{ ...deployment, agentVersion: "5" }],
    });

    expect(kinds(findings)).toEqual(["pinned-version-stale"]);
    expect(findings[0]?.detail).toContain("deployment pins v5, agent is at v6");
    expect(findings[0]?.detail).toContain("Recreating a deployment");
  });

  it("reports a stale agent even when the deployment pins it faithfully", () => {
    // repo → agent is the other link: a deployment can be perfectly pinned to
    // an agent that is itself behind the checked-in prompt.
    const findings = audit({
      agents: [{ ...agent, system: "An older prompt." }],
    });

    expect(kinds(findings)).toEqual(["agent-config-drift"]);
    expect(findings[0]?.detail).toContain("managed-agents:sync");
  });

  it("reports schedule expression and timezone drift separately", () => {
    const findings = audit({
      deployments: [
        {
          ...deployment,
          cronExpression: "0 14 * * *",
          timezone: "America/Los_Angeles",
        },
      ],
    });

    expect(kinds(findings)).toEqual([
      "schedule-expression",
      "schedule-timezone",
    ]);
    expect(findings[0]?.detail).toContain('live "0 14 * * *"');
    expect(findings[0]?.detail).toContain('definition "0 15 * * *"');
  });

  it("reports a stale kickoff message, truncating a long one", () => {
    const findings = audit({
      deployments: [
        { ...deployment, kickoffMessage: `stale. ${"x".repeat(400)}` },
      ],
    });

    expect(kinds(findings)).toEqual(["kickoff-message"]);
    expect(findings[0]?.detail).toContain("...");
    expect(findings[0]?.detail.length).toBeLessThan(600);
  });

  it("reports a missing deployment as nothing being scheduled at all", () => {
    const findings = audit({ deployments: [] });

    expect(kinds(findings)).toEqual(["deployment-missing"]);
    expect(findings[0]?.detail).toContain("nothing is scheduled to run");
  });

  it("reports a missing agent", () => {
    const findings = audit({ agents: [], deployments: [] });

    expect(kinds(findings)).toEqual(["agent-missing", "deployment-missing"]);
  });

  it("reports a live deployment no definition describes", () => {
    const stranded: LiveDeployment = {
      ...deployment,
      id: "depl_stranded",
      name: "growth-data-health-watchdog-old",
    };
    const findings = audit({ deployments: [deployment, stranded] });

    expect(kinds(findings)).toEqual(["deployment-unmanaged"]);
    expect(findings[0]?.subject).toBe("growth-data-health-watchdog-old");
  });

  it("reports a paused deployment, since a paused schedule fires nothing", () => {
    const findings = audit({
      deployments: [{ ...deployment, status: "paused" }],
    });

    expect(kinds(findings)).toEqual(["deployment-not-active"]);
  });

  it("treats an unreadable projection as a finding, never as a match", () => {
    // Every signal available during the 2026-08-11 incidents read healthy.
    // A field the audit cannot see must not be reported as agreeing.
    const findings = audit({
      deployments: [
        {
          ...deployment,
          agentVersion: null,
          cronExpression: null,
          timezone: null,
          kickoffMessage: null,
        },
      ],
    });

    expect(kinds(findings)).toEqual([
      "projection-unreadable",
      "projection-unreadable",
      "projection-unreadable",
      "projection-unreadable",
    ]);
  });

  it("reports a deployment pinned to a different agent id", () => {
    const findings = audit({
      deployments: [{ ...deployment, agentId: "agent_someone_else" }],
    });

    expect(kinds(findings)).toEqual(["pinned-agent-mismatch"]);
  });

  it("refuses to call a version match clean when the agent id is unreadable", () => {
    // Comparing versions against an agent the deployment is not confirmed to
    // point at is exactly the kind of almost-right signal this exists to stop.
    const findings = audit({
      deployments: [{ ...deployment, agentId: null }],
    });

    expect(kinds(findings)).toEqual(["projection-unreadable"]);
    expect(findings[0]?.detail).toContain("not confirmed to point at");
  });

  it("does not say the pinned agent is unreadable twice", () => {
    const findings = audit({
      deployments: [{ ...deployment, agentId: null, agentVersion: null }],
    });

    expect(kinds(findings)).toEqual(["projection-unreadable"]);
    expect(findings[0]?.detail).toContain("no agent.version");
  });

  it("audits every definition independently", () => {
    const briefing: ManagedAgentDefinition = {
      ...definition,
      name: "growth-daily-briefing",
      schedule: { ...definition.schedule, cronExpression: "30 15 * * *" },
    };
    const briefingAgent: RemoteAgent = {
      ...agent,
      id: "agent_01MOCK0000000000000005",
      name: "growth-daily-briefing",
    };
    const briefingDeployment: LiveDeployment = {
      ...deployment,
      id: "depl_01MOCK0000000000000021",
      name: "growth-daily-briefing",
      agentId: briefingAgent.id,
      cronExpression: "30 15 * * *",
      agentVersion: "4",
    };

    const findings = audit({
      definitions: [definition, briefing],
      agents: [agent, briefingAgent],
      deployments: [deployment, briefingDeployment],
    });

    expect(findings).toHaveLength(1);
    expect(findings[0]?.subject).toBe("growth-daily-briefing");
    expect(findings[0]?.kind).toBe("pinned-version-stale");
  });
});

describe("formatAuditReport", () => {
  const input = {
    definitions: [definition],
    agents: [agent],
    deployments: [deployment],
  };

  it("states the clean case with the evidence behind it", () => {
    const report = formatAuditReport([], input);

    expect(report).toContain("match the repo");
    expect(report).toContain("agent v6");
    expect(report).toContain("pinned to v6");
    expect(report).toContain("0 15 * * * Etc/UTC");
  });

  it("groups findings by subject and points at the runbook", () => {
    const findings = auditFleet({
      ...input,
      deployments: [
        { ...deployment, agentVersion: "5", cronExpression: "0 9 * * *" },
      ],
    });
    const report = formatAuditReport(findings, input);

    expect(report).toContain("2 finding(s) across 1 subject(s)");
    expect(report).toContain("growth-data-health-watchdog:");
    expect(report).toContain("[pinned-version-stale]");
    expect(report).toContain("[schedule-expression]");
    expect(report).toContain("docs/managed-agents.md");
  });
});

describe("resolveAuditMode", () => {
  it("does not write the runbook unless asked", () => {
    expect(resolveAuditMode(["node", "audit.ts"])).toEqual({
      writeResources: false,
    });
  });

  it("enables the doc write with --write-resources", () => {
    expect(resolveAuditMode(["node", "audit.ts", "--write-resources"])).toEqual(
      { writeResources: true },
    );
  });
});
