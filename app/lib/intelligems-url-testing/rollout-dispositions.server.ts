import { eq } from "drizzle-orm";

import type { AdminAuditActor } from "../admin/audit-actor.server";
import type { Database } from "../db";
import type {
  IntelligemsExperienceDisposition,
  IntelligemsExperienceSnapshot,
} from "../db/db.types";
import { intelligemsExperienceSnapshots } from "../db/schema";
import { createIntelligemsResolutionStateDao } from "./resolution-state.server";
import {
  INTELLIGEMS_APPROVED_ROLLOUT_DISPOSITIONS,
  isIntelligemsInitialRolloutCandidate,
  type IntelligemsApprovedRolloutDisposition,
} from "./rollout-cohort";

export interface IntelligemsRolloutDispositionDao {
  loadExperience(
    experienceId: string,
  ): Promise<IntelligemsExperienceSnapshot | null>;
  loadCurrentDisposition(
    experienceId: string,
  ): Promise<IntelligemsExperienceDisposition | null>;
  appendDisposition(input: {
    experienceId: string;
    disposition: "default" | "ignored" | "excluded_non_attribution";
    reason: string;
    actorKind: "system" | "user";
    actorClerkUserId?: string | null;
    actorEmail?: string | null;
  }): Promise<IntelligemsExperienceDisposition>;
}

export interface ApplyApprovedRolloutDispositionsResult {
  appliedExperienceIds: string[];
  unchangedExperienceIds: string[];
}

export type OverrideIntelligemsDispositionResult =
  | {
      status: "success";
      disposition: IntelligemsExperienceDisposition;
    }
  | {
      status: "invalid";
      message: string;
    }
  | {
      status: "not_found";
      message: string;
    };

export function createIntelligemsRolloutDispositionDao(
  db: Database,
): IntelligemsRolloutDispositionDao {
  const stateDao = createIntelligemsResolutionStateDao(db);
  return {
    async loadExperience(
      experienceId,
    ): Promise<IntelligemsExperienceSnapshot | null> {
      const rows = await db
        .select()
        .from(intelligemsExperienceSnapshots)
        .where(eq(intelligemsExperienceSnapshots.experienceId, experienceId))
        .limit(1);
      return rows[0] ?? null;
    },
    loadCurrentDisposition: stateDao.loadCurrentDisposition,
    appendDisposition: stateDao.appendDisposition,
  };
}

export async function applyApprovedIntelligemsRolloutDispositions(
  dao: IntelligemsRolloutDispositionDao,
): Promise<ApplyApprovedRolloutDispositionsResult> {
  const preflight = await Promise.all(
    INTELLIGEMS_APPROVED_ROLLOUT_DISPOSITIONS.map(async (policy) => ({
      policy,
      experience: await dao.loadExperience(policy.experienceId),
      current: await dao.loadCurrentDisposition(policy.experienceId),
    })),
  );

  for (const row of preflight) {
    validateApprovedDispositionPreflight(row);
  }

  const result: ApplyApprovedRolloutDispositionsResult = {
    appliedExperienceIds: [],
    unchangedExperienceIds: [],
  };
  for (const row of preflight) {
    if (row.current !== null) {
      result.unchangedExperienceIds.push(row.policy.experienceId);
      continue;
    }
    await dao.appendDisposition({
      experienceId: row.policy.experienceId,
      disposition: row.policy.disposition,
      reason: row.policy.reason,
      actorKind: "system",
    });
    result.appliedExperienceIds.push(row.policy.experienceId);
  }
  return result;
}

export async function overrideIntelligemsDispositionToDefault(
  dao: IntelligemsRolloutDispositionDao,
  input: {
    experienceId: string;
    reason: string;
    actor: AdminAuditActor;
  },
): Promise<OverrideIntelligemsDispositionResult> {
  const reason = input.reason.trim();
  if (reason.length < 10) {
    return {
      status: "invalid",
      message: "Override reason must contain at least 10 characters.",
    };
  }
  const experience = await dao.loadExperience(input.experienceId);
  if (experience === null) {
    return {
      status: "not_found",
      message: "The Intelligems experience no longer exists.",
    };
  }
  const current = await dao.loadCurrentDisposition(input.experienceId);
  if (
    current === null ||
    (current.disposition !== "ignored" &&
      current.disposition !== "excluded_non_attribution")
  ) {
    return {
      status: "invalid",
      message: "Only an explicit ignore or exclusion can be reset to default.",
    };
  }

  const disposition = await dao.appendDisposition({
    experienceId: input.experienceId,
    disposition: "default",
    reason,
    actorKind: "user",
    actorClerkUserId: input.actor.clerkUserId,
    actorEmail: input.actor.email,
  });
  return { status: "success", disposition };
}

function validateApprovedDispositionPreflight(input: {
  policy: IntelligemsApprovedRolloutDisposition;
  experience: IntelligemsExperienceSnapshot | null;
  current: IntelligemsExperienceDisposition | null;
}): void {
  if (input.experience === null) {
    throw new Error(
      `Approved Intelligems experience ${input.policy.experienceId} is missing.`,
    );
  }
  if (input.experience.name.trim() !== input.policy.expectedName.trim()) {
    throw new Error(
      `Approved Intelligems experience ${input.policy.experienceId} has unexpected name ${JSON.stringify(input.experience.name)}.`,
    );
  }
  if (
    !isIntelligemsInitialRolloutCandidate({
      experienceId: input.experience.experienceId,
      name: input.experience.name,
      type: input.experience.type,
      status: input.experience.status,
      startedAt: input.experience.startedAt,
      endedAt: input.experience.endedAt,
    })
  ) {
    throw new Error(
      `Approved Intelligems experience ${input.policy.experienceId} is outside the July rollout cohort.`,
    );
  }
  if (
    input.current !== null &&
    input.current.disposition !== input.policy.disposition
  ) {
    throw new Error(
      `Approved Intelligems experience ${input.policy.experienceId} has an audited ${input.current.disposition} override; refusing to replace it.`,
    );
  }
}
