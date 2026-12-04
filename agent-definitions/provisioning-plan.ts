/**
 * Pure planning for managed agent provisioning (plan: Claude agents
 * initiative, MR 3). No I/O, so the reconciliation rules are unit-testable
 * without touching the live API — the same split as `sync-plan.ts`.
 *
 * Reconciliation is create-if-missing, matched by name. Nothing here updates
 * or deletes:
 *
 * - Environments are not versioned, but they can be updated in place, so an
 *   allowlist change is an `update` — config changes apply to new containers
 *   and every session gets a fresh one.
 * - Credential secret values are write-only and never returned, so existence
 *   is all that can be compared. A rotation must be an explicit human act,
 *   never something a reconcile loop infers.
 * - Deployments are created paused. Activation is a separate command so that
 *   "provision" and "start running against production data" can never be the
 *   same keystroke.
 */

import { z } from "zod";

import type { ManagedAgentDefinition } from "./managed-agents.types";

const pausedReasonSchema = z
  .looseObject({
    type: z.string().optional(),
    error: z
      .looseObject({
        type: z.string().optional(),
        message: z.string().optional(),
      })
      .nullish(),
  })
  .nullable();

/** Environment shared by both agents: same three hosts, same restrictions. */
export const AGENT_ENVIRONMENT_NAME = "growth-agents-cloud";

/**
 * One vault holds both credentials. Vaults are the per-session credential
 * bundle, and both agents need exactly the same two secrets.
 */
export const AGENT_VAULT_DISPLAY_NAME = "growth-agents";

export type DeployMode =
  | { kind: "plan" }
  | { kind: "apply" }
  | { kind: "activate"; force: boolean }
  | { kind: "pause" }
  | { kind: "run"; deploymentName: string };

/**
 * Argument parsing, ordered so the safest interpretation wins a conflict:
 * `--dry-run` beats `--yes`, and any read-only or reversible mode beats
 * activation. Same defensive precedence as `resolveSyncMode`.
 */
export function resolveDeployMode(argv: readonly string[]): DeployMode {
  if (argv.includes("--dry-run")) {
    return { kind: "plan" };
  }
  if (argv.includes("--pause")) {
    return { kind: "pause" };
  }
  const runIndex = argv.indexOf("--run");
  if (runIndex !== -1) {
    const deploymentName = argv[runIndex + 1];
    if (deploymentName === undefined || deploymentName.startsWith("--")) {
      throw new Error("--run requires a deployment name (the agent name)");
    }
    return { kind: "run", deploymentName };
  }
  if (argv.includes("--activate")) {
    return { kind: "activate", force: argv.includes("--force") };
  }
  if (argv.includes("--yes")) {
    return { kind: "apply" };
  }
  return { kind: "plan" };
}

export type ProvisioningResource =
  "environment" | "vault" | "credential" | "deployment";

export interface ProvisioningAction {
  action: "create" | "update" | "skip";
  resource: ProvisioningResource;
  label: string;
  detail: string;
}

export interface ProvisioningState {
  environments: readonly { id: string; name: string }[];
  vaults: readonly { id: string; display_name: string }[];
  /** `secret_name`s already present in the matched vault, if it exists. */
  credentialSecretNames: readonly string[];
  deployments: readonly { id: string; name: string; status: string }[];
  /** Allowlist reported by the matched environment, if it exists. */
  environmentAllowedHosts?: readonly string[];
}

export interface ProvisioningPlanInput {
  definitions: readonly ManagedAgentDefinition[];
  requiredSecretNames: readonly string[];
  requiredAllowedHosts: readonly string[];
  state: ProvisioningState;
}

export function planProvisioning(
  input: ProvisioningPlanInput,
): ProvisioningAction[] {
  const actions: ProvisioningAction[] = [];

  const environment = input.state.environments.find(
    (candidate) => candidate.name === AGENT_ENVIRONMENT_NAME,
  );
  if (environment === undefined) {
    actions.push({
      action: "create",
      resource: "environment",
      label: AGENT_ENVIRONMENT_NAME,
      detail: `limited networking, allowed hosts: ${input.requiredAllowedHosts.join(", ")}`,
    });
  } else if (
    input.state.environmentAllowedHosts !== undefined &&
    !sameHostSet(
      input.state.environmentAllowedHosts,
      input.requiredAllowedHosts,
    )
  ) {
    actions.push({
      action: "update",
      resource: "environment",
      label: AGENT_ENVIRONMENT_NAME,
      detail: `allowlist drift — remote [${[...input.state.environmentAllowedHosts].sort().join(", ")}] vs required [${[...input.requiredAllowedHosts].sort().join(", ")}]; updated in place, no recreate and no deployment changes`,
    });
  } else {
    actions.push({
      action: "skip",
      resource: "environment",
      label: AGENT_ENVIRONMENT_NAME,
      detail: `already exists (${environment.id})`,
    });
  }

  const vault = input.state.vaults.find(
    (candidate) => candidate.display_name === AGENT_VAULT_DISPLAY_NAME,
  );
  actions.push(
    vault === undefined
      ? {
          action: "create",
          resource: "vault",
          label: AGENT_VAULT_DISPLAY_NAME,
          detail: "no vault with this display name",
        }
      : {
          action: "skip",
          resource: "vault",
          label: AGENT_VAULT_DISPLAY_NAME,
          detail: `already exists (${vault.id})`,
        },
  );

  for (const secretName of input.requiredSecretNames) {
    const present =
      vault !== undefined &&
      input.state.credentialSecretNames.includes(secretName);
    actions.push(
      present
        ? {
            action: "skip",
            resource: "credential",
            label: secretName,
            detail:
              "already present; secret values are write-only, so rotation is a separate deliberate act",
          }
        : {
            action: "create",
            resource: "credential",
            label: secretName,
            detail: "header-only, host-scoped environment_variable credential",
          },
    );
  }

  for (const definition of input.definitions) {
    const deployment = input.state.deployments.find(
      (candidate) => candidate.name === definition.name,
    );
    actions.push(
      deployment === undefined
        ? {
            action: "create",
            resource: "deployment",
            label: definition.name,
            detail: `${definition.schedule.cronExpression} ${definition.schedule.timezone}, created paused`,
          }
        : {
            action: "skip",
            resource: "deployment",
            label: definition.name,
            detail: `already exists (${deployment.id}, status ${deployment.status})`,
          },
    );
  }

  return actions;
}

function sameHostSet(
  left: readonly string[],
  right: readonly string[],
): boolean {
  const a = [...new Set(left)].sort();
  const b = [...new Set(right)].sort();
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

/**
 * Returns a human-readable reason when a deployment was paused by an error
 * rather than by a person, or `null` for a manual pause. A manual pause has
 * `{"type": "manual"}`; an auto-pause mirrors the failed run's `error.type`.
 *
 * Parsed rather than asserted: an unrecognized shape must not be mistaken for
 * a manual pause, because that is the reading that would re-arm a broken
 * schedule.
 */
export function describePausedReason(reason: unknown): string | null {
  const parsed = pausedReasonSchema.safeParse(reason);
  if (!parsed.success || parsed.data === null) {
    return reason === null || reason === undefined
      ? null
      : JSON.stringify(reason);
  }
  const { type, error } = parsed.data;
  if (type === "manual") {
    return null;
  }
  if (error !== null && error !== undefined) {
    const parts = [error.type, error.message].filter(
      (part): part is string => typeof part === "string",
    );
    if (parts.length > 0) {
      return parts.join(": ");
    }
  }
  return type ?? JSON.stringify(reason);
}
