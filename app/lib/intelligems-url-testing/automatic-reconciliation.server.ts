import { createHash } from "node:crypto";

import type {
  CroSplitTestActor,
  CroSplitTestMutationResult,
} from "../cro-split-tests/admin.types";
import { validateCroSplitTestDraft } from "../cro-split-tests/cro-split-test-validation";
import type { Database } from "../db";
import type { IntelligemsAutomationAttempt } from "../db/db.types";
import { pacificDateString } from "../time/marketplace-date.server";
import { createIntelligemsAutomaticReconciliationDao } from "./automatic-reconciliation-dao.server";
import {
  buildAutomaticCroDraft,
  croTestMatchesAutomaticDraft,
} from "./automatic-reconciliation-draft.server";
import type {
  IntelligemsAutomaticReconciliationDao,
  IntelligemsAutomaticReconciliationSummary,
  IntelligemsAutomationCandidate,
  RunIntelligemsAutomaticReconciliationInput,
} from "./automatic-reconciliation.types";
import { evaluateIntelligemsAutomationEligibility } from "./eligibility.server";
import {
  createSlackIntelligemsAutomationNotifier,
  type IntelligemsAutomationNotification,
  type IntelligemsAutomationNotifier,
  validateIntelligemsReviewUrl,
} from "./notification.server";
import type {
  IntelligemsAutomationReasonCode,
  IntelligemsNotificationStatus,
} from "./resolution-state.types";

export { createIntelligemsAutomaticReconciliationDao };
export type {
  IntelligemsAutomaticReconciliationDao,
  IntelligemsAutomaticReconciliationSummary,
  IntelligemsAutomationCandidate,
};

interface RunIntelligemsAutomaticReconciliationWithDefaultsInput {
  ingestRunId: string;
  now?: Date;
  env?: NodeJS.ProcessEnv;
  loadDb?: () => Promise<Database>;
  dao?: IntelligemsAutomaticReconciliationDao;
  notifier?: IntelligemsAutomationNotifier;
}

const SYSTEM_ACTOR: CroSplitTestActor = {
  clerkUserId: "system:intelligems-automatic-reconciliation",
  email: null,
};

export async function runIntelligemsAutomaticReconciliation(
  input: RunIntelligemsAutomaticReconciliationInput,
): Promise<IntelligemsAutomaticReconciliationSummary> {
  const refreshed = await input.dao.refreshCrosswalk();
  const candidates = await input.dao.loadCandidates();
  const summary = emptySummary(true);
  summary.crosswalkRecordsRefreshed = refreshed.recordsImported;

  for (const candidate of candidates) {
    summary.experiencesEvaluated += 1;
    const eligibilityInput = await input.dao.loadEligibilityInput(
      candidate,
      pacificDateString(input.now),
    );
    const decision = evaluateIntelligemsAutomationEligibility(eligibilityInput);
    const previousAttempt = await input.dao.loadLatestAttempt(
      candidate.experienceId,
    );

    if (decision.status === "ineligible") {
      if (decision.result === "ignored") summary.ignored += 1;
      else if (decision.result === "excluded") summary.excluded += 1;
      else summary.blocked += 1;

      const result = decision.result === "blocked" ? "blocked" : "skipped";
      const recordedAttempt =
        result === "blocked"
          ? await input.dao.recordAttempt({
              experienceId: candidate.experienceId,
              result,
              reasonCode: decision.reasonCode,
              fingerprint: outcomeFingerprint({
                result,
                reasonCode: decision.reasonCode,
                message: decision.message,
                lifecycleStatus: candidate.status,
              }),
              lastIngestRunId: input.ingestRunId,
              observedAt: input.now,
              notificationStatus: notificationStatusForOutcome(
                result,
                previousAttempt,
              ),
            })
          : await input.dao.recordAttempt({
              experienceId: candidate.experienceId,
              result,
              fingerprint: outcomeFingerprint({
                result,
                reasonCode: decision.reasonCode,
                message: decision.message,
                lifecycleStatus: candidate.status,
              }),
              lastIngestRunId: input.ingestRunId,
              observedAt: input.now,
              notificationStatus: notificationStatusForOutcome(
                result,
                previousAttempt,
              ),
            });
      const attempt = await ensureTransitionNotification(
        input.dao,
        recordedAttempt,
        previousAttempt,
      );
      await deliverAttemptNotification({
        dao: input.dao,
        notifier: input.notifier,
        attempt,
        candidate,
        reviewUrl: input.reviewUrl,
        reasonCode: result === "blocked" ? decision.reasonCode : null,
        previousAttempt,
        summary,
      });
      continue;
    }

    const existing =
      decision.targetTest === null
        ? null
        : await input.dao.loadCroTest(decision.targetTest.id);
    if (decision.targetTest !== null && existing === null) {
      await recordMutationBlock({
        input,
        candidate,
        previousAttempt,
        reasonCode: "optimistic_concurrency_conflict",
        message: "The linked CRO split test disappeared before reconciliation.",
        summary,
      });
      continue;
    }
    if (existing !== null && existing.test.winnerMemberId !== null) {
      await recordMutationBlock({
        input,
        candidate,
        previousAttempt,
        reasonCode: "winner_protected",
        message:
          "The linked CRO split test received a winner before reconciliation.",
        summary,
      });
      continue;
    }
    if (
      decision.targetTest !== null &&
      existing !== null &&
      existing.test.version !== decision.targetTest.version
    ) {
      await recordMutationBlock({
        input,
        candidate,
        previousAttempt,
        reasonCode: "optimistic_concurrency_conflict",
        message:
          "The linked CRO split test changed after eligibility evaluation.",
        summary,
      });
      continue;
    }

    const validation = validateCroSplitTestDraft(
      buildAutomaticCroDraft(
        candidate,
        decision,
        existing,
        pacificDateString(input.now),
      ),
      { today: pacificDateString(input.now) },
    );
    if (validation.status === "invalid") {
      await recordMutationBlock({
        input,
        candidate,
        previousAttempt,
        reasonCode: "generated_draft_invalid",
        message: validation.errors.join(" "),
        summary,
      });
      continue;
    }

    const reason = automaticReconciliationReason(
      candidate.experienceId,
      input.ingestRunId,
    );
    let result: "reconciled" | "unchanged";
    if (
      existing !== null &&
      croTestMatchesAutomaticDraft(existing, validation.draft)
    ) {
      result = "unchanged";
      summary.unchanged += 1;
    } else {
      const mutation =
        existing === null
          ? await input.dao.createCroTest({
              draft: validation.draft,
              actor: SYSTEM_ACTOR,
              reason,
            })
          : await input.dao.updateCroTest({
              id: existing.test.id,
              version: existing.test.version,
              draft: validation.draft,
              actor: SYSTEM_ACTOR,
              reason,
            });
      if (mutation.status !== "success") {
        await recordMutationBlock({
          input,
          candidate,
          previousAttempt,
          ...mutationBlockReason(mutation),
          summary,
        });
        continue;
      }
      result = "reconciled";
      summary.reconciled += 1;
      if (existing === null) summary.created += 1;
      else summary.updated += 1;
    }

    const recordedAttempt = await input.dao.recordAttempt({
      experienceId: candidate.experienceId,
      result,
      fingerprint: outcomeFingerprint({
        result,
        draft: validation.draft,
      }),
      lastIngestRunId: input.ingestRunId,
      observedAt: input.now,
      notificationStatus: notificationStatusForOutcome(result, previousAttempt),
    });
    const attempt = await ensureTransitionNotification(
      input.dao,
      recordedAttempt,
      previousAttempt,
    );
    await deliverAttemptNotification({
      dao: input.dao,
      notifier: input.notifier,
      attempt,
      candidate,
      reviewUrl: input.reviewUrl,
      reasonCode: null,
      previousAttempt,
      summary,
    });
  }

  return summary;
}

export async function runIntelligemsAutomaticReconciliationWithDefaults(
  input: RunIntelligemsAutomaticReconciliationWithDefaultsInput,
): Promise<IntelligemsAutomaticReconciliationSummary> {
  const env = input.env ?? process.env;
  if (env["INTELLIGEMS_AUTO_RECONCILIATION_ENABLED"] !== "1") {
    return emptySummary(false);
  }

  const webhookUrl = env["INTELLIGEMS_RECONCILIATION_SLACK_WEBHOOK_URL"] ?? "";
  const reviewUrl = validateIntelligemsReviewUrl(
    env["INTELLIGEMS_RECONCILIATION_REVIEW_URL"] ?? "",
  );
  const notifier =
    input.notifier ?? createSlackIntelligemsAutomationNotifier({ webhookUrl });
  const loadDb =
    input.loadDb ??
    (async (): Promise<Database> => {
      const mod = await import("../db");
      return mod.db;
    });
  const dao =
    input.dao ?? createIntelligemsAutomaticReconciliationDao(await loadDb());
  return runIntelligemsAutomaticReconciliation({
    dao,
    notifier,
    reviewUrl,
    ingestRunId: input.ingestRunId,
    now: input.now ?? new Date(),
  });
}

async function recordMutationBlock(input: {
  input: RunIntelligemsAutomaticReconciliationInput;
  candidate: IntelligemsAutomationCandidate;
  previousAttempt: IntelligemsAutomationAttempt | null;
  reasonCode: IntelligemsAutomationReasonCode;
  message: string;
  summary: IntelligemsAutomaticReconciliationSummary;
}): Promise<void> {
  input.summary.blocked += 1;
  const recordedAttempt = await input.input.dao.recordAttempt({
    experienceId: input.candidate.experienceId,
    result: "blocked",
    reasonCode: input.reasonCode,
    fingerprint: outcomeFingerprint({
      result: "blocked",
      reasonCode: input.reasonCode,
      message: input.message,
      lifecycleStatus: input.candidate.status,
    }),
    lastIngestRunId: input.input.ingestRunId,
    observedAt: input.input.now,
    notificationStatus: notificationStatusForOutcome(
      "blocked",
      input.previousAttempt,
    ),
  });
  const attempt = await ensureTransitionNotification(
    input.input.dao,
    recordedAttempt,
    input.previousAttempt,
  );
  await deliverAttemptNotification({
    dao: input.input.dao,
    notifier: input.input.notifier,
    attempt,
    candidate: input.candidate,
    reviewUrl: input.input.reviewUrl,
    reasonCode: input.reasonCode,
    previousAttempt: input.previousAttempt,
    summary: input.summary,
  });
}

async function deliverAttemptNotification(input: {
  dao: IntelligemsAutomaticReconciliationDao;
  notifier: IntelligemsAutomationNotifier;
  attempt: IntelligemsAutomationAttempt;
  candidate: IntelligemsAutomationCandidate;
  reviewUrl: string;
  reasonCode: IntelligemsAutomationReasonCode | null;
  previousAttempt: IntelligemsAutomationAttempt | null;
  summary: IntelligemsAutomaticReconciliationSummary;
}): Promise<void> {
  const isResolved =
    input.attempt.result !== "blocked" &&
    hasUnresolvedClosure(input.previousAttempt);
  if (input.attempt.result !== "blocked" && !isResolved) {
    return;
  }
  if (
    input.attempt.notificationStatus !== "pending" &&
    input.attempt.notificationStatus !== "failed"
  ) {
    return;
  }
  const notification: IntelligemsAutomationNotification = {
    kind: isResolved ? "resolved" : "blocked",
    experienceId: input.candidate.experienceId,
    experienceName: input.candidate.name,
    lifecycleStatus: input.candidate.status,
    reasonCode: isResolved ? null : input.reasonCode,
    reviewUrl: input.reviewUrl,
  };
  try {
    await input.notifier.notify(notification);
    await input.dao.updateAttemptNotification({
      attemptId: input.attempt.id,
      notificationStatus: "sent",
      notifiedAt: new Date(),
    });
    input.summary.notificationsSent += 1;
  } catch {
    await input.dao.updateAttemptNotification({
      attemptId: input.attempt.id,
      notificationStatus: "failed",
      notifiedAt: null,
    });
    input.summary.notificationFailures += 1;
  }
}

async function ensureTransitionNotification(
  dao: IntelligemsAutomaticReconciliationDao,
  attempt: IntelligemsAutomationAttempt,
  previousAttempt: IntelligemsAutomationAttempt | null,
): Promise<IntelligemsAutomationAttempt> {
  if (
    previousAttempt === null ||
    previousAttempt.fingerprint === attempt.fingerprint ||
    attempt.notificationStatus === "pending" ||
    attempt.notificationStatus === "failed"
  ) {
    return attempt;
  }
  const isNewBlock = attempt.result === "blocked";
  const isResolution =
    attempt.result !== "blocked" && hasUnresolvedClosure(previousAttempt);
  if (!isNewBlock && !isResolution) return attempt;
  return dao.updateAttemptNotification({
    attemptId: attempt.id,
    notificationStatus: "pending",
    notifiedAt: null,
  });
}

function notificationStatusForOutcome(
  result: "blocked" | "reconciled" | "unchanged" | "skipped",
  previousAttempt: IntelligemsAutomationAttempt | null,
): IntelligemsNotificationStatus {
  if (result === "blocked") return "pending";
  return hasUnresolvedClosure(previousAttempt) ? "pending" : "not_required";
}

function hasUnresolvedClosure(
  previousAttempt: IntelligemsAutomationAttempt | null,
): boolean {
  if (previousAttempt === null) return false;
  if (previousAttempt.result === "blocked") return true;
  return (
    previousAttempt.notificationStatus === "pending" ||
    previousAttempt.notificationStatus === "failed"
  );
}

function mutationBlockReason(
  result: Exclude<CroSplitTestMutationResult, { status: "success" }>,
): {
  reasonCode: IntelligemsAutomationReasonCode;
  message: string;
} {
  if (result.status === "duplicate") {
    return {
      reasonCode: "duplicate_local_test",
      message: "A local CRO split test overlaps the automatic draft.",
    };
  }
  if (result.status === "invalid") {
    return {
      reasonCode: "generated_draft_invalid",
      message: result.errors.join(" "),
    };
  }
  return {
    reasonCode: "optimistic_concurrency_conflict",
    message: "The CRO split test changed before reconciliation saved.",
  };
}

function automaticReconciliationReason(
  experienceId: string,
  ingestRunId: string,
): string {
  return `Automatically reconciled from Intelligems experience ${experienceId} after ingest run ${ingestRunId}.`;
}

function outcomeFingerprint(value: unknown): string {
  return createHash("sha256").update(stableJson(value)).digest("hex");
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableJson).join(",")}]`;
  }
  if (value !== null && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map(
        (key): string =>
          `${JSON.stringify(key)}:${stableJson(Reflect.get(value, key))}`,
      )
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function emptySummary(
  enabled: boolean,
): IntelligemsAutomaticReconciliationSummary {
  return {
    enabled,
    crosswalkRecordsRefreshed: 0,
    experiencesEvaluated: 0,
    reconciled: 0,
    created: 0,
    updated: 0,
    unchanged: 0,
    excluded: 0,
    ignored: 0,
    blocked: 0,
    notificationsSent: 0,
    notificationFailures: 0,
  };
}
