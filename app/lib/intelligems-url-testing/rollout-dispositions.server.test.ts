import { describe, expect, it } from "vitest";

import type {
  IntelligemsExperienceDisposition,
  IntelligemsExperienceSnapshot,
} from "../db/db.types";
import {
  applyApprovedIntelligemsRolloutDispositions,
  overrideIntelligemsDispositionToDefault,
  type IntelligemsRolloutDispositionDao,
} from "./rollout-dispositions.server";
import { INTELLIGEMS_APPROVED_ROLLOUT_DISPOSITIONS } from "./rollout-cohort";

describe("Intelligems rollout dispositions", () => {
  it("applies the approved stable IDs once and stays idempotent", async () => {
    const harness = createHarness();

    const first = await applyApprovedIntelligemsRolloutDispositions(
      harness.dao,
    );
    const second = await applyApprovedIntelligemsRolloutDispositions(
      harness.dao,
    );

    expect(first.appliedExperienceIds).toEqual(
      INTELLIGEMS_APPROVED_ROLLOUT_DISPOSITIONS.map(
        (policy) => policy.experienceId,
      ),
    );
    expect(second.unchangedExperienceIds).toEqual(
      INTELLIGEMS_APPROVED_ROLLOUT_DISPOSITIONS.map(
        (policy) => policy.experienceId,
      ),
    );
    expect(harness.appended).toHaveLength(6);
  });

  it("refuses to replace an audited operator override", async () => {
    const harness = createHarness();
    const policy = INTELLIGEMS_APPROVED_ROLLOUT_DISPOSITIONS[0];
    if (policy === undefined) throw new Error("Expected approved policy.");
    harness.current.set(
      policy.experienceId,
      disposition({
        experienceId: policy.experienceId,
        disposition: "default",
        actorKind: "user",
      }),
    );

    await expect(
      applyApprovedIntelligemsRolloutDispositions(harness.dao),
    ).rejects.toThrowError(/audited default override/u);
    expect(harness.appended).toHaveLength(0);
  });

  it("appends a user-attributed default override with a reason", async () => {
    const harness = createHarness();
    const policy = INTELLIGEMS_APPROVED_ROLLOUT_DISPOSITIONS[1];
    if (policy === undefined) throw new Error("Expected approved policy.");
    harness.current.set(
      policy.experienceId,
      disposition({
        experienceId: policy.experienceId,
        disposition: policy.disposition,
        actorKind: "system",
      }),
    );

    const result = await overrideIntelligemsDispositionToDefault(harness.dao, {
      experienceId: policy.experienceId,
      reason: "Approved for Attribution after evidence review.",
      actor: {
        clerkUserId: "user-1",
        email: "admin@example.com",
      },
    });

    expect(result.status).toBe("success");
    expect(harness.appended.at(-1)).toMatchObject({
      experienceId: policy.experienceId,
      disposition: "default",
      reason: "Approved for Attribution after evidence review.",
      actorKind: "user",
      actorClerkUserId: "user-1",
      actorEmail: "admin@example.com",
    });
  });
});

function createHarness(): {
  dao: IntelligemsRolloutDispositionDao;
  current: Map<string, IntelligemsExperienceDisposition>;
  appended: Array<
    Parameters<IntelligemsRolloutDispositionDao["appendDisposition"]>[0]
  >;
} {
  const experiences = new Map(
    INTELLIGEMS_APPROVED_ROLLOUT_DISPOSITIONS.map((policy) => [
      policy.experienceId,
      experience(policy.experienceId, policy.expectedName),
    ]),
  );
  const current = new Map<string, IntelligemsExperienceDisposition>();
  const appended: Array<
    Parameters<IntelligemsRolloutDispositionDao["appendDisposition"]>[0]
  > = [];
  return {
    current,
    appended,
    dao: {
      async loadExperience(experienceId) {
        return experiences.get(experienceId) ?? null;
      },
      async loadCurrentDisposition(experienceId) {
        return current.get(experienceId) ?? null;
      },
      async appendDisposition(input) {
        appended.push(input);
        const row = disposition(input);
        current.set(input.experienceId, row);
        return row;
      },
    },
  };
}

function experience(
  experienceId: string,
  name: string,
): IntelligemsExperienceSnapshot {
  return {
    experienceId,
    name,
    type: "content/url",
    category: "experiment",
    status: "started",
    startedAt: new Date("2026-07-10T12:00:00.000Z"),
    pausedAt: null,
    endedAt: null,
    lastUpdatedAt: new Date("2026-07-10T12:00:00.000Z"),
    fetchedAt: new Date("2026-07-29T12:00:00.000Z"),
    rawPayload: {},
    syncStatus: "synced",
    syncErrorMessage: null,
    lastIngestRunId: null,
  };
}

function disposition(
  input: Partial<IntelligemsExperienceDisposition> & {
    experienceId: string;
    disposition: string;
    actorKind: string;
  },
): IntelligemsExperienceDisposition {
  return {
    id: input.id ?? crypto.randomUUID(),
    experienceId: input.experienceId,
    disposition: input.disposition,
    reason: input.reason ?? "Recorded policy reason.",
    actorKind: input.actorKind,
    actorClerkUserId: input.actorClerkUserId ?? null,
    actorEmail: input.actorEmail ?? null,
    createdAt: input.createdAt ?? new Date("2026-07-29T12:00:00.000Z"),
  };
}
