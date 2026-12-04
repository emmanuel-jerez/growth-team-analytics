import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import type { LiveDeployment } from "./drift-audit";
import { managedAgentDefinitions } from "./index";
import {
  auditRunbookClaims,
  parseRecreateTable,
  parseWrittenCount,
} from "./runbook-claims";
import type { RunbookClaimInput } from "./runbook-claims";
import type { RemoteAgent } from "./sync-plan";

const agent: RemoteAgent = {
  id: "agent_01MOCK0000000000000001",
  version: "7",
  name: "growth-data-health-watchdog",
  description: "Data-health watchdog",
  model: "claude-opus-5",
  system: "…",
  tools: [],
};

const deployment: LiveDeployment = {
  id: "depl_003",
  name: "growth-data-health-watchdog",
  status: "active",
  agentId: agent.id,
  agentVersion: "7",
  cronExpression: "0 15 * * *",
  timezone: "Etc/UTC",
  kickoffMessage: "Run today's data-health check.",
};

/**
 * A miniature runbook carrying one of each claim, plus a two-row recreate
 * chain ending at the live deployment. Every case below starts from this and
 * changes exactly one thing, so a failure names the rule that broke.
 */
const runbook = `# Runbook

\`growth-data-health-watchdog\` at **version 7** and in sync.

\`growth-data-health-watchdog\` has been recreated two times, all two
permanently and deliberately.

| Archived   | On                | Replaced by | Why       |
| ---------- | ----------------- | ----------- | --------- |
| \`depl_001\` | 2026-08-11 06:01Z | \`depl_002\`  | Stale pin |
| \`depl_002\` | 2026-08-14 17:29Z | \`depl_003\`  | Stale pin |

Trailing prose.
`;

function audit(
  overrides: Partial<RunbookClaimInput> = {},
): ReturnType<typeof auditRunbookClaims> {
  return auditRunbookClaims({
    markdown: runbook,
    definitionNames: [agent.name],
    agents: [agent],
    deployments: [deployment],
    ...overrides,
  });
}

describe("auditRunbookClaims", () => {
  it("passes when every claim matches live state", () => {
    expect(audit()).toEqual([]);
  });

  it("reports a version claim the fleet has moved past", () => {
    const findings = audit({ agents: [{ ...agent, version: "8" }] });

    expect(findings).toHaveLength(1);
    expect(findings[0]?.kind).toBe("runbook-claim-stale");
    expect(findings[0]?.subject).toBe(agent.name);
    expect(findings[0]?.detail).toContain("version 7");
    expect(findings[0]?.detail).toContain("version 8");
  });

  it("reports a missing version claim rather than passing it", () => {
    // The failure this whole module exists for: prose reworded out of the
    // recognized form leaves a check that silently verifies nothing.
    const findings = audit({
      markdown: runbook.replace(
        "`growth-data-health-watchdog` at **version 7**",
        "the watchdog at **version 7**",
      ),
    });

    expect(findings).toHaveLength(1);
    expect(findings[0]?.kind).toBe("runbook-claim-unreadable");
    expect(findings[0]?.detail).toContain("at **version N**");
  });

  it("reports a missing recreate count rather than passing it", () => {
    // Same guarantee as the version claim above, for the second form. Prose
    // that reads perfectly well — "has been rebuilt twice since" — is not a
    // claim this can check, and saying nothing would be the checklist again.
    const findings = audit({
      markdown: runbook.replace(
        "`growth-data-health-watchdog` has been recreated two times",
        "the watchdog has been rebuilt twice since",
      ),
    });

    expect(findings).toHaveLength(1);
    expect(findings[0]?.kind).toBe("runbook-claim-unreadable");
    expect(findings[0]?.detail).toContain("has been recreated N times");
  });

  it("reports a missing recreate total rather than passing it", () => {
    // The third form, and the only one that notices a row belonging to no
    // live chain at all.
    const findings = audit({
      markdown: runbook.replace("all two\npermanently", "both of them"),
    });

    expect(findings).toHaveLength(1);
    expect(findings[0]?.kind).toBe("runbook-claim-unreadable");
    expect(findings[0]?.detail).toContain("all N permanently");
  });

  it("reports a count it cannot read as a number", () => {
    const findings = audit({
      markdown: runbook.replace(
        "recreated two times",
        "recreated several times",
      ),
    });

    expect(findings).toHaveLength(1);
    expect(findings[0]?.kind).toBe("runbook-claim-unreadable");
    expect(findings[0]?.detail).toContain("several");
  });

  it("reports a version claim naming an agent this repo does not define", () => {
    const findings = audit({
      markdown: `${runbook}\n\`growth-retired-agent\` at **version 2**.\n`,
    });

    expect(findings).toHaveLength(1);
    expect(findings[0]?.detail).toContain("growth-retired-agent");
  });

  it("reports a recreate count the table does not support", () => {
    const findings = audit({
      markdown: runbook.replace("recreated two times", "recreated three times"),
    });

    expect(findings).toHaveLength(1);
    expect(findings[0]?.kind).toBe("runbook-claim-stale");
    expect(findings[0]?.detail).toContain("recreated three times");
    expect(findings[0]?.detail).toContain("record 2");
  });

  it("reports a total that disagrees with the table's size", () => {
    const findings = audit({
      markdown: runbook.replace("all two", "all three"),
    });

    expect(findings).toHaveLength(1);
    expect(findings[0]?.detail).toContain("lists 2");
  });

  it("reports a recreate that was never written down", () => {
    // The unrecoverable one. The chain still ends at depl_003, but the live
    // deployment is depl_004, so the row archiving depl_003 is missing — and
    // GET /v1/deployments will not return the ID once it is archived.
    const findings = audit({
      deployments: [{ ...deployment, id: "depl_004" }],
    });

    expect(findings).toHaveLength(2);
    expect(findings[0]?.kind).toBe("runbook-claim-stale");
    expect(findings[0]?.detail).toContain("depl_003");
    expect(findings[0]?.detail).toContain("never written down");

    // The count is walked back from the live deployment, so an incomplete
    // table reads zero recreates and makes the claim look wrong for the wrong
    // reason. It is reported as uncheckable, naming the missing row as what
    // has to come first — never dropped, and never reported as a number the
    // reader would go and "correct".
    expect(findings[1]?.kind).toBe("runbook-claim-unreadable");
    expect(findings[1]?.detail).toContain("cannot confirm or contradict");
  });

  it("still reports a second agent's wrong count while the table is incomplete", () => {
    // A row belongs to no agent as far as this table is concerned, so a
    // dangling chain cannot be attributed to the agent that caused it. The
    // rule is therefore deliberately coarse: while any row is missing, no
    // count that the table contradicts is reported as settled. What it must
    // never do is drop the claim — the wrong count is still reported, as
    // uncheckable rather than stale, and is checked exactly once the missing
    // row is added.
    const briefing: LiveDeployment = {
      ...deployment,
      id: "depl_100",
      name: "growth-daily-briefing",
    };
    const findings = audit({
      definitionNames: [agent.name, briefing.name],
      agents: [agent, { ...agent, name: briefing.name, version: "3" }],
      deployments: [{ ...deployment, id: "depl_004" }, briefing],
      markdown: runbook
        .replace(
          "and in sync.",
          "and in sync. `growth-daily-briefing` at **version 3**.",
        )
        .replace(
          "all two\npermanently",
          "and `growth-daily-briefing` five times, all two\npermanently",
        ),
    });

    // The briefing has no rows at all, so "five times" is wrong. It surfaces
    // even though a different agent's chain is what is broken.
    const briefingFindings = findings.filter(
      (finding) => finding.subject === briefing.name,
    );

    expect(briefingFindings).toHaveLength(1);
    expect(briefingFindings[0]?.kind).toBe("runbook-claim-unreadable");
    expect(briefingFindings[0]?.detail).toContain("five times");
  });

  it("reports a live deployment the table claims is archived", () => {
    const findings = audit({
      deployments: [{ ...deployment, id: "depl_002" }],
    });

    expect(
      findings.some((finding) =>
        finding.detail.includes("would archive a running schedule"),
      ),
    ).toBe(true);
  });

  it("reports a missing recreate table instead of an empty history", () => {
    const findings = audit({
      markdown: runbook.replace("| Archived   |", "| Retired    |"),
    });

    expect(findings).toHaveLength(1);
    expect(findings[0]?.kind).toBe("runbook-claim-unreadable");
    expect(findings[0]?.detail).toContain("archived-deployment table");
  });

  it("reports a table row it cannot read rather than skipping it", () => {
    const findings = audit({
      markdown: runbook.replace(
        "| `depl_001` | 2026-08-11 06:01Z | `depl_002`  | Stale pin |",
        "| depl_001 | 2026-08-11 06:01Z | depl_002 | Stale pin |",
      ),
    });

    const kinds = findings.map((finding) => finding.kind);
    expect(kinds).toContain("runbook-claim-unreadable");
  });

  it("stays quiet about an agent that is missing from the fleet entirely", () => {
    // auditFleet already reports "agent-missing"; repeating it here would bury
    // the rest of the report behind the same fact stated twice.
    const findings = audit({ agents: [] });

    expect(findings).toEqual([]);
  });

  it("reads a claim that Prettier wrapped across a line break", () => {
    const findings = audit({
      markdown: runbook.replace(
        "`growth-data-health-watchdog` at **version 7**",
        "`growth-data-health-watchdog` at\n**version 7**",
      ),
    });

    expect(findings).toEqual([]);
  });
});

describe("parseWrittenCount", () => {
  it("reads the words this runbook uses, and digits", () => {
    expect(parseWrittenCount("three")).toBe(3);
    expect(parseWrittenCount("Six")).toBe(6);
    expect(parseWrittenCount("11")).toBe(11);
  });

  it("gives up past the convention rather than guessing", () => {
    expect(parseWrittenCount("twenty-one")).toBeNull();
    expect(parseWrittenCount("several")).toBeNull();
  });
});

describe("the committed runbook", () => {
  const markdown = readFileSync(
    path.resolve(import.meta.dirname, "../docs/managed-agents.md"),
    "utf8",
  );

  /**
   * Reads the deployment IDs out of the generated resource block, which the
   * audit itself rewrites from live state. Using them as the "live" fleet here
   * checks the document against itself.
   */
  function committedDeployments(): LiveDeployment[] {
    return [...markdown.matchAll(/^\| deployment `(\S+)`\s*\| `(\S+)`/gmu)].map(
      (match) => ({
        id: match[2] ?? "",
        name: match[1] ?? "",
        status: "active",
        agentId: null,
        agentVersion: null,
        cronExpression: null,
        timezone: null,
        kickoffMessage: null,
      }),
    );
  }

  /**
   * The versions the runbook claims, taken at face value. Only the scheduled
   * audit can say whether they are true; feeding them back in leaves the other
   * rules free to check what a merge request can actually check.
   */
  function claimedAgents(): RemoteAgent[] {
    return [
      ...markdown.matchAll(
        /`([a-z][a-z0-9-]*)`\s+at\s+\*\*version\s+(\d+)\*\*/gu,
      ),
    ].map((match) => ({
      id: `agent_${match[1] ?? ""}`,
      version: match[2] ?? "",
      name: match[1] ?? "",
      description: "",
      model: "",
      system: "",
      tools: [],
    }));
  }

  it("keeps its claims in a form the audit can read, and consistent with its own tables", () => {
    // This cannot say the runbook matches Anthropic — only the scheduled audit
    // holds an API key, and a merge request never runs with one. What it does
    // say is that every checked-in definition still has a findable claim, and
    // that the document does not contradict itself: the recreate counts agree
    // with the archived table, and that table's chain ends at the deployment
    // IDs `--write-resources` generated. Both are ways this file has actually
    // gone wrong, and both are checkable offline.
    const deployments = committedDeployments();

    expect(deployments.length).toBeGreaterThan(0);

    expect(
      auditRunbookClaims({
        markdown,
        definitionNames: managedAgentDefinitions.map(
          (definition) => definition.name,
        ),
        agents: claimedAgents(),
        deployments,
      }),
    ).toEqual([]);
  });

  it("records a recreate chain that terminates at the generated table", () => {
    const table = parseRecreateTable(markdown);

    expect(table?.unparsed).toEqual([]);
    expect(table?.rows.length).toBeGreaterThan(0);
  });
});
