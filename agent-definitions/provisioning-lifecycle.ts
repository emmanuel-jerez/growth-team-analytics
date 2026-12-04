/**
 * Deployment lifecycle actions, split from `deploy.ts` so they can be tested
 * against a fake client (importing `deploy.ts` executes its CLI).
 *
 * These are the operations that start and stop unattended runs against
 * production data, so the ordering guarantees here are the point: nothing is
 * mutated until every deployment has been validated, and an ambiguous pause
 * reason refuses rather than guesses.
 */

import type { DeploymentResource } from "./anthropic-client";
import { describePausedReason } from "./provisioning-plan";

export interface LifecycleClient {
  listDeployments(): Promise<DeploymentResource[]>;
  pauseDeployment(deploymentId: string): Promise<DeploymentResource>;
  unpauseDeployment(deploymentId: string): Promise<DeploymentResource>;
  runDeployment(deploymentId: string): Promise<unknown>;
}

export type LifecycleMode =
  | { kind: "run"; deploymentName: string }
  | { kind: "activate"; force: boolean }
  | { kind: "pause" };

export interface LifecycleDeps {
  client: LifecycleClient;
  ownNames: readonly string[];
  log: (message: string) => void;
  /**
   * Throws when a remote agent differs from its checked-in definition. Lives
   * here as an injected dependency so the mode-to-guard mapping is testable:
   * which modes enforce it is a safety property, and it was previously decided
   * in an untested CLI shell.
   */
  assertAgentsMatch: () => Promise<void>;
  warn?: ((message: string) => void) | undefined;
}

export async function runLifecycle(
  deps: LifecycleDeps,
  mode: LifecycleMode,
): Promise<void> {
  // Drift blocks the modes that start work. It must NEVER block `pause`:
  // pausing only reduces activity, so the guard has no protective value there
  // and would remove the stop button exactly when it is needed — including in
  // the window right after a prompt edit, which is when agents are most likely
  // to be misbehaving. Downgraded to a warning instead.
  if (mode.kind === "pause") {
    try {
      await deps.assertAgentsMatch();
    } catch (error: unknown) {
      deps.warn?.(
        `[managed-agents] pausing anyway despite agent drift: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  } else {
    await deps.assertAgentsMatch();
  }

  const deployments = await deps.client.listDeployments();

  if (mode.kind === "run") {
    if (!deps.ownNames.includes(mode.deploymentName)) {
      throw new Error(
        `"${mode.deploymentName}" is not one of this repo's deployments (${deps.ownNames.join(", ")}). Refusing to trigger a deployment this repo does not own.`,
      );
    }
    const deployment = deployments.find(
      (candidate) => candidate.name === mode.deploymentName,
    );
    if (deployment === undefined) {
      const known =
        deployments.map((d) => d.name ?? d.id).join(", ") || "(none)";
      throw new Error(
        `No deployment named "${mode.deploymentName}". Known: ${known}`,
      );
    }
    await deps.client.runDeployment(deployment.id);
    deps.log(
      `triggered a manual run of ${mode.deploymentName} (${deployment.id}). A manual run works while paused and does not emit deployment_run webhooks; check the session in the console and the Slack channel.`,
    );
    return;
  }

  // Scoped to the deployments this repo owns. The workspace may hold others,
  // and a blanket unpause would arm somebody else's schedule.
  const owned = new Set(deps.ownNames);
  const targets = deployments.filter((deployment) =>
    owned.has(deployment.name),
  );
  if (targets.length === 0) {
    // Deliberately does not say "run --yes": if a deployment exists but was
    // not matched, --yes would create a second one posting to the same
    // executive channel. Names come from a strictly parsed projection, so an
    // empty match means either nothing is provisioned or the names diverged.
    const known = deployments.map((d) => d.name).join(", ") || "(none)";
    throw new Error(
      `No deployment matches this repo's definitions (${deps.ownNames.join(", ")}). Deployments seen: ${known}. If one of those is a renamed version of ours, reconcile it in the Anthropic console — do NOT run --yes, which would create a duplicate.`,
    );
  }

  // Validate every target before mutating any of them. Checking inside the
  // mutation loop would leave the first deployment unpaused while reporting
  // that nothing changed — and a partial activation is the worst outcome,
  // because the operator believes the go-live did not happen.
  if (mode.kind === "activate" && !mode.force) {
    const blockers: string[] = [];
    for (const deployment of targets) {
      const label = deployment.name;
      const reason = describePausedReason(deployment.paused_reason);
      if (reason !== null) {
        blockers.push(
          `${label} was paused by an error, not by a person: ${reason}`,
        );
        continue;
      }
      // An absent reason is NOT evidence of a manual pause. The API documents
      // `paused_reason` as non-null exactly when status is `paused`, so this
      // branch means the projection changed — and reading absence as "manual"
      // would silently defeat the guard above. Keyed on `status !== "active"`
      // rather than `=== "paused"` so a new status spelling also refuses.
      if (
        deployment.status !== "active" &&
        (deployment.paused_reason === undefined ||
          deployment.paused_reason === null)
      ) {
        blockers.push(
          `${label} is paused but reports no paused_reason, so this cannot tell a manual pause from an auto-pause`,
        );
      }
    }
    if (blockers.length > 0) {
      throw new Error(
        `Refusing to activate; nothing was changed:\n  - ${blockers.join("\n  - ")}\nConfirm in the Anthropic console that these are safe to arm, then re-run with --activate --force.`,
      );
    }
  }

  const failures: string[] = [];
  for (const deployment of targets) {
    const label = deployment.name;
    try {
      const updated =
        mode.kind === "activate"
          ? await deps.client.unpauseDeployment(deployment.id)
          : await deps.client.pauseDeployment(deployment.id);
      const upcoming = updated.schedule?.upcoming_runs_at?.[0];
      deps.log(
        `${mode.kind === "activate" ? "activated" : "paused"} ${label}: status ${updated.status}${upcoming === undefined ? "" : `, next run ${upcoming}`}`,
      );
    } catch (error: unknown) {
      // Never let one target stop the others. For `pause` in particular, a
      // failure on the first deployment must not leave the second — possibly
      // the misbehaving one — still running. Errors are aggregated and thrown
      // after every target has been attempted.
      failures.push(
        `${label}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  if (failures.length > 0) {
    throw new Error(
      `${mode.kind === "activate" ? "Activation" : "Pause"} failed for ${failures.length} of ${targets.length} deployment(s) — the others were still attempted:\n  - ${failures.join("\n  - ")}`,
    );
  }
}
