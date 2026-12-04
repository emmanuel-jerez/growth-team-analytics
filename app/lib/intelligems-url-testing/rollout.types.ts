import type {
  IntelligemsAutomationAttempt,
  IntelligemsExperienceDisposition,
  IntelligemsMemberResolutionObservation,
} from "../db/db.types";
import type {
  IntelligemsAutomationEligibilityInput,
  IntelligemsMemberIdentityResolution,
} from "./eligibility.server";
import type { IntelligemsAutomationCandidate } from "./automatic-reconciliation.types";
import type {
  IntelligemsAutomationReasonCode,
  IntelligemsExperienceDispositionValue,
  IntelligemsResolutionCaptureStatus,
  IntelligemsResolutionErrorCode,
} from "./resolution-state.types";

export interface IntelligemsRolloutEvidence {
  dispositionHistory: IntelligemsExperienceDisposition[];
  observations: IntelligemsMemberResolutionObservation[];
}

/** Everything the dry-run needs about one candidate, read as part of a batch. */
export interface IntelligemsRolloutCandidateInput {
  candidate: IntelligemsAutomationCandidate;
  eligibilityInput: IntelligemsAutomationEligibilityInput;
  latestAttempt: IntelligemsAutomationAttempt | null;
  evidence: IntelligemsRolloutEvidence;
}

export interface IntelligemsRolloutReadDao {
  loadCandidates(): Promise<IntelligemsAutomationCandidate[]>;
  /**
   * Reads every candidate's review input together. The dry-run is a whole-page
   * read, so this is deliberately all-at-once: a per-candidate entry point
   * would reintroduce the query fan-out it replaced.
   */
  loadReviewInputs(
    candidates: readonly IntelligemsAutomationCandidate[],
    today: string,
  ): Promise<IntelligemsRolloutCandidateInput[]>;
}

export type IntelligemsRolloutClassification =
  "eligible" | "excluded" | "ignored" | "blocked";

export interface IntelligemsRolloutDispositionReview {
  value: IntelligemsExperienceDispositionValue;
  reason: string | null;
  actorKind: "system" | "user" | null;
  actorClerkUserId: string | null;
  actorEmail: string | null;
  createdAt: Date | null;
  historyCount: number;
}

export interface IntelligemsRolloutAttemptReview {
  result: "reconciled" | "blocked" | "skipped" | "unchanged";
  reasonCode: string | null;
  lastObservedAt: Date;
  occurrenceCount: number;
  notificationStatus: string;
}

export interface IntelligemsRolloutMemberReview {
  variationId: string;
  redirectId: string;
  variationName: string;
  isControl: boolean;
  effectiveUrl: string | null;
  identityResolution: IntelligemsMemberIdentityResolution;
  latestCaptureStatus: IntelligemsResolutionCaptureStatus | null;
  latestCaptureErrorCode: IntelligemsResolutionErrorCode | null;
  lastLiveCaptureAt: Date | null;
}

export interface IntelligemsRolloutExperienceReview {
  experienceId: string;
  name: string;
  status: string;
  startedAt: Date | null;
  endedAt: Date | null;
  classification: IntelligemsRolloutClassification;
  reasonCode: IntelligemsAutomationReasonCode | null;
  message: string;
  effectiveControlUrl: string | null;
  disposition: IntelligemsRolloutDispositionReview;
  latestAttempt: IntelligemsRolloutAttemptReview | null;
  members: IntelligemsRolloutMemberReview[];
}

export interface IntelligemsJulyRolloutDryRun {
  window: {
    label: string;
    startsAt: Date;
    endsBefore: Date;
  };
  totals: {
    candidates: number;
    eligible: number;
    excluded: number;
    ignored: number;
    blocked: number;
  };
  experiences: IntelligemsRolloutExperienceReview[];
}
