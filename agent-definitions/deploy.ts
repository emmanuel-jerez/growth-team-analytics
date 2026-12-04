/**
 * `pnpm managed-agents:deploy` — provisions everything a scheduled agent run
 * needs beyond the agent object itself: the cloud environment, the credential
 * vault, and the scheduled deployments (plan: Claude agents initiative, MR 3).
 *
 * Split from `managed-agents:sync` on purpose. Sync owns agent definitions and
 * can never start a run; this script owns everything that can. Provisioning and
 * activation are separate flags here for the same reason.
 *
 * Safety properties:
 * - Deployments are created **paused**, so `--yes` provisions without ever
 *   starting a scheduled run against production data.
 * - Nothing is archived or deleted. Archive is terminal for agents and
 *   deployments alike, so it stays a deliberate human action in the console.
 * - Credentials are created only when absent. Values are write-only remotely,
 *   so this script cannot detect or perform a rotation, and does not pretend to.
 * - Secret values are read from the environment and never printed.
 *
 * Requires `ANTHROPIC_API_KEY`. Creating credentials additionally requires
 * `AGENT_TOOLS_TOKEN_MANAGED` and `MANAGED_AGENT_SLACK_BOT_TOKEN`. Both live
 * in Bitwarden Secrets Manager — run through the
 * BWS wrapper per `docs/managed-agents.md`, and never write them into repo or
 * env files.
 *
 * Usage:
 *   pnpm managed-agents:deploy                  # print the plan, no writes
 *   pnpm managed-agents:deploy -- --yes         # create missing resources
 *   pnpm managed-agents:deploy -- --run <name>  # one manual run (works paused)
 *   pnpm managed-agents:deploy -- --activate    # unpause: schedules go live
 *   pnpm managed-agents:deploy -- --activate --force  # waive pre-activation
 *       validation — both the error-paused and the unclear-pause-reason
 *       blockers — after checking the console. Never bypasses the
 *       agent-drift refusal.
 *   pnpm managed-agents:deploy -- --pause       # kill switch, reversible
 */

import { z } from "zod";

import { AnthropicManagedAgentsClient } from "./anthropic-client";
import {
  AGENT_TOOLS_HOST,
  AGENT_TOOLS_TOKEN_SECRET_NAME,
  SANDBOX_ALLOWED_HOSTS,
  SLACK_API_HOST,
  SLACK_BOT_TOKEN_SECRET_NAME,
} from "./delivery-config";
import { managedAgentDefinitions } from "./index";
import { definitionMatchesRemote } from "./sync-plan";
import type { RemoteAgent } from "./sync-plan";
import { runLifecycle } from "./provisioning-lifecycle";
import {
  AGENT_ENVIRONMENT_NAME,
  AGENT_VAULT_DISPLAY_NAME,
  planProvisioning,
  resolveDeployMode,
} from "./provisioning-plan";
import type { ProvisioningAction } from "./provisioning-plan";

/** Which host each credential's secret may be substituted for. */
const CREDENTIAL_HOSTS: Record<string, string> = {
  [AGENT_TOOLS_TOKEN_SECRET_NAME]: AGENT_TOOLS_HOST,
  [SLACK_BOT_TOKEN_SECRET_NAME]: SLACK_API_HOST,
};

/** Local environment variable holding each credential's value. */
const CREDENTIAL_SOURCE_ENV_VARS: Record<string, readonly string[]> = {
  [AGENT_TOOLS_TOKEN_SECRET_NAME]: ["AGENT_TOOLS_TOKEN_MANAGED"],
  // No bare `SLACK_BOT_TOKEN` fallback on purpose: an unrelated workspace's
  // token happening to be exported would be written into the vault, where
  // values are write-only and credential creation is skip-if-present, so
  // correcting it means archiving the credential in the console.
  [SLACK_BOT_TOKEN_SECRET_NAME]: ["MANAGED_AGENT_SLACK_BOT_TOKEN"],
};

const REQUIRED_SECRET_NAMES = [
  AGENT_TOOLS_TOKEN_SECRET_NAME,
  SLACK_BOT_TOKEN_SECRET_NAME,
] as const;

const environmentDetailSchema = z.object({
  config: z
    .looseObject({
      networking: z
        .looseObject({
          allowed_hosts: z.array(z.string()).nullable().optional(),
        })
        .nullable()
        .optional(),
    })
    .nullable()
    .optional(),
});

function requireApiKey(): string {
  const apiKey = process.env["ANTHROPIC_API_KEY"];
  if (apiKey === undefined || apiKey.trim() === "") {
    throw new Error(
      "ANTHROPIC_API_KEY is required. It lives in Bitwarden Secrets Manager — run this script through the BWS wrapper (see docs/managed-agents.md).",
    );
  }
  return apiKey;
}

function readSecret(secretName: string): string {
  const candidates = CREDENTIAL_SOURCE_ENV_VARS[secretName] ?? [];
  for (const envVar of candidates) {
    const value = process.env[envVar];
    if (value !== undefined && value.trim() !== "") {
      return value;
    }
  }
  throw new Error(
    `Credential "${secretName}" must be created, but none of ${candidates.join(", ")} is set. Run through the BWS wrapper (see docs/managed-agents.md); never pass a secret as a command argument.`,
  );
}

/**
 * Refuses when a remote agent's config differs from its checked-in definition.
 *
 * A deployment pins the agent version it was created with and never follows the
 * agent forward, which makes drift permanent rather than transient. Creating a
 * deployment while an agent is stale burns that prompt in for good: no later
 * sync moves it, nothing reports it, and the only way out is archiving the
 * deployment and recreating it. Activating or smoke-running is the milder case —
 * an existing deployment runs its pinned version either way — but those are the
 * moments an operator believes a change went live, so the gate refuses there
 * too. See "A deployment pins its agent version" in `docs/managed-agents.md`.
 */
function assertNoAgentDrift(agents: readonly RemoteAgent[]): void {
  const drifted = managedAgentDefinitions.filter((definition) => {
    const remote = agents.find(
      (candidate) => candidate.name === definition.name,
    );
    return remote !== undefined && !definitionMatchesRemote(definition, remote);
  });
  if (drifted.length > 0) {
    throw new Error(
      `These remote agents do not match the checked-in definitions: ${drifted.map((definition) => definition.name).join(", ")}. Run "pnpm managed-agents:sync -- --yes" first. Syncing is necessary but not sufficient for a deployment that already exists: it pins the agent version it was created with, so changing what a live schedule runs also needs the recreate procedure in docs/managed-agents.md.`,
    );
  }
}

async function assertRemoteAgentsMatch(
  client: AnthropicManagedAgentsClient,
): Promise<void> {
  assertNoAgentDrift(await client.listAgents());
}

function describe(action: ProvisioningAction): string {
  return `  ${action.action.padEnd(15)} ${action.resource.padEnd(11)} ${action.label} — ${action.detail}`;
}

async function main(): Promise<void> {
  const mode = resolveDeployMode(process.argv);
  const client = new AnthropicManagedAgentsClient(requireApiKey());

  if (
    mode.kind === "run" ||
    mode.kind === "activate" ||
    mode.kind === "pause"
  ) {
    // `runLifecycle` decides which modes enforce drift — notably never `pause`.
    // The check is deliberately not forcible: `--force` covers only the
    // pre-activation validation (error-paused and reasonless-pause), where
    // the API has reported something an operator needs to read before
    // re-arming, whereas drift is deterministic and locally verifiable.
    await runLifecycle(
      {
        client,
        ownNames: managedAgentDefinitions.map((definition) => definition.name),
        log: (message) => {
          console.log(message);
        },
        warn: (message) => {
          console.warn(message);
        },
        assertAgentsMatch: () => assertRemoteAgentsMatch(client),
      },
      mode,
    );
    return;
  }

  const [agents, environments, vaults, deployments] = await Promise.all([
    client.listAgents(),
    client.listEnvironments(),
    client.listVaults(),
    client.listDeployments(),
  ]);

  const environment = environments.find(
    (candidate) => candidate.name === AGENT_ENVIRONMENT_NAME,
  );
  const vault = vaults.find(
    (candidate) => candidate.display_name === AGENT_VAULT_DISPLAY_NAME,
  );

  const environmentAllowedHosts =
    environment === undefined
      ? undefined
      : (environmentDetailSchema.parse(
          await client.getEnvironment(environment.id),
        ).config?.networking?.allowed_hosts ?? []);

  const credentialSecretNames =
    vault === undefined
      ? []
      : (await client.listCredentials(vault.id))
          .map((credential) => credential.auth.secret_name)
          .filter((name): name is string => typeof name === "string");

  const actions = planProvisioning({
    definitions: managedAgentDefinitions,
    requiredSecretNames: REQUIRED_SECRET_NAMES,
    requiredAllowedHosts: SANDBOX_ALLOWED_HOSTS,
    state: {
      environments,
      vaults,
      credentialSecretNames,
      deployments,
      ...(environmentAllowedHosts === undefined
        ? {}
        : { environmentAllowedHosts }),
    },
  });

  console.log("Provisioning plan:");
  for (const action of actions) {
    console.log(describe(action));
  }

  const driftedNames = managedAgentDefinitions
    .filter((definition) => {
      const remote = agents.find(
        (candidate) => candidate.name === definition.name,
      );
      return (
        remote !== undefined && !definitionMatchesRemote(definition, remote)
      );
    })
    .map((definition) => definition.name);
  if (driftedNames.length > 0) {
    console.log(
      `  note            agent drift  ${driftedNames.join(", ")} — run "pnpm managed-agents:sync -- --yes" first; --yes will refuse until then`,
    );
  }

  const writes = actions.filter((action) => action.action !== "skip");
  if (mode.kind !== "apply") {
    console.log(
      writes.length === 0
        ? "Nothing to do. Everything already matches."
        : `Nothing written. Re-run with --yes to apply the ${writes.length} action(s) above.`,
    );
    return;
  }

  // Read every secret we are about to need before creating anything, so a
  // missing token fails before an environment and vault exist rather than
  // halfway through.
  const secretValues = new Map<string, string>();
  for (const action of actions) {
    if (action.resource === "credential" && action.action === "create") {
      secretValues.set(action.label, readSecret(action.label));
    }
  }

  // Refuse to provision against stale remote agents. Nothing else catches this,
  // and here the damage is permanent: the create below pins whatever agent
  // version is current, and no later sync moves a deployment forward. Which way
  // it then fails depends on how old the pinned version is. A stale but complete
  // prompt is the silent case — the schedule fires, posts the wrong thing,
  // checks in, and every status signal reads healthy. A version old enough to
  // predate the delivery instructions fails loudly instead: nothing posts, so
  // the briefing's missed check-in pages a human at its next Monday run. Both are
  // recoverable only by archiving the deployment and recreating it.
  assertNoAgentDrift(agents);

  // Dependency order: the environment and vault must exist before a deployment
  // can reference them.
  let environmentId = environment?.id;
  if (environmentId === undefined) {
    const created = await client.createEnvironment(
      AGENT_ENVIRONMENT_NAME,
      SANDBOX_ALLOWED_HOSTS,
    );
    environmentId = created.id;
    console.log(`created environment ${AGENT_ENVIRONMENT_NAME}: ${created.id}`);
  } else if (
    actions.some(
      (action) =>
        action.resource === "environment" && action.action === "update",
    )
  ) {
    await client.updateEnvironment(environmentId, SANDBOX_ALLOWED_HOSTS);
    console.log(
      `updated environment ${AGENT_ENVIRONMENT_NAME}: ${environmentId} (allowlist)`,
    );
  }

  let vaultId = vault?.id;
  if (vaultId === undefined) {
    const created = await client.createVault(AGENT_VAULT_DISPLAY_NAME);
    vaultId = created.id;
    console.log(`created vault ${AGENT_VAULT_DISPLAY_NAME}: ${created.id}`);
  }

  for (const secretName of REQUIRED_SECRET_NAMES) {
    if (credentialSecretNames.includes(secretName)) {
      continue;
    }
    const host = CREDENTIAL_HOSTS[secretName];
    if (host === undefined) {
      throw new Error(
        `No allowed host configured for credential ${secretName}`,
      );
    }
    const secretValue = secretValues.get(secretName);
    if (secretValue === undefined) {
      throw new Error(`No secret value resolved for ${secretName}`);
    }
    const created = await client.createEnvironmentVariableCredential({
      vaultId,
      displayName: `${secretName} (managed agents)`,
      secretName,
      secretValue,
      allowedHosts: [host],
    });
    console.log(
      `created credential ${secretName}: ${created.id} (host ${host})`,
    );
  }

  for (const definition of managedAgentDefinitions) {
    if (deployments.some((deployment) => deployment.name === definition.name)) {
      continue;
    }
    const agent = agents.find(
      (candidate) => candidate.name === definition.name,
    );
    if (agent === undefined) {
      throw new Error(
        `Agent "${definition.name}" does not exist remotely. Run pnpm managed-agents:sync -- --yes first.`,
      );
    }
    const created = await client.createDeployment({
      name: definition.name,
      agentId: agent.id,
      environmentId,
      vaultIds: [vaultId],
      kickoffMessage: definition.schedule.kickoffMessage,
      cronExpression: definition.schedule.cronExpression,
      timezone: definition.schedule.timezone,
    });
    // Created deployments are active. Pause immediately so that provisioning
    // never silently arms a schedule; --activate is the deliberate go-live.
    // If the pause fails the deployment is left armed and a re-run would plan
    // `skip`, so say so loudly rather than letting a generic API error hide it.
    let paused;
    try {
      paused = await client.pauseDeployment(created.id);
    } catch (error: unknown) {
      throw new Error(
        `Created deployment ${definition.name} (${created.id}) but FAILED TO PAUSE it. It is ARMED and will fire at "${definition.schedule.cronExpression}" ${definition.schedule.timezone}. Run: pnpm managed-agents:deploy -- --pause`,
        { cause: error },
      );
    }
    console.log(
      `created deployment ${definition.name}: ${created.id} (${definition.schedule.cronExpression} ${definition.schedule.timezone}), now ${paused.status}`,
    );
  }

  console.log(
    "Provisioned and paused. Smoke test with --run <name>, then --activate.",
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
