import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  buildResourceInventory,
  GENERATED_BLOCK_END,
  GENERATED_BLOCK_START,
  MISSING_ID,
  renderResourceTable,
  renderTable,
  replaceGeneratedBlock,
} from "./resource-inventory";
import type { ResourceInventory } from "./resource-inventory";

const inventory: ResourceInventory = {
  agents: [
    {
      label: "growth-data-health-watchdog",
      id: "agent_01MOCK0000000000000001",
    },
    { label: "growth-daily-briefing", id: "agent_01MOCK0000000000000005" },
  ],
  environment: {
    label: "growth-agents-cloud",
    id: "env_01MOCK0000000000000006",
  },
  vault: { label: "growth-agents", id: "vlt_01MOCK0000000000000002" },
  credentials: [
    { label: "AGENT_TOOLS_TOKEN_MANAGED", id: "vcrd_01MOCK0000000000000003" },
    { label: "SLACK_BOT_TOKEN", id: "vcrd_01MOCK0000000000000004" },
  ],
  deployments: [
    {
      label: "growth-data-health-watchdog",
      id: "depl_01MOCK0000000000000020",
    },
    { label: "growth-daily-briefing", id: "depl_01MOCK0000000000000021" },
  ],
};

describe("renderResourceTable", () => {
  it("lists every resource in the runbook's established order", () => {
    const lines = renderResourceTable(inventory).split("\n");

    expect(lines[0]).toContain("Resource");
    expect(lines).toHaveLength(10);
    expect(lines[2]).toContain("agent `growth-data-health-watchdog`");
    expect(lines[4]).toContain("environment `growth-agents-cloud`");
    expect(lines[5]).toContain("vault `growth-agents`");
    expect(lines[6]).toContain("credential `AGENT_TOOLS_TOKEN_MANAGED`");
    expect(lines[8]).toContain("deployment `growth-data-health-watchdog`");
  });

  it("pads cells the way Prettier formats markdown tables", () => {
    // `pnpm agent:check` runs `prettier --check docs`, so a generated block
    // that Prettier would reformat turns every regeneration into a second
    // manual step. Column width is the widest cell, separators match it.
    const lines = renderResourceTable(inventory).split("\n");
    const widths = lines.map((line) => line.length);

    expect(new Set(widths).size).toBe(1);
    expect(lines[1]).toMatch(/^\| -+ \| -+ \|$/);
    // The widest label sets the column, so that row carries no left padding;
    // shorter labels are padded out to meet it.
    expect(lines[8]).toMatch(
      /^\| deployment `growth-data-health-watchdog` \| `depl_01MOCK0000000000000020` +\|$/,
    );
    expect(lines[3]).toMatch(/^\| agent `growth-daily-briefing` +\| /);
  });

  it("renders a missing resource as a visible gap rather than dropping the row", () => {
    // Every row type, because `--write-resources` writes the table before the
    // audit exits non-zero: a half-provisioned fleet must still produce a
    // readable document, not an empty code span.
    const table = renderResourceTable({
      agents: [{ label: "growth-daily-briefing", id: "" }],
      environment: null,
      vault: null,
      credentials: [{ label: "SLACK_BOT_TOKEN", id: "" }],
      deployments: [{ label: "growth-daily-briefing", id: "" }],
    });
    const gaps = table.split("\n").filter((line) => line.includes(MISSING_ID));

    expect(gaps).toHaveLength(5);
    expect(table).not.toContain("``");
  });
});

describe("buildResourceInventory", () => {
  const selectors = {
    definitionNames: [
      "growth-data-health-watchdog",
      "growth-daily-briefing",
    ] as const,
    environmentName: "growth-agents-cloud",
    vaultDisplayName: "growth-agents",
    credentialSecretNames: [
      "AGENT_TOOLS_TOKEN_MANAGED",
      "SLACK_BOT_TOKEN",
    ] as const,
  };

  const sources = {
    agentIdsByName: new Map([
      ["growth-data-health-watchdog", "agent_01MOCK0000000000000001"],
      ["growth-daily-briefing", "agent_01MOCK0000000000000005"],
    ]),
    deploymentIdsByName: new Map([
      ["growth-data-health-watchdog", "depl_01MOCK0000000000000020"],
      ["growth-daily-briefing", "depl_01MOCK0000000000000021"],
    ]),
    environments: [
      { id: "env_01MOCK0000000000000006", name: "growth-agents-cloud" },
      { id: "env_other", name: "someone-elses-environment" },
    ],
    vaults: [
      { id: "vlt_01MOCK0000000000000002", display_name: "growth-agents" },
    ],
    credentialIdsBySecretName: new Map([
      ["AGENT_TOOLS_TOKEN_MANAGED", "vcrd_01MOCK0000000000000003"],
      ["SLACK_BOT_TOKEN", "vcrd_01MOCK0000000000000004"],
    ]),
  };

  it("matches each resource on the field its deploy-time reconciler uses", () => {
    // A wrong lookup key here fails silently: it would rewrite the runbook's
    // table as a column of gaps rather than erroring.
    expect(buildResourceInventory(sources, selectors)).toEqual(inventory);
  });

  it("renders the whole table when the fleet is fully provisioned", () => {
    expect(
      renderResourceTable(buildResourceInventory(sources, selectors)),
    ).not.toContain(MISSING_ID);
  });

  it("reports a gap rather than guessing when a resource is absent", () => {
    const built = buildResourceInventory(
      {
        ...sources,
        agentIdsByName: new Map(),
        environments: [{ id: "env_other", name: "someone-elses-environment" }],
        vaults: [],
        credentialIdsBySecretName: new Map(),
      },
      selectors,
    );

    expect(built.environment).toBeNull();
    expect(built.vault).toBeNull();
    expect(built.agents.every((entry) => entry.id === "")).toBe(true);
    expect(built.credentials.every((entry) => entry.id === "")).toBe(true);
    // Deployments were still found, so the gaps stay specific.
    expect(built.deployments[0]?.id).toBe("depl_01MOCK0000000000000020");
  });

  it("never adopts a similarly-named resource this repo does not own", () => {
    const built = buildResourceInventory(
      {
        ...sources,
        environments: [{ id: "env_wrong", name: "growth-agents-cloud-old" }],
        vaults: [{ id: "vlt_wrong", display_name: "growth-agents-archive" }],
      },
      selectors,
    );

    expect(built.environment).toBeNull();
    expect(built.vault).toBeNull();
  });
});

describe("replaceGeneratedBlock", () => {
  const doc = [
    "# Runbook",
    "",
    "Intro paragraph.",
    "",
    GENERATED_BLOCK_START,
    "",
    "| Resource | ID |",
    "| -------- | -- |",
    "| stale    | x  |",
    "",
    GENERATED_BLOCK_END,
    "",
    "The archived table below is hand-written.",
    "",
    "| Archived | On |",
    "| -------- | -- |",
  ].join("\n");

  it("replaces only the marked block", () => {
    const updated = replaceGeneratedBlock(doc, "| Resource | ID |\n| a | b |");

    expect(updated).toContain("| a | b |");
    expect(updated).not.toContain("| stale    | x  |");
    expect(updated).toContain("Intro paragraph.");
    expect(updated).toContain("The archived table below is hand-written.");
    expect(updated).toContain("| Archived | On |");
  });

  it("is idempotent", () => {
    const table = "| Resource | ID |\n| a | b |";
    const once = replaceGeneratedBlock(doc, table);

    expect(replaceGeneratedBlock(once, table)).toBe(once);
  });

  it("refuses when a marker is missing rather than appending a second table", () => {
    expect(() => replaceGeneratedBlock("# Runbook\n", "| a | b |")).toThrow(
      /generated-block markers/,
    );
  });

  it("refuses when the markers are out of order", () => {
    const inverted = [GENERATED_BLOCK_END, "", GENERATED_BLOCK_START].join(
      "\n",
    );

    expect(() => replaceGeneratedBlock(inverted, "| a | b |")).toThrow(
      /before the start marker/,
    );
  });

  it("round-trips the real runbook, so an unchanged fleet writes no diff", () => {
    // Guards the markers in docs/managed-agents.md itself. If someone removes
    // or reflows them, `--write-resources` would throw (or silently reshape
    // the doc) at exactly the moment an operator is recording a recreate.
    const runbook = path.resolve(
      import.meta.dirname,
      "../docs/managed-agents.md",
    );
    const markdown = readFileSync(runbook, "utf8");
    const start = markdown.indexOf(GENERATED_BLOCK_START);
    const end = markdown.indexOf(GENERATED_BLOCK_END);

    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);

    const currentTable = markdown
      .slice(start + GENERATED_BLOCK_START.length, end)
      .trim();

    // Re-render the committed table from its own parsed rows. This pins the
    // formatting — column widths, separator style, the padding Prettier
    // expects — without pinning the IDs, which change on every deployment
    // recreate. Asserting against a hard-coded fixture instead would mean the
    // runbook's own recreate procedure (`--write-resources`) broke the push
    // hook on a test that looks unrelated, during an incident.
    const rows = currentTable
      .split("\n")
      .slice(2)
      .map((line) => {
        const cells = line.slice(1, -1).split(" | ");
        return { label: (cells[0] ?? "").trim(), id: (cells[1] ?? "").trim() };
      });

    expect(rows).toHaveLength(8);
    expect(rows[0]?.label).toBe("agent `growth-data-health-watchdog`");
    expect(renderTable(rows)).toBe(currentTable);
    expect(replaceGeneratedBlock(markdown, currentTable)).toBe(markdown);
  });
});
