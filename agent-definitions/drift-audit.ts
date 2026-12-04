/**
 * Pure comparison logic for `pnpm managed-agents:audit`: does the live
 * managed-agent fleet still match what is checked in? Kept free of I/O so
 * every rule is unit-testable against fixture payloads, the same split as
 * `sync-plan.ts` and `provisioning-plan.ts`.
 *
 * There are two links in the chain and this audits both, because either one
 * failing produces the same symptom — a schedule quietly running something
 * the repo does not describe:
 *
 * 1. repo → agent. `managed-agents:sync` carries prompt and model edits to
 *    the agent object. Skipping it leaves the live prompts behind; that
 *    happened here and went unnoticed until the live prompts were several
 *    thousand characters stale.
 * 2. agent → deployment. A deployment records `agent.version` at creation and
 *    never follows the agent forward, so a clean sync still changes nothing
 *    about what fires. That gap ran for eleven days on the watchdog. See "A
 *    deployment pins its agent version" in `docs/managed-agents.md`.
 *
 * The bias throughout is that an unverifiable check is a finding, never a
 * pass. Every signal available during the 2026-08-11 incidents read healthy;
 * the audit is worth nothing if it can report health from a projection it
 * could not actually see.
 */

import { z } from "zod";

import type { DeploymentResource } from "./anthropic-client";
import type { ManagedAgentDefinition } from "./managed-agents.types";
import { definitionMatchesRemote } from "./sync-plan";
import type { RemoteAgent } from "./sync-plan";

/** Runbook section an operator is sent to, by anchor. */
const RUNBOOK = "docs/managed-agents.md";
const RECREATE_ANCHOR = `${RUNBOOK} §Recreating a deployment`;

/**
 * Normalized deployment facts the audit compares. Built from the live list
 * projection by the CLI; `null` means the field was absent from that
 * projection, which is reported rather than treated as equal.
 */
export interface LiveDeployment {
  id: string;
  name: string;
  status: string;
  /** Agent this deployment is pinned to. */
  agentId: string | null;
  /** Pinned agent version as a decimal string, for the same lossless reason
   * `RemoteAgent.version` is a string. */
  agentVersion: string | null;
  cronExpression: string | null;
  timezone: string | null;
  kickoffMessage: string | null;
}

/**
 * Shapes the client deliberately does not enforce, narrowed here instead.
 *
 * Both are parsed with `safeParse`, so an unrecognized shape degrades to
 * `null` — reported as an unverifiable check — rather than throwing out of a
 * schema the lifecycle commands share. `version` accepts the same two forms
 * `RemoteAgent.version` does: a safe integer, or the decimal string the
 * client's lossless parser produces for one too large to hold as a number.
 */
const pinnedAgentSchema = z.looseObject({
  id: z.string().nullable().optional(),
  version: z
    .union([
      z.number().int().refine(Number.isSafeInteger, "unsafe integer version"),
      z.string().regex(/^\d+$/),
    ])
    .nullable()
    .optional(),
});

const initialEventsSchema = z.array(
  z.looseObject({
    content: z
      .array(z.looseObject({ text: z.string().nullable().optional() }))
      .nullable()
      .optional(),
  }),
);

/**
 * Pulls the kickoff text out of a deployment's initial events. Returns `null`
 * when there is no text block to compare — absent, or in a shape this does not
 * recognize — which the audit reports as unverifiable rather than as a match.
 */
export function firstKickoffText(events: unknown): string | null {
  const parsed = initialEventsSchema.safeParse(events);
  if (!parsed.success) {
    return null;
  }
  for (const event of parsed.data) {
    for (const block of event.content ?? []) {
      if (typeof block.text === "string" && block.text !== "") {
        return block.text;
      }
    }
  }
  return null;
}

/**
 * Normalizes one live deployment record into the comparison shape.
 *
 * The field mapping is the part worth pinning: the throwaway probe this audit
 * replaces read `schedule.cron`, which does not exist — the API returns
 * `{type: "cron", expression: …}` — so it reported `cron=None` for healthy
 * schedules and nobody noticed it was broken.
 */
export function toLiveDeployment(resource: DeploymentResource): LiveDeployment {
  const pinned = pinnedAgentSchema.safeParse(resource.agent);
  const version = pinned.success ? pinned.data.version : null;
  return {
    id: resource.id,
    name: resource.name,
    status: resource.status,
    agentId: pinned.success ? (pinned.data.id ?? null) : null,
    // Kept as a string for the same lossless reason the client parses agent
    // versions that way; `Number()` here would undo that guard.
    agentVersion:
      version === null || version === undefined ? null : String(version),
    cronExpression: resource.schedule?.expression ?? null,
    timezone: resource.schedule?.timezone ?? null,
    kickoffMessage: firstKickoffText(resource.initial_events),
  };
}

export type DriftKind =
  | "agent-missing"
  | "agent-config-drift"
  | "deployment-missing"
  | "deployment-unmanaged"
  | "pinned-version-stale"
  | "pinned-agent-mismatch"
  | "schedule-expression"
  | "schedule-timezone"
  | "kickoff-message"
  | "deployment-not-active"
  | "projection-unreadable"
  | "runbook-claim-stale"
  | "runbook-claim-unreadable";

export interface DriftFinding {
  /**
   * The agent or deployment name the finding is about, or the runbook path
   * when the finding is about the document rather than one agent.
   */
  subject: string;
  kind: DriftKind;
  /** Plain-language statement of the divergence and the fix. */
  detail: string;
}

export interface FleetAuditInput {
  definitions: readonly ManagedAgentDefinition[];
  agents: readonly RemoteAgent[];
  deployments: readonly LiveDeployment[];
}

export interface AuditMode {
  /** Regenerate the runbook's provisioned-resource table from live IDs. */
  writeResources: boolean;
}

/**
 * Argument parsing for the audit CLI. The audit itself is read-only against
 * the API in every mode, so the only gate is the local doc write — kept
 * opt-in so a scheduled run can never leave a dirty working tree behind.
 */
export function resolveAuditMode(argv: readonly string[]): AuditMode {
  return { writeResources: argv.includes("--write-resources") };
}

/**
 * Compares every checked-in definition against live state and returns one
 * finding per divergence. An empty array means the fleet matches the repo.
 */
export function auditFleet(input: FleetAuditInput): DriftFinding[] {
  const findings: DriftFinding[] = [];
  const definedNames = new Set(
    input.definitions.map((definition) => definition.name),
  );

  for (const definition of input.definitions) {
    const agent = input.agents.find(
      (candidate) => candidate.name === definition.name,
    );
    const deployment = input.deployments.find(
      (candidate) => candidate.name === definition.name,
    );

    if (agent === undefined) {
      findings.push({
        subject: definition.name,
        kind: "agent-missing",
        detail: `no remote agent named "${definition.name}" — run "pnpm managed-agents:sync -- --yes" to create it`,
      });
    } else if (!definitionMatchesRemote(definition, agent)) {
      // Link 1. The deployment can be pinned perfectly and this still means
      // the running prompt is not the one in the repo.
      findings.push({
        subject: definition.name,
        kind: "agent-config-drift",
        detail: `remote agent ${agent.id} (version ${agent.version}) does not match the checked-in definition — run "pnpm managed-agents:sync -- --yes", then recreate the deployment per ${RECREATE_ANCHOR} so the new version actually fires`,
      });
    }

    if (deployment === undefined) {
      findings.push({
        subject: definition.name,
        kind: "deployment-missing",
        detail: `no live deployment named "${definition.name}" — nothing is scheduled to run, and nothing will check in. Create it with "pnpm managed-agents:deploy -- --yes", then --activate`,
      });
      continue;
    }

    findings.push(...auditDeployment(definition, agent, deployment));
  }

  // Set equality, the other direction. A rename strands the old deployment,
  // which keeps firing on the old prompt while every scoped command reports
  // success against the new name — the rename procedure is the only thing
  // that catches it today, and only if someone follows it.
  for (const deployment of input.deployments) {
    if (definedNames.has(deployment.name)) {
      continue;
    }
    findings.push({
      subject: deployment.name,
      kind: "deployment-unmanaged",
      detail: `live deployment ${deployment.id} is not described by any checked-in definition (status ${deployment.status}) — either archive it in the Anthropic console or add its definition to agent-definitions/. Scoped commands like --activate and --pause never touch it, so nothing else will report it`,
    });
  }

  return findings;
}

function auditDeployment(
  definition: ManagedAgentDefinition,
  agent: RemoteAgent | undefined,
  deployment: LiveDeployment,
): DriftFinding[] {
  const findings: DriftFinding[] = [];
  const subject = definition.name;

  // Link 2: the pin. This is the comparison nothing in the repo made before,
  // and the one every other signal is blind to.
  if (deployment.agentVersion === null) {
    findings.push({
      subject,
      kind: "projection-unreadable",
      detail: `deployment ${deployment.id} reported no agent.version, so the pinned version could not be checked. GET /v1/deployments is documented to carry it; treat this as a changed projection and re-read ${RUNBOOK} before trusting any clean result`,
    });
  } else if (agent !== undefined && deployment.agentVersion !== agent.version) {
    findings.push({
      subject,
      kind: "pinned-version-stale",
      detail: `deployment pins v${deployment.agentVersion}, agent is at v${agent.version} — every run executes v${deployment.agentVersion}, and no sync will move it. Recreate the deployment per ${RECREATE_ANCHOR}`,
    });
  }

  if (deployment.agentId === null) {
    // Only reported when the version WAS readable. When neither is, the
    // finding above already says the pinned agent could not be read, and
    // saying it twice buries the rest of the report. This branch is the
    // dangerous shape: a version compared against an agent the deployment
    // was never confirmed to point at would otherwise report clean.
    if (deployment.agentVersion !== null) {
      findings.push({
        subject,
        kind: "projection-unreadable",
        detail: `deployment ${deployment.id} reported an agent.version but no agent.id, so the version above was compared against an agent this deployment is not confirmed to point at — treat the pin as unverified`,
      });
    }
  } else if (agent !== undefined && deployment.agentId !== agent.id) {
    findings.push({
      subject,
      kind: "pinned-agent-mismatch",
      detail: `deployment points at agent ${deployment.agentId}, but the definition's agent is ${agent.id} — a stranded rename looks exactly like this. Reconcile in the Anthropic console per ${RUNBOOK} §Renaming an agent`,
    });
  }

  findings.push(
    ...compareWriteOnceField({
      subject,
      label: "cron expression",
      kind: "schedule-expression",
      expected: definition.schedule.cronExpression,
      actual: deployment.cronExpression,
    }),
    ...compareWriteOnceField({
      subject,
      label: "timezone",
      kind: "schedule-timezone",
      expected: definition.schedule.timezone,
      actual: deployment.timezone,
    }),
    ...compareWriteOnceField({
      subject,
      label: "kickoff message",
      kind: "kickoff-message",
      expected: definition.schedule.kickoffMessage,
      actual: deployment.kickoffMessage,
    }),
  );

  // Keyed on `!== "active"` rather than `=== "paused"` so a new status
  // spelling also reports, matching the --activate guard's reasoning.
  if (deployment.status !== "active") {
    findings.push({
      subject,
      kind: "deployment-not-active",
      detail: `deployment ${deployment.id} is "${deployment.status}", so its schedule is not firing. If this is a deliberate pause, expect this finding until it is re-armed with "pnpm managed-agents:deploy -- --activate"`,
    });
  }

  return findings;
}

interface WriteOnceComparison {
  subject: string;
  label: string;
  kind: DriftKind;
  expected: string;
  actual: string | null;
}

/**
 * Compares one field that a deployment fixes at creation. Neither script can
 * update these, so a mismatch always resolves to a recreate — which is why
 * every message says so rather than suggesting a sync.
 */
function compareWriteOnceField(
  comparison: WriteOnceComparison,
): DriftFinding[] {
  if (comparison.actual === null) {
    return [
      {
        subject: comparison.subject,
        kind: "projection-unreadable",
        detail: `deployment reported no ${comparison.label}, so it could not be compared against the definition — treat this as a changed projection rather than a match`,
      },
    ];
  }
  if (comparison.actual === comparison.expected) {
    return [];
  }
  return [
    {
      subject: comparison.subject,
      kind: comparison.kind,
      detail: `${comparison.label} drift — live ${quote(comparison.actual)}, definition ${quote(comparison.expected)}. A deployment fixes this at creation and neither script can change it; recreate per ${RECREATE_ANCHOR}`,
    },
  ];
}

/**
 * Quotes a value for a one-line report, collapsing whitespace and truncating.
 * Kickoff messages are full sentences and can be long, so the untruncated
 * form would bury the rest of the report.
 */
function quote(value: string): string {
  const collapsed = value.replace(/\s+/g, " ").trim();
  const truncated =
    collapsed.length > 120 ? `${collapsed.slice(0, 117)}...` : collapsed;
  return `"${truncated}"`;
}

/**
 * Renders the report an operator (or a failed scheduled pipeline) reads.
 * Findings are grouped by subject so a deployment with several divergences
 * reads as one problem rather than four.
 */
export function formatAuditReport(
  findings: readonly DriftFinding[],
  input: FleetAuditInput,
): string {
  const checked = input.definitions
    .map((definition) => definition.name)
    .join(", ");
  if (findings.length === 0) {
    const lines = [
      `Managed-agent fleet and runbook match the repo (${input.definitions.length} definition(s) checked: ${checked}).`,
    ];
    for (const definition of input.definitions) {
      const agent = input.agents.find((a) => a.name === definition.name);
      const deployment = input.deployments.find(
        (d) => d.name === definition.name,
      );
      lines.push(
        `  ok  ${definition.name} — agent v${agent?.version ?? "?"}, deployment ${deployment?.id ?? "?"} pinned to v${deployment?.agentVersion ?? "?"}, ${definition.schedule.cronExpression} ${definition.schedule.timezone}, ${deployment?.status ?? "?"}`,
      );
    }
    return lines.join("\n");
  }

  const subjects = [...new Set(findings.map((finding) => finding.subject))];
  const lines = [
    `Managed-agent drift: ${findings.length} finding(s) across ${subjects.length} subject(s). Live state does not match the repo.`,
    "",
  ];
  for (const subject of subjects) {
    lines.push(`${subject}:`);
    for (const finding of findings.filter(
      (candidate) => candidate.subject === subject,
    )) {
      lines.push(`  - [${finding.kind}] ${finding.detail}`);
    }
    lines.push("");
  }
  lines.push(`Full procedures: ${RUNBOOK}`);
  return lines.join("\n");
}
