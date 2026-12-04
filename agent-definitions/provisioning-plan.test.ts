/**
 * Unit tests for provisioning reconciliation. The consequences of getting this
 * wrong are asymmetric — a duplicate deployment double-posts to the executive
 * channel, and an accidental activation starts running against production data
 * — so the argument precedence and the create/skip decisions are pinned here
 * rather than discovered live.
 */

import { describe, expect, it } from "vitest";

import { dailyBriefingAgent } from "./daily-briefing";
import { dataHealthWatchdogAgent } from "./data-health-watchdog";
import {
  AGENT_ENVIRONMENT_NAME,
  AGENT_VAULT_DISPLAY_NAME,
  planProvisioning,
  resolveDeployMode,
} from "./provisioning-plan";
import type {
  ProvisioningAction,
  ProvisioningState,
} from "./provisioning-plan";

const definitions = [dailyBriefingAgent, dataHealthWatchdogAgent];
const secretNames = ["AGENT_TOOLS_TOKEN_MANAGED", "SLACK_BOT_TOKEN"] as const;
const allowedHosts = ["app.example.com", "slack.com", "sentry.example.com"];

const emptyState: ProvisioningState = {
  environments: [],
  vaults: [],
  credentialSecretNames: [],
  deployments: [],
};

function plan(state: ProvisioningState): ProvisioningAction[] {
  return planProvisioning({
    definitions,
    requiredSecretNames: secretNames,
    requiredAllowedHosts: allowedHosts,
    state,
  });
}

function find(
  actions: ProvisioningAction[],
  resource: string,
  label: string,
): ProvisioningAction {
  const match = actions.find(
    (action) => action.resource === resource && action.label === label,
  );
  if (match === undefined) {
    throw new Error(`No ${resource} action for ${label}`);
  }
  return match;
}

describe("resolveDeployMode", () => {
  it("defaults to a read-only plan", () => {
    expect(resolveDeployMode(["node", "deploy.ts"])).toEqual({ kind: "plan" });
  });

  it("lets --dry-run override --yes", () => {
    // Same precedence as resolveSyncMode: when a caller passes both, the
    // non-writing intent is the safe reading.
    expect(resolveDeployMode(["--yes", "--dry-run"])).toEqual({ kind: "plan" });
  });

  it("lets --pause override --activate", () => {
    // Pause is the kill switch. A conflicting invocation must not go live.
    expect(resolveDeployMode(["--activate", "--pause"])).toEqual({
      kind: "pause",
    });
  });

  it("requires --yes to apply", () => {
    expect(resolveDeployMode(["--yes"])).toEqual({ kind: "apply" });
  });

  it("treats --activate as its own mode, not an apply", () => {
    expect(resolveDeployMode(["--activate"])).toEqual({
      kind: "activate",
      force: false,
    });
  });

  it("carries --force only when asked, and never implies it", () => {
    expect(resolveDeployMode(["--activate", "--force"])).toEqual({
      kind: "activate",
      force: true,
    });
    // --force must not smuggle an activation past --pause.
    expect(resolveDeployMode(["--pause", "--force"])).toEqual({
      kind: "pause",
    });
  });

  it("reads the deployment name after --run", () => {
    expect(resolveDeployMode(["--run", "growth-daily-briefing"])).toEqual({
      kind: "run",
      deploymentName: "growth-daily-briefing",
    });
  });

  it("rejects --run without a name instead of guessing one", () => {
    expect(() => resolveDeployMode(["--run"])).toThrow(
      /requires a deployment/u,
    );
    expect(() => resolveDeployMode(["--run", "--yes"])).toThrow(
      /requires a deployment/u,
    );
  });
});

describe("planProvisioning", () => {
  it("creates every resource from an empty workspace", () => {
    const actions = plan(emptyState);
    expect(actions.filter((action) => action.action === "create")).toHaveLength(
      // environment + vault + 2 credentials + 2 deployments
      6,
    );
    expect(
      find(actions, "deployment", dailyBriefingAgent.name).detail,
    ).toContain("created paused");
  });

  it("skips everything that already exists", () => {
    const actions = plan({
      environments: [{ id: "env_1", name: AGENT_ENVIRONMENT_NAME }],
      vaults: [{ id: "vlt_1", display_name: AGENT_VAULT_DISPLAY_NAME }],
      credentialSecretNames: [...secretNames],
      deployments: definitions.map((definition, index) => ({
        id: `depl_${index}`,
        name: definition.name,
        status: "paused",
      })),
      environmentAllowedHosts: allowedHosts,
    });
    expect(actions.every((action) => action.action === "skip")).toBe(true);
  });

  it("repairs allowlist drift in place rather than recreating", () => {
    // POST /v1/environments/{id} accepts config.networking.allowed_hosts, and
    // config changes apply to new containers — every session gets a fresh one.
    // Recreating would force recreating the deployments that reference it,
    // which is the riskier operation.
    const actions = plan({
      ...emptyState,
      environments: [{ id: "env_1", name: AGENT_ENVIRONMENT_NAME }],
      environmentAllowedHosts: ["app.example.com"],
    });
    const environment = find(actions, "environment", AGENT_ENVIRONMENT_NAME);
    expect(environment.action).toBe("update");
    expect(environment.detail).toContain("slack.com");
  });

  it("ignores allowlist order and duplicates", () => {
    const actions = plan({
      ...emptyState,
      environments: [{ id: "env_1", name: AGENT_ENVIRONMENT_NAME }],
      environmentAllowedHosts: [...allowedHosts].reverse().concat("slack.com"),
    });
    expect(find(actions, "environment", AGENT_ENVIRONMENT_NAME).action).toBe(
      "skip",
    );
  });

  it("plans credential creates when the vault itself is missing", () => {
    // Credential names cannot already exist inside a vault that does not.
    const actions = plan({
      ...emptyState,
      credentialSecretNames: [...secretNames],
    });
    for (const secretName of secretNames) {
      expect(find(actions, "credential", secretName).action).toBe("create");
    }
  });

  it("never plans a delete or archive", () => {
    // Archival is permanent on the Anthropic side, so it stays a human act.
    const actions = plan(emptyState);
    for (const action of actions) {
      expect(["create", "update", "skip"]).toContain(action.action);
    }
  });

  it("never plans an update for anything but the environment", () => {
    // Credential values are write-only and deployments are matched by name;
    // neither can be diffed, so an "update" for them would be a lie.
    const actions = plan({
      ...emptyState,
      environments: [{ id: "env_1", name: AGENT_ENVIRONMENT_NAME }],
      environmentAllowedHosts: ["app.example.com"],
    });
    for (const action of actions.filter((a) => a.action === "update")) {
      expect(action.resource).toBe("environment");
    }
  });

  it("matches deployments by name so a rename cannot double-provision", () => {
    const actions = plan({
      ...emptyState,
      deployments: [
        { id: "depl_old", name: "growth-daily-briefing-old", status: "active" },
      ],
    });
    expect(find(actions, "deployment", dailyBriefingAgent.name).action).toBe(
      "create",
    );
  });
});
