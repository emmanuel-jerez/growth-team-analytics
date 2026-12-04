/**
 * Renders the provisioned-resource ID table in `docs/managed-agents.md` from
 * live state, and splices it into the doc between generated-block markers.
 *
 * The table used to be hand-maintained, and it lagged the control plane twice
 * on 2026-08-11 alone — once for each deployment recreate. Every ID in it is
 * readable from the API, so nobody should be transcribing them.
 *
 * The archived-deployment table below it stays hand-written on purpose and is
 * deliberately outside the generated block: `GET /v1/deployments` excludes
 * archived records, so once a deployment is archived the doc is the only place
 * its ID still exists. Generating over it would erase exactly the history that
 * cannot be recovered.
 *
 * Output is padded the way Prettier formats markdown tables — each cell to the
 * widest cell in its column — because `pnpm agent:check` runs
 * `prettier --check docs`, and a generated block that fails that check would
 * make the write step a chore rather than a convenience.
 */

export interface InventoryEntry {
  /** Left-column label, e.g. ``agent `growth-daily-briefing` ``. */
  label: string;
  id: string;
}

export interface ResourceInventory {
  agents: readonly InventoryEntry[];
  environment: InventoryEntry | null;
  vault: InventoryEntry | null;
  credentials: readonly InventoryEntry[];
  deployments: readonly InventoryEntry[];
}

export const GENERATED_BLOCK_START = "<!-- managed-agent-resources:start -->";
export const GENERATED_BLOCK_END = "<!-- managed-agent-resources:end -->";

/**
 * Live records the inventory is assembled from. Each collection is matched on
 * the field the corresponding `deploy.ts` reconciler matches on, which is what
 * makes the two agree about what "already exists" means.
 */
export interface InventorySources {
  agentIdsByName: ReadonlyMap<string, string>;
  deploymentIdsByName: ReadonlyMap<string, string>;
  environments: readonly { id: string; name: string }[];
  vaults: readonly { id: string; display_name: string }[];
  credentialIdsBySecretName: ReadonlyMap<string, string>;
}

export interface InventorySelectors {
  /** Definition names, in the order the table lists agents and deployments. */
  definitionNames: readonly string[];
  environmentName: string;
  vaultDisplayName: string;
  credentialSecretNames: readonly string[];
}

/**
 * Builds the inventory from live records. Pure, and separated from the CLI so
 * the lookup keys are testable: a wrong one here would not fail loudly, it
 * would rewrite the runbook's table as a column of gaps — quietly destroying
 * the document this generation exists to keep true.
 */
export function buildResourceInventory(
  sources: InventorySources,
  selectors: InventorySelectors,
): ResourceInventory {
  const environment = sources.environments.find(
    (candidate) => candidate.name === selectors.environmentName,
  );
  const vault = sources.vaults.find(
    (candidate) => candidate.display_name === selectors.vaultDisplayName,
  );
  return {
    agents: selectors.definitionNames.map((name) => ({
      label: name,
      id: sources.agentIdsByName.get(name) ?? "",
    })),
    environment:
      environment === undefined
        ? null
        : { label: selectors.environmentName, id: environment.id },
    vault:
      vault === undefined
        ? null
        : { label: selectors.vaultDisplayName, id: vault.id },
    credentials: selectors.credentialSecretNames.map((secretName) => ({
      label: secretName,
      id: sources.credentialIdsBySecretName.get(secretName) ?? "",
    })),
    deployments: selectors.definitionNames.map((name) => ({
      label: name,
      id: sources.deploymentIdsByName.get(name) ?? "",
    })),
  };
}

/** Rendered in the ID column when the audit could not find the resource. */
export const MISSING_ID = "_not provisioned_";

/**
 * Flattens the inventory into table rows, in the order the doc has always
 * listed them: agents, environment, vault, credentials, deployments.
 * A resource the audit could not find is rendered as a visible gap rather
 * than dropped, so the table never silently shrinks.
 */
export function inventoryRows(
  inventory: ResourceInventory,
): { label: string; id: string }[] {
  const rows: { label: string; id: string }[] = [];
  for (const agent of inventory.agents) {
    rows.push({
      label: `agent \`${agent.label}\``,
      id: agent.id === "" ? MISSING_ID : code(agent.id),
    });
  }
  rows.push({
    label: `environment \`${inventory.environment?.label ?? "—"}\``,
    id:
      inventory.environment === null
        ? MISSING_ID
        : code(inventory.environment.id),
  });
  rows.push({
    label: `vault \`${inventory.vault?.label ?? "—"}\``,
    id: inventory.vault === null ? MISSING_ID : code(inventory.vault.id),
  });
  for (const credential of inventory.credentials) {
    rows.push({
      label: `credential \`${credential.label}\``,
      id: credential.id === "" ? MISSING_ID : code(credential.id),
    });
  }
  for (const deployment of inventory.deployments) {
    rows.push({
      label: `deployment \`${deployment.label}\``,
      id: deployment.id === "" ? MISSING_ID : code(deployment.id),
    });
  }
  return rows;
}

function code(value: string): string {
  return `\`${value}\``;
}

/** Renders the markdown table, Prettier-formatted. */
export function renderResourceTable(inventory: ResourceInventory): string {
  return renderTable(inventoryRows(inventory));
}

/**
 * Renders already-built rows. Split from `renderResourceTable` so a test can
 * feed it the rows parsed out of the committed runbook and assert the
 * formatting round-trips — pinning column widths and separator style without
 * pinning the IDs themselves, which change on every deployment recreate.
 */
export function renderTable(
  rows: readonly { label: string; id: string }[],
): string {
  const header = ["Resource", "ID"];
  const widths = header.map((cell, column) =>
    Math.max(
      3,
      cell.length,
      ...rows.map((row) => (column === 0 ? row.label : row.id).length),
    ),
  );

  const lines = [
    renderRow(header, widths),
    `| ${widths.map((width) => "-".repeat(width)).join(" | ")} |`,
    ...rows.map((row) => renderRow([row.label, row.id], widths)),
  ];
  return lines.join("\n");
}

function renderRow(
  cells: readonly string[],
  widths: readonly number[],
): string {
  const padded = cells.map((cell, index) =>
    cell.padEnd(widths[index] ?? cell.length),
  );
  return `| ${padded.join(" | ")} |`;
}

/**
 * Replaces the content between the generated-block markers. Throws when a
 * marker is missing rather than appending, because a silent append would put
 * a second resource table in the runbook and leave the stale one in place —
 * the exact failure this generation exists to end.
 */
export function replaceGeneratedBlock(markdown: string, table: string): string {
  const start = markdown.indexOf(GENERATED_BLOCK_START);
  const end = markdown.indexOf(GENERATED_BLOCK_END);
  if (start === -1 || end === -1) {
    throw new Error(
      `Could not find the generated-block markers (${GENERATED_BLOCK_START} … ${GENERATED_BLOCK_END}) in the runbook. Restore them before regenerating the resource table.`,
    );
  }
  if (end < start) {
    throw new Error(
      "The generated-block end marker appears before the start marker in the runbook; fix the markers before regenerating.",
    );
  }
  const before = markdown.slice(0, start + GENERATED_BLOCK_START.length);
  const after = markdown.slice(end);
  return `${before}\n\n${table}\n\n${after}`;
}
