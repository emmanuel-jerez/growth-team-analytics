import { desc, inArray } from "drizzle-orm";

import type { Database } from "../db";
import type {
  IntelligemsAutomationAttempt,
  IntelligemsExperienceDisposition,
  IntelligemsMemberResolutionObservation,
} from "../db/db.types";
import { intelligemsAutomationAttempts } from "../db/schema";
import { pacificDateString } from "../time/marketplace-date.server";
import { createIntelligemsAutomaticReconciliationDao } from "./automatic-reconciliation-dao.server";
import { evaluateIntelligemsAutomationEligibility } from "./eligibility.server";
import { loadIntelligemsEligibilityInputs } from "./eligibility-input-loader.server";
import { INTELLIGEMS_INITIAL_ROLLOUT_WINDOW } from "./rollout-cohort";
import {
  INTELLIGEMS_RESOLUTION_ERROR_CODES,
  type IntelligemsResolutionErrorCode,
} from "./resolution-state.types";
import type { IntelligemsAutomationCandidate } from "./automatic-reconciliation.types";
import type {
  IntelligemsJulyRolloutDryRun,
  IntelligemsRolloutAttemptReview,
  IntelligemsRolloutCandidateInput,
  IntelligemsRolloutClassification,
  IntelligemsRolloutDispositionReview,
  IntelligemsRolloutExperienceReview,
  IntelligemsRolloutMemberReview,
  IntelligemsRolloutReadDao,
} from "./rollout.types";

export function createIntelligemsRolloutReadDao(
  db: Database,
): IntelligemsRolloutReadDao {
  const automaticDao = createIntelligemsAutomaticReconciliationDao(db);
  return {
    loadCandidates: automaticDao.loadCandidates,
    async loadReviewInputs(
      candidates: readonly IntelligemsAutomationCandidate[],
      today: string,
    ): Promise<IntelligemsRolloutCandidateInput[]> {
      const experienceIds = [
        ...new Set(candidates.map((candidate) => candidate.experienceId)),
      ];
      if (experienceIds.length === 0) return [];

      // Two waves for the whole page: the eligibility batch (which also hands
      // back the observation and disposition rows the review renders) and one
      // attempts read.
      const [batch, attemptsByExperienceId] = await Promise.all([
        loadIntelligemsEligibilityInputs(db, { candidates, today }),
        loadLatestAttempts(db, experienceIds),
      ]);

      return candidates.flatMap(
        (candidate): IntelligemsRolloutCandidateInput[] => {
          const eligibilityInput = batch.inputs.get(candidate.experienceId);
          if (eligibilityInput === undefined) return [];
          return [
            {
              candidate,
              eligibilityInput,
              latestAttempt:
                attemptsByExperienceId.get(candidate.experienceId) ?? null,
              evidence: {
                dispositionHistory:
                  batch.dispositionHistoryByExperienceId.get(
                    candidate.experienceId,
                  ) ?? [],
                observations:
                  batch.observationsByExperienceId.get(
                    candidate.experienceId,
                  ) ?? [],
              },
            },
          ];
        },
      );
    },
  };
}

async function loadLatestAttempts(
  db: Database,
  experienceIds: readonly string[],
): Promise<ReadonlyMap<string, IntelligemsAutomationAttempt>> {
  const rows = await db
    .select()
    .from(intelligemsAutomationAttempts)
    .where(inArray(intelligemsAutomationAttempts.experienceId, experienceIds))
    .orderBy(
      desc(intelligemsAutomationAttempts.lastObservedAt),
      desc(intelligemsAutomationAttempts.createdAt),
    );
  const latest = new Map<string, IntelligemsAutomationAttempt>();
  for (const row of rows) {
    if (!latest.has(row.experienceId)) latest.set(row.experienceId, row);
  }
  return latest;
}

export async function runIntelligemsJulyRolloutDryRun(input: {
  dao: IntelligemsRolloutReadDao;
  now: Date;
}): Promise<IntelligemsJulyRolloutDryRun> {
  const candidates = await input.dao.loadCandidates();
  const reviewInputs = await input.dao.loadReviewInputs(
    candidates,
    pacificDateString(input.now),
  );

  const experiences: IntelligemsRolloutExperienceReview[] = reviewInputs.map(
    ({
      candidate,
      eligibilityInput,
      latestAttempt,
      evidence,
    }): IntelligemsRolloutExperienceReview => {
      const decision =
        evaluateIntelligemsAutomationEligibility(eligibilityInput);
      return {
        experienceId: candidate.experienceId,
        name: candidate.name,
        status: candidate.status,
        startedAt: candidate.startedAt,
        endedAt: candidate.endedAt,
        classification: classificationFromDecision(decision),
        reasonCode: decision.status === "eligible" ? null : decision.reasonCode,
        message:
          decision.status === "eligible"
            ? "Stored evidence satisfies the July automatic reconciliation contract."
            : decision.message,
        effectiveControlUrl:
          eligibilityInput.members.find((member) => member.isControl)
            ?.effectiveUrl ?? null,
        disposition: dispositionReview(evidence.dispositionHistory),
        latestAttempt: attemptReview(latestAttempt),
        members: eligibilityInput.members.map((member) =>
          memberReview(member, evidence.observations),
        ),
      };
    },
  );

  return {
    window: INTELLIGEMS_INITIAL_ROLLOUT_WINDOW,
    totals: {
      candidates: experiences.length,
      eligible: countClassification(experiences, "eligible"),
      excluded: countClassification(experiences, "excluded"),
      ignored: countClassification(experiences, "ignored"),
      blocked: countClassification(experiences, "blocked"),
    },
    experiences,
  };
}

function classificationFromDecision(
  decision: ReturnType<typeof evaluateIntelligemsAutomationEligibility>,
): IntelligemsRolloutClassification {
  if (decision.status === "eligible") return "eligible";
  if (decision.result === "excluded") return "excluded";
  if (decision.result === "ignored") return "ignored";
  return "blocked";
}

function dispositionReview(
  history: readonly IntelligemsExperienceDisposition[],
): IntelligemsRolloutDispositionReview {
  const current = history[0];
  if (current === undefined) {
    return {
      value: "default",
      reason: null,
      actorKind: null,
      actorClerkUserId: null,
      actorEmail: null,
      createdAt: null,
      historyCount: 0,
    };
  }
  return {
    value:
      current.disposition === "ignored" ||
      current.disposition === "excluded_non_attribution"
        ? current.disposition
        : "default",
    reason: current.reason,
    actorKind: current.actorKind === "user" ? "user" : "system",
    actorClerkUserId: current.actorClerkUserId,
    actorEmail: current.actorEmail,
    createdAt: current.createdAt,
    historyCount: history.length,
  };
}

function attemptReview(
  attempt: IntelligemsAutomationAttempt | null,
): IntelligemsRolloutAttemptReview | null {
  if (attempt === null) return null;
  return {
    result:
      attempt.result === "reconciled" ||
      attempt.result === "blocked" ||
      attempt.result === "unchanged"
        ? attempt.result
        : "skipped",
    reasonCode: attempt.reasonCode,
    lastObservedAt: attempt.lastObservedAt,
    occurrenceCount: attempt.occurrenceCount,
    notificationStatus: attempt.notificationStatus,
  };
}

function memberReview(
  member: Parameters<
    typeof evaluateIntelligemsAutomationEligibility
  >[0]["members"][number],
  observations: readonly IntelligemsMemberResolutionObservation[],
): IntelligemsRolloutMemberReview {
  const matching = observations.filter(
    (observation) =>
      observation.variationId === member.variationId &&
      observation.redirectId === member.redirectId,
  );
  const latest = matching[0];
  const lastLiveCapture = matching.find(
    (observation) =>
      observation.liveCapture &&
      (observation.captureStatus === "captured_tag" ||
        observation.captureStatus === "report_resolved"),
  );
  return {
    variationId: member.variationId,
    redirectId: member.redirectId,
    variationName: member.variationName,
    isControl: member.isControl,
    effectiveUrl: member.effectiveUrl,
    identityResolution: member.identityResolution,
    latestCaptureStatus:
      latest?.captureStatus === "captured_tag" ||
      latest?.captureStatus === "report_resolved" ||
      latest?.captureStatus === "blocked"
        ? latest.captureStatus
        : latest === undefined
          ? null
          : "failed",
    latestCaptureErrorCode: resolutionErrorCode(latest?.errorCode),
    lastLiveCaptureAt: lastLiveCapture?.observedAt ?? null,
  };
}

function resolutionErrorCode(
  value: string | null | undefined,
): IntelligemsResolutionErrorCode | null {
  for (const errorCode of INTELLIGEMS_RESOLUTION_ERROR_CODES) {
    if (value === errorCode) return errorCode;
  }
  return null;
}

function countClassification(
  experiences: readonly IntelligemsRolloutExperienceReview[],
  classification: IntelligemsRolloutClassification,
): number {
  return experiences.filter(
    (experience) => experience.classification === classification,
  ).length;
}
