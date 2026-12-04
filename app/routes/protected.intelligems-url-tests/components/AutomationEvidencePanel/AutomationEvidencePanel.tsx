import clsx from "clsx";
import { History, RotateCcw, ShieldCheck } from "lucide-react";
import React from "react";
import { Form } from "react-router";

import { Button } from "~/components/ui/button";
import { formatPacificDateTime, titleCase } from "~/lib/admin/route-helpers";
import type {
  IntelligemsRolloutExperienceReview,
  IntelligemsRolloutMemberReview,
} from "~/lib/intelligems-url-testing/rollout.types";

import type { AutomationEvidencePanelProps } from "./AutomationEvidencePanel.types";

export function AutomationEvidencePanel({
  review,
  canMutate,
  isResettingDisposition,
}: AutomationEvidencePanelProps): React.ReactElement {
  if (review === null) {
    return (
      <section className="border-b bg-muted/20 px-4 py-4">
        <div className="text-sm font-medium">Outside initial rollout</div>
        <p className="mt-1 text-xs text-muted-foreground">
          This experience is visible for review but is not in the July 2026
          automatic reconciliation cohort.
        </p>
      </section>
    );
  }

  return (
    <section className="border-b bg-muted/20 px-4 py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-sm font-medium">
            <ShieldCheck className="size-4" />
            Automatic reconciliation evidence
          </div>
          <p className="mt-1 max-w-3xl text-xs text-muted-foreground">
            {review.message}
          </p>
        </div>
        <ClassificationPill classification={review.classification} />
      </div>
      <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-5">
        <EvidenceValue
          label="Effective control URL"
          value={review.effectiveControlUrl ?? "Missing"}
          isCode
        />
        <EvidenceValue
          label="Disposition"
          value={titleCase(review.disposition.value)}
        />
        <EvidenceValue
          label="Latest reconciliation"
          value={
            review.latestAttempt === null
              ? "Not evaluated"
              : `${titleCase(review.latestAttempt.result)} · ${formatPacificDateTime(review.latestAttempt.lastObservedAt)}`
          }
        />
        <EvidenceValue
          label="Alert delivery"
          value={
            review.latestAttempt === null
              ? "Not evaluated"
              : `${titleCase(review.latestAttempt.notificationStatus)} · ${review.latestAttempt.occurrenceCount} occurrence${review.latestAttempt.occurrenceCount === 1 ? "" : "s"}`
          }
        />
        <EvidenceValue
          label="Typed block reason"
          value={review.reasonCode ?? "None"}
          isCode={review.reasonCode !== null}
        />
      </div>
      <DispositionDetail review={review} />
      <MemberEvidence members={review.members} />
      <DispositionOverrideForm
        review={review}
        canMutate={canMutate}
        isResetting={isResettingDisposition}
      />
    </section>
  );
}

function ClassificationPill({
  classification,
}: {
  classification: IntelligemsRolloutExperienceReview["classification"];
}): React.ReactElement {
  return (
    <span
      className={clsx(
        "inline-flex h-7 items-center rounded-md border px-2.5 text-xs font-medium",
        {
          "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-200":
            classification === "eligible",
          "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200":
            classification === "blocked",
          "border-slate-300 bg-slate-50 text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200":
            classification === "ignored" || classification === "excluded",
        },
      )}
    >
      {titleCase(classification)}
    </span>
  );
}

function EvidenceValue({
  label,
  value,
  isCode = false,
}: {
  label: string;
  value: string;
  isCode?: boolean;
}): React.ReactElement {
  return (
    <div className="min-w-0 rounded-md border bg-background px-3 py-2">
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div
        className={clsx("mt-1 break-words text-xs", {
          "font-mono": isCode,
          "font-medium": !isCode,
        })}
      >
        {value}
      </div>
    </div>
  );
}

function DispositionDetail({
  review,
}: {
  review: IntelligemsRolloutExperienceReview;
}): React.ReactElement | null {
  if (review.disposition.reason === null) return null;
  const actor =
    review.disposition.actorEmail ??
    review.disposition.actorClerkUserId ??
    review.disposition.actorKind ??
    "unknown";
  return (
    <div className="mt-3 flex items-start gap-2 rounded-md border bg-background px-3 py-2 text-xs text-muted-foreground">
      <History className="mt-0.5 size-3.5 shrink-0" />
      <div>
        <div>{review.disposition.reason}</div>
        <div className="mt-1">
          {actor}
          {review.disposition.createdAt === null
            ? ""
            : ` · ${formatPacificDateTime(review.disposition.createdAt)}`}
          {` · ${review.disposition.historyCount} audit event${review.disposition.historyCount === 1 ? "" : "s"}`}
        </div>
      </div>
    </div>
  );
}

function MemberEvidence({
  members,
}: {
  members: readonly IntelligemsRolloutMemberReview[];
}): React.ReactElement {
  return (
    <div className="mt-4">
      <div className="text-xs font-medium uppercase text-muted-foreground">
        Stored member evidence
      </div>
      <div className="mt-2 grid gap-2 lg:grid-cols-2">
        {members.map((member) => (
          <MemberEvidenceCard
            key={`${member.variationId}:${member.redirectId}`}
            member={member}
          />
        ))}
      </div>
    </div>
  );
}

function MemberEvidenceCard({
  member,
}: {
  member: IntelligemsRolloutMemberReview;
}): React.ReactElement {
  const identity =
    member.identityResolution.status === "resolved"
      ? `${member.identityResolution.identity.campaignName} / ${member.identityResolution.identity.adGroupName}`
      : titleCase(member.identityResolution.status);
  return (
    <div className="min-w-0 rounded-md border bg-background px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-medium">
          {member.variationName}
          {member.isControl ? " · Control" : ""}
        </div>
        <span className="font-mono text-muted-foreground">
          {member.latestCaptureStatus ?? "not_captured"}
        </span>
      </div>
      <div className="mt-2 grid gap-1 text-muted-foreground">
        <div className="break-all font-mono">
          {member.effectiveUrl ?? "Missing effective URL"}
        </div>
        <div>Report identity: {identity}</div>
        <div>
          Last successful live capture:{" "}
          {member.lastLiveCaptureAt === null
            ? "Never"
            : formatPacificDateTime(member.lastLiveCaptureAt)}
        </div>
        {member.latestCaptureErrorCode === null ? null : (
          <div className="font-mono">
            Latest capture error: {member.latestCaptureErrorCode}
          </div>
        )}
      </div>
    </div>
  );
}

function DispositionOverrideForm({
  review,
  canMutate,
  isResetting,
}: {
  review: IntelligemsRolloutExperienceReview;
  canMutate: boolean;
  isResetting: boolean;
}): React.ReactElement | null {
  if (review.disposition.value === "default") return null;
  return (
    <Form method="post" className="mt-4 rounded-md border bg-background p-3">
      <input type="hidden" name="intent" value="reset-disposition" />
      <input type="hidden" name="experienceId" value={review.experienceId} />
      <div className="text-sm font-medium">Return to default policy</div>
      <p className="mt-1 text-xs text-muted-foreground">
        This appends an audited override. It does not reconcile immediately.
      </p>
      <label className="mt-3 block text-xs font-medium">
        Override reason
        <textarea
          name="reason"
          required
          minLength={10}
          rows={2}
          className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm font-normal"
          placeholder="Explain why this explicit disposition should be reset."
        />
      </label>
      <label className="mt-3 flex cursor-pointer items-start gap-2 text-xs">
        <input
          type="checkbox"
          name="confirmation"
          value="confirmed"
          required
          className="mt-0.5"
        />
        Confirm that the next enabled reconciliation cycle may evaluate this
        experience.
      </label>
      <Button
        type="submit"
        variant="outline"
        disabled={!canMutate || isResetting}
        className="mt-3 h-9 cursor-pointer"
      >
        <RotateCcw />
        {isResetting ? "Saving override..." : "Reset to default"}
      </Button>
    </Form>
  );
}
