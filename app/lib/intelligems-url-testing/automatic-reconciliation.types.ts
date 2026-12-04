import type {
  CroSplitTestActor,
  CroSplitTestMutationResult,
  CroSplitTestWithMembers,
} from "../cro-split-tests/admin.types";
import type { CroSplitTestDraft } from "../cro-split-tests/cro-split-test-validation.types";
import type { IntelligemsAutomationAttempt } from "../db/db.types";
import type { IntelligemsAutomationEligibilityInput } from "./eligibility.server";
import type { IntelligemsAutomationNotifier } from "./notification.server";
import type {
  RecordIntelligemsAutomationAttemptInput,
  UpdateIntelligemsAttemptNotificationInput,
} from "./resolution-state.types";

export interface IntelligemsAutomationCandidate {
  experienceId: string;
  name: string;
  type: string;
  status: string;
  startedAt: Date | null;
  endedAt: Date | null;
}

export interface IntelligemsAutomaticReconciliationDao {
  refreshCrosswalk(): Promise<{ recordsImported: number }>;
  loadCandidates(): Promise<IntelligemsAutomationCandidate[]>;
  loadEligibilityInput(
    candidate: IntelligemsAutomationCandidate,
    today: string,
  ): Promise<IntelligemsAutomationEligibilityInput>;
  loadCroTest(id: string): Promise<CroSplitTestWithMembers | null>;
  createCroTest(input: {
    draft: CroSplitTestDraft;
    actor: CroSplitTestActor;
    reason: string;
  }): Promise<CroSplitTestMutationResult>;
  updateCroTest(input: {
    id: string;
    version: number;
    draft: CroSplitTestDraft;
    actor: CroSplitTestActor;
    reason: string;
  }): Promise<CroSplitTestMutationResult>;
  loadLatestAttempt(
    experienceId: string,
  ): Promise<IntelligemsAutomationAttempt | null>;
  recordAttempt(
    input: RecordIntelligemsAutomationAttemptInput,
  ): Promise<IntelligemsAutomationAttempt>;
  updateAttemptNotification(
    input: UpdateIntelligemsAttemptNotificationInput,
  ): Promise<IntelligemsAutomationAttempt>;
}

export interface IntelligemsAutomaticReconciliationSummary {
  enabled: boolean;
  crosswalkRecordsRefreshed: number;
  experiencesEvaluated: number;
  reconciled: number;
  created: number;
  updated: number;
  unchanged: number;
  excluded: number;
  ignored: number;
  blocked: number;
  notificationsSent: number;
  notificationFailures: number;
}

export interface RunIntelligemsAutomaticReconciliationInput {
  dao: IntelligemsAutomaticReconciliationDao;
  notifier: IntelligemsAutomationNotifier;
  reviewUrl: string;
  ingestRunId: string;
  now: Date;
}
