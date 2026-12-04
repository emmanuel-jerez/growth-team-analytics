/**
 * `pnpm managed-agents:audit` — read-only check that the live managed-agent
 * fleet still matches the checked-in definitions and the claims
 * `docs/managed-agents.md` makes about it, plus the generator for the
 * runbook's provisioned-resource table.
 *
 * This is the successor to a throwaway `tmp/` curl probe. That probe read
 * `schedule.cron`, but the API returns `{type: "cron", expression: …}`, so it
 * printed `cron=None` for perfectly healthy schedules — a checked-in script
 * with tests exists because a hand-rolled one silently lied.
 *
 * Read-only by design: it calls only `GET` endpoints and never creates,
 * updates, pauses, activates, or archives anything. The one thing it writes is
 * a local documentation file, and only when asked with `--write-resources`.
 *
 * Requires `ANTHROPIC_API_KEY`, and unlike its sibling scripts it has two
 * sources: locally, Bitwarden Secrets Manager via the BWS wrapper; in the
 * scheduled pipeline, GitLab's masked CI/CD variable. `docs/secrets.md` is the
 * table of record for both. Never write it into repo or env files.
 *
 * Usage:
 *   pnpm managed-agents:audit                      # report drift, exit 1 on any
 *   pnpm managed-agents:audit -- --write-resources # also regenerate the
 *                                                  # runbook's resource table
 *
 * Exit codes: 0 when live state matches the repo, 1 on any finding or error.
 * The scheduled GitLab pipeline surfaces divergence by failing on that 1.
 */

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

import { AnthropicManagedAgentsClient } from "./anthropic-client";
import {
  AGENT_TOOLS_TOKEN_SECRET_NAME,
  SLACK_BOT_TOKEN_SECRET_NAME,
} from "./delivery-config";
import {
  auditFleet,
  formatAuditReport,
  resolveAuditMode,
  toLiveDeployment,
} from "./drift-audit";
import { managedAgentDefinitions } from "./index";
import {
  AGENT_ENVIRONMENT_NAME,
  AGENT_VAULT_DISPLAY_NAME,
} from "./provisioning-plan";
import {
  buildResourceInventory,
  renderResourceTable,
  replaceGeneratedBlock,
} from "./resource-inventory";
import { auditRunbookClaims } from "./runbook-claims";

/** Secret names the runbook table lists, in the order it has always used. */
const CREDENTIAL_SECRET_NAMES = [
  AGENT_TOOLS_TOKEN_SECRET_NAME,
  SLACK_BOT_TOKEN_SECRET_NAME,
] as const;

const RUNBOOK_PATH = "docs/managed-agents.md";
/** Resolved from this module, not `cwd`, so the write works from anywhere. */
const RUNBOOK_FILE = path.resolve(import.meta.dirname, "..", RUNBOOK_PATH);

function requireApiKey(): string {
  const apiKey = process.env["ANTHROPIC_API_KEY"];
  if (apiKey === undefined || apiKey.trim() === "") {
    throw new Error(
      "ANTHROPIC_API_KEY is required. Locally it lives in Bitwarden Secrets Manager — run this script through the BWS wrapper. In the scheduled GitLab pipeline it comes from the CI/CD variable, which is protected and so only reaches protected branches (see docs/managed-agents.md).",
    );
  }
  return apiKey;
}

async function main(): Promise<void> {
  const mode = resolveAuditMode(process.argv);
  const client = new AnthropicManagedAgentsClient(requireApiKey());

  const [agents, deploymentResources] = await Promise.all([
    client.listAgents(),
    client.listDeployments(),
  ]);

  const deployments = deploymentResources.map(toLiveDeployment);
  const input = { definitions: managedAgentDefinitions, agents, deployments };

  // Read before the optional write below. The claims live outside the
  // generated block, so regenerating the table cannot change any of them, but
  // auditing the file the operator committed keeps the report about what is
  // checked in rather than about what this run just rewrote.
  const markdown = await readFile(RUNBOOK_FILE, "utf8");

  const findings = [
    ...auditFleet(input),
    ...auditRunbookClaims({
      markdown,
      definitionNames: managedAgentDefinitions.map(
        (definition) => definition.name,
      ),
      agents,
      deployments,
    }),
  ];

  console.log(formatAuditReport(findings, input));

  if (mode.writeResources) {
    // Only the table needs these, so a scheduled audit does not read them.
    const [environments, vaults] = await Promise.all([
      client.listEnvironments(),
      client.listVaults(),
    ]);
    const vault = vaults.find(
      (candidate) => candidate.display_name === AGENT_VAULT_DISPLAY_NAME,
    );
    const credentials =
      vault === undefined ? [] : await client.listCredentials(vault.id);

    const inventory = buildResourceInventory(
      {
        agentIdsByName: new Map(agents.map((agent) => [agent.name, agent.id])),
        deploymentIdsByName: new Map(
          deployments.map((deployment) => [deployment.name, deployment.id]),
        ),
        environments,
        vaults,
        credentialIdsBySecretName: new Map(
          credentials.flatMap((credential) =>
            typeof credential.auth.secret_name === "string"
              ? [[credential.auth.secret_name, credential.id]]
              : [],
          ),
        ),
      },
      {
        definitionNames: managedAgentDefinitions.map(
          (definition) => definition.name,
        ),
        environmentName: AGENT_ENVIRONMENT_NAME,
        vaultDisplayName: AGENT_VAULT_DISPLAY_NAME,
        credentialSecretNames: CREDENTIAL_SECRET_NAMES,
      },
    );

    const updated = replaceGeneratedBlock(
      markdown,
      renderResourceTable(inventory),
    );
    if (updated === markdown) {
      console.log(`\n${RUNBOOK_PATH} resource table already matches live IDs.`);
    } else {
      await writeFile(RUNBOOK_FILE, updated, "utf8");
      console.log(`\nRewrote the resource table in ${RUNBOOK_PATH}.`);
    }
  }

  if (findings.length > 0) {
    process.exit(1);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
