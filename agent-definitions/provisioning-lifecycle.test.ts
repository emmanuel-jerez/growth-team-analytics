/**
 * Pins the lifecycle ordering guarantees. These are the operations that start
 * and stop unattended runs against production data, and every property here
 * failed a review round at least once: `--activate` used to act on every
 * deployment in the workspace, and it used to mutate before aborting.
 */

import { describe, expect, it } from "vitest";

import type { DeploymentResource } from "./anthropic-client";
import { runLifecycle } from "./provisioning-lifecycle";
import type { LifecycleClient } from "./provisioning-lifecycle";

const OWN = ["growth-daily-briefing", "growth-data-health-watchdog"];

function deployment(
  name: string,
  overrides: Partial<DeploymentResource> = {},
): DeploymentResource {
  return {
    id: `depl_${name}`,
    name,
    status: "paused",
    paused_reason: { type: "manual" },
    ...overrides,
  };
}

function fakeClient(deployments: DeploymentResource[]): {
  client: LifecycleClient;
  calls: string[];
} {
  const calls: string[] = [];
  return {
    calls,
    client: {
      listDeployments: async () => deployments,
      pauseDeployment: async (id) => {
        calls.push(`pause:${id}`);
        return deployment("x", { id, status: "paused" });
      },
      unpauseDeployment: async (id) => {
        calls.push(`unpause:${id}`);
        return deployment("x", { id, status: "active" });
      },
      runDeployment: async (id) => {
        calls.push(`run:${id}`);
        return {};
      },
    },
  };
}

function run(
  deployments: DeploymentResource[],
  mode: Parameters<typeof runLifecycle>[1],
  options: { drifted?: boolean } = {},
): { promise: Promise<void>; calls: string[]; warnings: string[] } {
  const { client, calls } = fakeClient(deployments);
  const warnings: string[] = [];
  return {
    promise: runLifecycle(
      {
        client,
        ownNames: OWN,
        log: () => {},
        warn: (message) => warnings.push(message),
        assertAgentsMatch: async () => {
          if (options.drifted === true) {
            throw new Error("agents do not match the checked-in definitions");
          }
        },
      },
      mode,
    ),
    calls,
    warnings,
  };
}

describe("runLifecycle activate", () => {
  it("arms only the deployments this repo owns", async () => {
    const { promise, calls } = run(
      [
        deployment("growth-daily-briefing"),
        deployment("someone-elses-deployment"),
      ],
      { kind: "activate", force: false },
    );
    await promise;
    expect(calls).toEqual(["unpause:depl_growth-daily-briefing"]);
  });

  it("refuses an auto-paused deployment without mutating anything", async () => {
    // The briefing is safe to arm and comes first; the watchdog was paused by
    // an error. Validating inside the mutation loop would leave the briefing
    // armed while reporting that nothing changed.
    const { promise, calls } = run(
      [
        deployment("growth-daily-briefing"),
        deployment("growth-data-health-watchdog", {
          paused_reason: {
            type: "error",
            error: { type: "vault_archived_error", message: "vault archived" },
          },
        }),
      ],
      { kind: "activate", force: false },
    );
    await expect(promise).rejects.toThrow(/vault_archived_error/u);
    expect(calls).toEqual([]);
  });

  it("refuses when a paused deployment reports no reason at all", async () => {
    // Whether the list projection carries paused_reason is unverified against
    // the live API. Reading absence as "manually paused" would silently defeat
    // the guard for the one case it exists to catch.
    const { promise, calls } = run(
      [deployment("growth-daily-briefing", { paused_reason: undefined })],
      { kind: "activate", force: false },
    );
    await expect(promise).rejects.toThrow(/no paused_reason/u);
    expect(calls).toEqual([]);
  });

  it("proceeds under --force, which is the documented escape hatch", async () => {
    const { promise, calls } = run(
      [deployment("growth-daily-briefing", { paused_reason: undefined })],
      { kind: "activate", force: true },
    );
    await promise;
    expect(calls).toEqual(["unpause:depl_growth-daily-briefing"]);
  });

  it("fails loudly when nothing has been provisioned yet", async () => {
    const { promise } = run([], { kind: "activate", force: false });
    await expect(promise).rejects.toThrow(/No deployment matches/u);
  });

  it("never steers an unmatched deployment towards a duplicate create", async () => {
    // The recovery advice matters: --yes on a renamed deployment would create a
    // second one posting to the same executive channel.
    const { promise } = run([deployment("growth-daily-briefing-old")], {
      kind: "activate",
      force: false,
    });
    await expect(promise).rejects.toThrow(/do NOT run --yes/u);
  });

  it("refuses an unrecognized status even when a reason is absent", async () => {
    const { promise, calls } = run(
      [
        deployment("growth-daily-briefing", {
          status: "paused",
          paused_reason: undefined,
        }),
      ],
      { kind: "activate", force: false },
    );
    await expect(promise).rejects.toThrow(/no paused_reason/u);
    expect(calls).toEqual([]);
  });
});

describe("runLifecycle pause", () => {
  it("pauses owned deployments regardless of why they are paused", async () => {
    // Pause is the kill switch; it must never be blocked by a validation rule.
    const { promise, calls } = run(
      [
        deployment("growth-daily-briefing", {
          status: "active",
          paused_reason: null,
        }),
        deployment("growth-data-health-watchdog", {
          paused_reason: { type: "error", error: { type: "boom" } },
        }),
      ],
      { kind: "pause" },
    );
    await promise;
    expect(calls).toEqual([
      "pause:depl_growth-daily-briefing",
      "pause:depl_growth-data-health-watchdog",
    ]);
  });
});

describe("runLifecycle run", () => {
  it("triggers exactly one manual run and never unpauses", async () => {
    const { promise, calls } = run(
      [
        deployment("growth-daily-briefing"),
        deployment("growth-data-health-watchdog"),
      ],
      { kind: "run", deploymentName: "growth-daily-briefing" },
    );
    await promise;
    expect(calls).toEqual(["run:depl_growth-daily-briefing"]);
  });

  it("names the known deployments when asked for one that does not exist", async () => {
    const { promise } = run([deployment("growth-daily-briefing")], {
      kind: "run",
      deploymentName: "typo",
    });
    await expect(promise).rejects.toThrow(/growth-daily-briefing/u);
  });
});

describe("runLifecycle agent-drift gate", () => {
  it("blocks activate when a remote agent is stale", async () => {
    // An existing deployment runs its pinned agent version regardless, so this
    // gate is not protecting the run itself. It refuses at the point where an
    // operator would otherwise believe a synced change had gone live.
    const { promise, calls } = run(
      [deployment("growth-daily-briefing")],
      { kind: "activate", force: false },
      { drifted: true },
    );
    await expect(promise).rejects.toThrow(/do not match/u);
    expect(calls).toEqual([]);
  });

  it("blocks activate even under --force", async () => {
    // --force covers the pause-reason check only. Drift is deterministic, so
    // bypassing it has no legitimate use.
    const { promise, calls } = run(
      [deployment("growth-daily-briefing")],
      { kind: "activate", force: true },
      { drifted: true },
    );
    await expect(promise).rejects.toThrow(/do not match/u);
    expect(calls).toEqual([]);
  });

  it("blocks a smoke run when a remote agent is stale", async () => {
    const { promise, calls } = run(
      [deployment("growth-daily-briefing")],
      { kind: "run", deploymentName: "growth-daily-briefing" },
      { drifted: true },
    );
    await expect(promise).rejects.toThrow(/do not match/u);
    expect(calls).toEqual([]);
  });

  it("NEVER blocks pause — it only warns", async () => {
    // Pause is the kill switch. Drift has no protective value here because
    // pausing only reduces activity, and the drift window right after a prompt
    // edit is exactly when agents are most likely to need stopping.
    const { promise, calls, warnings } = run(
      [deployment("growth-daily-briefing", { status: "active" })],
      { kind: "pause" },
      { drifted: true },
    );
    await promise;
    expect(calls).toEqual(["pause:depl_growth-daily-briefing"]);
    expect(warnings.join(" ")).toContain("pausing anyway despite agent drift");
  });
});

describe("runLifecycle run scoping", () => {
  it("refuses to trigger a deployment this repo does not own", async () => {
    const { promise, calls } = run([deployment("someone-elses-deployment")], {
      kind: "run",
      deploymentName: "someone-elses-deployment",
    });
    await expect(promise).rejects.toThrow(/does not own/u);
    expect(calls).toEqual([]);
  });
});

describe("runLifecycle failure aggregation", () => {
  it("pauses the second deployment even when the first fails", async () => {
    // Pause is not blocked by a rule any more; it must not be blocked by a
    // sibling either. The second target may be the misbehaving one.
    const attempted: string[] = [];
    const client: LifecycleClient = {
      listDeployments: async () => [
        deployment("growth-daily-briefing", { status: "active" }),
        deployment("growth-data-health-watchdog", { status: "active" }),
      ],
      pauseDeployment: async (id) => {
        attempted.push(id);
        if (id === "depl_growth-daily-briefing") {
          throw new Error("api exploded");
        }
        return deployment("x", { id, status: "paused" });
      },
      unpauseDeployment: async () => {
        throw new Error("not used");
      },
      runDeployment: async () => ({}),
    };
    const promise = runLifecycle(
      {
        client,
        ownNames: OWN,
        log: () => {},
        assertAgentsMatch: async () => {},
      },
      { kind: "pause" },
    );
    await expect(promise).rejects.toThrow(/1 of 2/u);
    expect(attempted).toEqual([
      "depl_growth-daily-briefing",
      "depl_growth-data-health-watchdog",
    ]);
  });
});
