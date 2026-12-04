import { and, asc, desc, eq, inArray } from "drizzle-orm";

import {
  createCroSplitTest,
  createCroSplitTestAdminDao,
  updateCroSplitTest,
} from "../cro-split-tests/admin.server";
import type { Database } from "../db";
import type { IntelligemsAutomationAttempt } from "../db/db.types";
import {
  intelligemsAutomationAttempts,
  intelligemsExperienceSnapshots,
} from "../db/schema";
import { importBundledVerifiedAttributionCrosswalk } from "./attribution-crosswalk-source.server";
import type { IntelligemsAutomationEligibilityInput } from "./eligibility.server";
import { loadIntelligemsEligibilityInput } from "./eligibility-input-loader.server";
import { createIntelligemsResolutionStateDao } from "./resolution-state.server";
import type {
  IntelligemsAutomaticReconciliationDao,
  IntelligemsAutomationCandidate,
} from "./automatic-reconciliation.types";
import { isIntelligemsInitialRolloutCandidate } from "./rollout-cohort";

export function createIntelligemsAutomaticReconciliationDao(
  db: Database,
): IntelligemsAutomaticReconciliationDao {
  const stateDao = createIntelligemsResolutionStateDao(db);
  const croDao = createCroSplitTestAdminDao(db);
  return {
    refreshCrosswalk: () => importBundledVerifiedAttributionCrosswalk(db),
    async loadCandidates(): Promise<IntelligemsAutomationCandidate[]> {
      const candidates = await db
        .select({
          experienceId: intelligemsExperienceSnapshots.experienceId,
          name: intelligemsExperienceSnapshots.name,
          type: intelligemsExperienceSnapshots.type,
          status: intelligemsExperienceSnapshots.status,
          startedAt: intelligemsExperienceSnapshots.startedAt,
          endedAt: intelligemsExperienceSnapshots.endedAt,
        })
        .from(intelligemsExperienceSnapshots)
        .where(
          and(
            eq(intelligemsExperienceSnapshots.type, "content/url"),
            inArray(intelligemsExperienceSnapshots.status, [
              "started",
              "ended",
            ]),
          ),
        )
        .orderBy(asc(intelligemsExperienceSnapshots.experienceId));
      return candidates.filter(isIntelligemsInitialRolloutCandidate);
    },
    loadEligibilityInput(
      candidate,
      today,
    ): Promise<IntelligemsAutomationEligibilityInput> {
      return loadIntelligemsEligibilityInput(db, candidate, today);
    },
    loadCroTest: (id) => croDao.findTestById(id),
    createCroTest: (input) => createCroSplitTest(croDao, input),
    updateCroTest: (input) => updateCroSplitTest(croDao, input),
    async loadLatestAttempt(
      experienceId,
    ): Promise<IntelligemsAutomationAttempt | null> {
      const rows = await db
        .select()
        .from(intelligemsAutomationAttempts)
        .where(eq(intelligemsAutomationAttempts.experienceId, experienceId))
        .orderBy(
          desc(intelligemsAutomationAttempts.lastObservedAt),
          desc(intelligemsAutomationAttempts.createdAt),
        )
        .limit(1);
      return rows[0] ?? null;
    },
    recordAttempt: (input) => stateDao.recordAttempt(input),
    updateAttemptNotification: (input) =>
      stateDao.updateAttemptNotification(input),
  };
}
