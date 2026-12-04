/**
 * `pnpm managed-agents:sync` — creates/updates the Anthropic Managed Agents
 * from the checked-in definitions in this directory (the definitions are the
 * source of truth, same philosophy as migrations).
 *
 * Safety properties:
 * - Never creates, modifies, or activates scheduled deployments. Schedules
 *   in the definitions are recorded config for the MR 3 go-live step.
 * - Never archives or deletes anything.
 * - Skips agents whose remote config already matches, so a no-op sync does
 *   not churn agent versions.
 *
 * Requires `ANTHROPIC_API_KEY` in the environment. The key lives in
 * Bitwarden Secrets Manager — run through the BWS wrapper per
 * `docs/managed-agents.md`; never write it into repo or env files.
 *
 * Usage:
 *   pnpm managed-agents:sync -- --dry-run   # print the plan, no API writes
 *   pnpm managed-agents:sync -- --yes       # apply creates/updates
 *
 * Without a flag the script prints the plan and exits without writing —
 * applying requires the explicit `--yes`, matching the repo's posture for
 * consequential external writes.
 */

import { AnthropicManagedAgentsClient } from "./anthropic-client";
import { managedAgentDefinitions } from "./index";
import { describeAction, planSync, resolveSyncMode } from "./sync-plan";

async function main(): Promise<void> {
  const mode = resolveSyncMode(process.argv);

  const apiKey = process.env["ANTHROPIC_API_KEY"];
  if (apiKey === undefined || apiKey.trim() === "") {
    console.error(
      "ANTHROPIC_API_KEY is required. It lives in Bitwarden Secrets Manager — run this script through the BWS wrapper (see docs/managed-agents.md).",
    );
    process.exit(1);
  }

  const client = new AnthropicManagedAgentsClient(apiKey);
  const remoteAgents = await client.listAgents();
  const actions = planSync(managedAgentDefinitions, remoteAgents);

  console.log(`Sync plan (${mode}):`);
  for (const action of actions) {
    console.log(`  ${describeAction(action)}`);
  }
  console.log(
    "  note    schedules are never applied by sync; activation is the go-live MR",
  );

  if (mode !== "apply") {
    if (mode === "plan-only") {
      const writeCount = actions.filter((a) => a.type !== "skip").length;
      console.log(
        `Nothing written. Re-run with --yes to apply the ${writeCount} create/update action(s) above.`,
      );
    }
    return;
  }

  for (const action of actions) {
    if (action.type === "create") {
      const created = await client.createAgent(action.definition);
      console.log(
        `created ${action.definition.name}: ${created.id} (version ${created.version})`,
      );
    } else if (action.type === "update") {
      const updated = await client.updateAgent(
        action.agentId,
        action.currentVersion,
        action.definition,
      );
      console.log(
        `updated ${action.definition.name}: ${updated.id} (version ${updated.version})`,
      );
    }
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
