import { asc, desc, inArray } from "drizzle-orm";

import type { Database } from "../db";
import type {
  IntelligemsExperienceDisposition,
  IntelligemsMemberResolutionObservation,
} from "../db/db.types";
import {
  croSplitTests,
  intelligemsExperienceDispositions,
  intelligemsMemberResolutionObservations,
  intelligemsSplitUrlMembers,
  metaAdGroupUrlMappings,
} from "../db/schema";
import { createAttributionCrosswalkDao } from "./attribution-crosswalk.server";
import type { AttributionCrosswalkRequest } from "./attribution-crosswalk.types";
import type { IntelligemsAutomationCandidate } from "./automatic-reconciliation.types";
import type { IntelligemsAutomationEligibilityInput } from "./eligibility.server";
import {
  buildIntelligemsEligibilityInput,
  collectIntelligemsCrosswalkRequests,
  groupIntelligemsRowsBy,
  intelligemsMemberSourceKey,
} from "./eligibility-input.server";

/**
 * Everything the batch read fetched, so callers that need the same rows for a
 * different purpose (the rollout review renders raw disposition history and
 * observations) reuse them instead of re-querying per experience.
 */
export interface IntelligemsEligibilityInputBatch {
  inputs: ReadonlyMap<string, IntelligemsAutomationEligibilityInput>;
  observationsByExperienceId: ReadonlyMap<
    string,
    IntelligemsMemberResolutionObservation[]
  >;
  dispositionHistoryByExperienceId: ReadonlyMap<
    string,
    IntelligemsExperienceDisposition[]
  >;
}

/**
 * Builds the eligibility input for every candidate with a fixed number of
 * queries rather than one wave per candidate and two more per member.
 *
 * The per-candidate evaluation stays exactly as it was: the same rows are
 * selected, ordered, and folded — only the reads are hoisted. Callers that
 * need one candidate pass a one-element array and pay the same constant cost.
 */
export async function loadIntelligemsEligibilityInputs(
  db: Database,
  input: {
    candidates: readonly IntelligemsAutomationCandidate[];
    today: string;
  },
): Promise<IntelligemsEligibilityInputBatch> {
  const experienceIds = [
    ...new Set(input.candidates.map((candidate) => candidate.experienceId)),
  ];
  if (experienceIds.length === 0) {
    return {
      inputs: new Map(),
      observationsByExperienceId: new Map(),
      dispositionHistoryByExperienceId: new Map(),
    };
  }

  const [memberRows, observationRows, dispositionRows, mappings, localTests] =
    await Promise.all([
      db
        .select()
        .from(intelligemsSplitUrlMembers)
        .where(inArray(intelligemsSplitUrlMembers.experienceId, experienceIds))
        .orderBy(
          asc(intelligemsSplitUrlMembers.displayOrder),
          asc(intelligemsSplitUrlMembers.variationId),
        ),
      db
        .select()
        .from(intelligemsMemberResolutionObservations)
        .where(
          inArray(
            intelligemsMemberResolutionObservations.experienceId,
            experienceIds,
          ),
        )
        .orderBy(
          desc(intelligemsMemberResolutionObservations.observedAt),
          desc(intelligemsMemberResolutionObservations.createdAt),
        ),
      db
        .select()
        .from(intelligemsExperienceDispositions)
        .where(
          inArray(
            intelligemsExperienceDispositions.experienceId,
            experienceIds,
          ),
        )
        .orderBy(
          desc(intelligemsExperienceDispositions.createdAt),
          desc(intelligemsExperienceDispositions.id),
        ),
      db
        .select()
        .from(metaAdGroupUrlMappings)
        .orderBy(desc(metaAdGroupUrlMappings.effectiveFrom)),
      db.select().from(croSplitTests),
    ]);

  const membersByExperienceId = groupIntelligemsRowsBy(
    memberRows,
    (row) => row.experienceId,
  );
  const observationsByExperienceId = groupIntelligemsRowsBy(
    observationRows,
    (row) => row.experienceId,
  );
  const dispositionHistoryByExperienceId = groupIntelligemsRowsBy(
    dispositionRows,
    (row) => row.experienceId,
  );

  // Every member's crosswalk lookup is planned first so one batched read
  // covers all of them; identity resolution then finishes purely in memory.
  const observationsByMember = new Map<
    string,
    ReadonlyMap<string, IntelligemsMemberResolutionObservation[]>
  >();
  const crosswalkRequests: AttributionCrosswalkRequest[] = [];
  for (const experienceId of experienceIds) {
    const grouped = groupIntelligemsRowsBy(
      observationsByExperienceId.get(experienceId) ?? [],
      (row) => intelligemsMemberSourceKey(row.variationId, row.redirectId),
    );
    observationsByMember.set(experienceId, grouped);
    crosswalkRequests.push(
      ...collectIntelligemsCrosswalkRequests(
        membersByExperienceId.get(experienceId) ?? [],
        grouped,
      ),
    );
  }
  const crosswalkResolutions =
    await createAttributionCrosswalkDao(db).resolveAttributionTags(
      crosswalkRequests,
    );

  const inputs = new Map<string, IntelligemsAutomationEligibilityInput>();
  for (const candidate of input.candidates) {
    inputs.set(
      candidate.experienceId,
      buildIntelligemsEligibilityInput(candidate, {
        members: membersByExperienceId.get(candidate.experienceId) ?? [],
        observationsByMember:
          observationsByMember.get(candidate.experienceId) ?? new Map(),
        dispositionHistory:
          dispositionHistoryByExperienceId.get(candidate.experienceId) ?? [],
        mappings,
        localTests,
        crosswalkResolutions,
        today: input.today,
      }),
    );
  }

  return {
    inputs,
    observationsByExperienceId,
    dispositionHistoryByExperienceId,
  };
}

export async function loadIntelligemsEligibilityInput(
  db: Database,
  candidate: IntelligemsAutomationCandidate,
  today: string,
): Promise<IntelligemsAutomationEligibilityInput> {
  const batch = await loadIntelligemsEligibilityInputs(db, {
    candidates: [candidate],
    today,
  });
  const eligibilityInput = batch.inputs.get(candidate.experienceId);
  if (eligibilityInput === undefined) {
    throw new Error(
      `Expected an eligibility input for experience "${candidate.experienceId}".`,
    );
  }
  return eligibilityInput;
}
