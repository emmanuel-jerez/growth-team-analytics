import clsx from "clsx";
import {
  AlertTriangle,
  CheckCircle2,
  Filter,
  FlaskConical,
  GitMerge,
  LinkIcon,
  Search,
} from "lucide-react";
import React from "react";
import {
  Form,
  Link,
  useActionData,
  useNavigation,
  useSearchParams,
} from "react-router";

import {
  AdminPageHeader,
  AdminSchemaWarning,
  AdminSelect,
} from "~/components/admin/AdminRouteHelpers/AdminRouteHelpers";
import { AutoDismissNotice } from "~/components/AutoDismissNotice/AutoDismissNotice";
import { DashboardNav } from "~/components/DashboardNav/DashboardNav";
import { Button } from "~/components/ui/button";
import { formatPacificDateTime, titleCase } from "~/lib/admin/route-helpers";
import type {
  IntelligemsExperienceUrlComparison,
  IntelligemsUrlComparisonRow,
  IntelligemsUrlMismatchReason,
  IntelligemsUrlSuggestedAction,
} from "~/lib/intelligems-url-testing/comparison.types";
import type { IntelligemsRolloutExperienceReview } from "~/lib/intelligems-url-testing/rollout.types";

import { AutomationEvidencePanel } from "../AutomationEvidencePanel/AutomationEvidencePanel";
import type { IntelligemsUrlTestReviewViewProps } from "./IntelligemsUrlTestReviewView.types";
import {
  decodeIntelligemsUrlTestReviewFilters,
  filterIntelligemsUrlComparison,
} from "../../../protected.intelligems-url-tests.filters";
import type {
  IntelligemsUrlTestReviewActionData,
  IntelligemsUrlTestReviewFilters,
} from "../../../protected.intelligems-url-tests.types";

type ReconciliationPreview = Extract<
  IntelligemsUrlTestReviewActionData,
  { status: "preview" }
>["preview"];

export function IntelligemsUrlTestReviewView({
  loaderData,
}: IntelligemsUrlTestReviewViewProps): React.ReactElement {
  // `q` and `status` are client-only: the route suppresses revalidation for
  // them, so the live URL — not the loader snapshot — is the source of truth
  // for what the operator is filtering by.
  const [searchParams] = useSearchParams();
  const filters = React.useMemo(
    () => decodeIntelligemsUrlTestReviewFilters(searchParams),
    [searchParams],
  );
  const comparison = React.useMemo(
    () => filterIntelligemsUrlComparison(loaderData.comparison, filters),
    [loaderData.comparison, filters],
  );
  const actionData = useActionData<IntelligemsUrlTestReviewActionData>();
  const navigation = useNavigation();
  const submission = submittedExperience(navigation.formData);
  const reconciliationPreview =
    actionData?.status === "preview" ? actionData.preview : null;
  const [dismissedPreviewFingerprint, setDismissedPreviewFingerprint] =
    React.useState<string | null>(null);
  const rolloutByExperienceId = new Map(
    loaderData.rollout.experiences.map(
      (review: IntelligemsRolloutExperienceReview) => [
        review.experienceId,
        review,
      ],
    ),
  );
  const [expandedExperienceIds, setExpandedExperienceIds] = React.useState(
    () => new Set<string>(),
  );

  const toggleExperience = React.useCallback((experienceId: string): void => {
    setExpandedExperienceIds((current: Set<string>) => {
      const next = new Set(current);
      if (next.has(experienceId)) next.delete(experienceId);
      else next.add(experienceId);
      return next;
    });
  }, []);

  return (
    <main className="mx-auto w-full max-w-[1500px] px-4 pb-12 sm:px-6 lg:px-8">
      <DashboardNav />
      <AdminPageHeader
        title="Intelligems URL tests"
        canMutate={loaderData.canMutate}
      />
      <AdminSchemaWarning warning={loaderData.schemaWarning} />
      <ActionBanner actionData={actionData} />
      <ReviewHeader />
      <FilterBar filters={filters} />
      <SummaryMetrics comparison={comparison} />
      <RolloutSummary rollout={loaderData.rollout} />
      <ReviewEmptyState isVisible={comparison.experiences.length === 0} />
      <div className="mt-5 grid gap-5">
        {comparison.experiences.map(
          (experience: IntelligemsExperienceUrlComparison) => (
            <ExperiencePanel
              key={experience.experienceId}
              experience={experience}
              rolloutReview={
                rolloutByExperienceId.get(experience.experienceId) ?? null
              }
              canMutate={loaderData.canMutate}
              isReconciling={
                (submission?.intent === "preview-reconciliation" ||
                  submission?.intent === "confirm-reconciliation") &&
                submission.experienceId === experience.experienceId
              }
              isResettingDisposition={
                submission?.intent === "reset-disposition" &&
                submission.experienceId === experience.experienceId
              }
              isExpanded={expandedExperienceIds.has(experience.experienceId)}
              onToggle={toggleExperience}
              preview={
                reconciliationPreview?.experienceId ===
                  experience.experienceId &&
                reconciliationPreview.fingerprint !==
                  dismissedPreviewFingerprint
                  ? reconciliationPreview
                  : null
              }
              onCancelPreview={(fingerprint: string): void => {
                setDismissedPreviewFingerprint(fingerprint);
              }}
              onPreviewRequested={(): void => {
                setDismissedPreviewFingerprint(null);
              }}
            />
          ),
        )}
      </div>
    </main>
  );
}

function ReviewHeader() {
  return (
    <section className="mt-5 flex flex-col gap-2 border-b pb-4 md:flex-row md:items-end md:justify-between">
      <div>
        <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
          <FlaskConical className="size-4" />
          Split URL review
        </div>
        <h2 className="mt-1 text-xl font-semibold">
          Automatic rollout evidence and mapping review
        </h2>
      </div>
      <div className="max-w-2xl text-sm text-muted-foreground">
        Review the bounded July dry-run, stored live captures, reporting
        identities, dispositions, and reconciliation results. Ambiguous rows
        stay review-only.
      </div>
    </section>
  );
}

const SUCCESS_BANNER_CLASS =
  "mt-4 rounded-md border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-200";

function ActionBanner({
  actionData,
}: {
  actionData: IntelligemsUrlTestReviewActionData | undefined;
}) {
  if (actionData === undefined) return null;
  if (actionData.status === "preview") return null;

  if (actionData.status === "success") {
    // A clean success self-dismisses. One carrying warnings stays put: the
    // reconciliation still needs the operator to read what it flagged.
    if (actionData.warnings.length > 0) {
      return (
        <div className={SUCCESS_BANNER_CLASS}>
          <div className="font-medium">{actionData.message}</div>
          <WarningList warnings={actionData.warnings} />
        </div>
      );
    }

    return (
      <AutoDismissNotice className={SUCCESS_BANNER_CLASS} resetKey={actionData}>
        <div className="font-medium">{actionData.message}</div>
      </AutoDismissNotice>
    );
  }

  if (actionData.status === "disposition_updated") {
    return (
      <AutoDismissNotice className={SUCCESS_BANNER_CLASS} resetKey={actionData}>
        {actionData.message}
      </AutoDismissNotice>
    );
  }

  if (actionData.status === "invalid") {
    return (
      <div className="mt-4 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100">
        <div className="font-medium">
          Intelligems reconciliation needs review.
        </div>
        <ul className="mt-2 grid gap-1 text-xs">
          {actionData.errors.map((error: string) => (
            <li key={error}>{error}</li>
          ))}
        </ul>
      </div>
    );
  }

  return (
    <div className="mt-4 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100">
      {actionData.message}
    </div>
  );
}

function RolloutSummary({
  rollout,
}: {
  rollout: IntelligemsUrlTestReviewViewProps["loaderData"]["rollout"];
}) {
  return (
    <section className="mt-3 rounded-md border bg-muted/20 px-3 py-3">
      <div className="text-xs font-medium uppercase text-muted-foreground">
        {rollout.window.label} automatic rollout dry-run
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2 text-sm sm:grid-cols-5">
        <MiniMetric
          label="Candidates"
          value={String(rollout.totals.candidates)}
        />
        <MiniMetric label="Eligible" value={String(rollout.totals.eligible)} />
        <MiniMetric label="Excluded" value={String(rollout.totals.excluded)} />
        <MiniMetric label="Ignored" value={String(rollout.totals.ignored)} />
        <MiniMetric label="Blocked" value={String(rollout.totals.blocked)} />
      </div>
    </section>
  );
}

function WarningList({ warnings }: { warnings: readonly string[] }) {
  if (warnings.length === 0) return null;
  return (
    <ul className="mt-2 grid gap-1 text-xs">
      {warnings.map((warning: string) => (
        <li key={warning}>{warning}</li>
      ))}
    </ul>
  );
}

function FilterBar({ filters }: { filters: IntelligemsUrlTestReviewFilters }) {
  return (
    // Deliberately unkeyed. These inputs track `defaultValue` until the
    // operator types into one, so they follow a suppressed navigation on their
    // own; keying the form to remount them would only resynchronize an input
    // the operator has already edited, at the cost of stealing focus on every
    // ordinary submit — on the page whose primary interaction is this search
    // box. Keeping edited text after a browser Back is also what the route did
    // before the revalidation guard: a re-run loader could not push a new
    // `defaultValue` into a dirtied uncontrolled input either.
    <Form
      method="get"
      className="mt-5 grid gap-3 md:grid-cols-[minmax(280px,420px)_minmax(160px,220px)_auto]"
    >
      <label className="relative block self-end">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <input
          name="q"
          defaultValue={filters.search}
          className="h-10 w-full rounded-md border bg-background pl-9 pr-3 text-sm"
          placeholder="Search test, variant, URL, mapping, or reason"
        />
      </label>
      <AdminSelect name="status" defaultValue={filters.status} label="Status">
        <option value="all">All rows</option>
        <option value="needs_review">Needs review</option>
        <option value="ready">Ready</option>
      </AdminSelect>
      <Button type="submit" className="h-10 cursor-pointer self-end">
        <Filter />
        Filter
      </Button>
    </Form>
  );
}

function SummaryMetrics({
  comparison,
}: {
  comparison: IntelligemsUrlTestReviewViewProps["loaderData"]["comparison"];
}) {
  return (
    <section className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <SummaryMetric
        label="Tests"
        value={String(comparison.totals.experienceCount)}
      />
      <SummaryMetric label="Rows" value={String(comparison.totals.rowCount)} />
      <SummaryMetric
        label="Needs review"
        value={String(comparison.totals.mismatchedRowCount)}
      />
      <SummaryMetric
        label="Suggested fixes"
        value={String(comparison.totals.suggestedActionCount)}
      />
    </section>
  );
}

function SummaryMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border bg-background px-3 py-2">
      <div className="text-xs font-medium uppercase text-muted-foreground">
        {label}
      </div>
      <div className="mt-1 text-xl font-semibold">{value}</div>
    </div>
  );
}

function ReviewEmptyState({ isVisible }: { isVisible: boolean }) {
  if (!isVisible) return null;
  return (
    <div className="mt-5 rounded-md border px-4 py-6 text-sm text-muted-foreground">
      No synced Intelligems URL test rows match these filters.
    </div>
  );
}

function ExperiencePanel({
  experience,
  rolloutReview,
  canMutate,
  isReconciling,
  isResettingDisposition,
  isExpanded,
  onToggle,
  preview,
  onCancelPreview,
  onPreviewRequested,
}: {
  experience: IntelligemsExperienceUrlComparison;
  rolloutReview: IntelligemsRolloutExperienceReview | null;
  canMutate: boolean;
  isReconciling: boolean;
  isResettingDisposition: boolean;
  isExpanded: boolean;
  onToggle: (experienceId: string) => void;
  preview: ReconciliationPreview | null;
  onCancelPreview: (fingerprint: string) => void;
  onPreviewRequested: () => void;
}) {
  const mismatchCount = experience.rows.filter(
    (row: IntelligemsUrlComparisonRow): boolean =>
      row.mismatchReasons.length > 0,
  ).length;

  return (
    <section className="min-w-0 rounded-md border">
      <div className="grid gap-3 border-b bg-muted/35 px-4 py-3 lg:grid-cols-[minmax(0,1fr)_auto_auto]">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="min-w-0 max-w-full truncate text-lg font-semibold">
              {experience.name}
            </h3>
            <StatusPill
              label={titleCase(experience.status)}
              tone={mismatchCount === 0 ? "ready" : "needs_review"}
            />
            <span className="rounded-md border bg-background px-2 py-0.5 text-xs font-medium text-muted-foreground">
              {experience.type}
            </span>
          </div>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span>{experience.experienceId}</span>
            <span>{formatDateWindow(experience)}</span>
            <span>Fetched {formatPacificDateTime(experience.fetchedAt)}</span>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2 text-sm lg:min-w-72">
          <MiniMetric label="Rows" value={String(experience.rows.length)} />
          <MiniMetric label="Issues" value={String(mismatchCount)} />
          <MiniMetric
            label="Actions"
            value={String(experience.suggestedActions.length)}
          />
        </div>
        <Button
          type="button"
          variant="outline"
          className="h-9 cursor-pointer lg:self-center"
          aria-expanded={isExpanded}
          aria-controls={`experience-details-${experience.experienceId}`}
          onClick={() => onToggle(experience.experienceId)}
        >
          {isExpanded ? "Hide details" : "Review details"}
        </Button>
      </div>
      <ExperienceDetails
        experience={experience}
        rolloutReview={rolloutReview}
        canMutate={canMutate}
        isReconciling={isReconciling}
        isResettingDisposition={isResettingDisposition}
        isVisible={isExpanded}
        preview={preview}
        onCancelPreview={onCancelPreview}
        onPreviewRequested={onPreviewRequested}
      />
    </section>
  );
}

function ExperienceDetails({
  experience,
  rolloutReview,
  canMutate,
  isReconciling,
  isResettingDisposition,
  isVisible,
  preview,
  onCancelPreview,
  onPreviewRequested,
}: {
  experience: IntelligemsExperienceUrlComparison;
  rolloutReview: IntelligemsRolloutExperienceReview | null;
  canMutate: boolean;
  isReconciling: boolean;
  isResettingDisposition: boolean;
  isVisible: boolean;
  preview: ReconciliationPreview | null;
  onCancelPreview: (fingerprint: string) => void;
  onPreviewRequested: () => void;
}) {
  if (!isVisible) return null;

  return (
    <div id={`experience-details-${experience.experienceId}`}>
      <AutomationEvidencePanel
        review={rolloutReview}
        canMutate={canMutate}
        isResettingDisposition={isResettingDisposition}
      />
      <div className="border-b px-4 py-3">
        <ExperienceReconcileForm
          experienceId={experience.experienceId}
          canMutate={canMutate}
          isReconciling={isReconciling}
          isBlockedByDisposition={
            rolloutReview !== null &&
            rolloutReview.disposition.value !== "default"
          }
          preview={preview}
          onCancelPreview={onCancelPreview}
          onPreviewRequested={onPreviewRequested}
        />
      </div>
      <RowsTable rows={experience.rows} />
    </div>
  );
}

function ExperienceReconcileForm({
  experienceId,
  canMutate,
  isReconciling,
  isBlockedByDisposition,
  preview,
  onCancelPreview,
  onPreviewRequested,
}: {
  experienceId: string;
  canMutate: boolean;
  isReconciling: boolean;
  isBlockedByDisposition: boolean;
  preview: ReconciliationPreview | null;
  onCancelPreview: (fingerprint: string) => void;
  onPreviewRequested: () => void;
}) {
  if (preview !== null) {
    return (
      <ReconciliationConfirmation
        experienceId={experienceId}
        isReconciling={isReconciling}
        preview={preview}
        onCancelPreview={onCancelPreview}
      />
    );
  }

  return (
    <Form method="post" className="lg:col-span-2" onSubmit={onPreviewRequested}>
      <input type="hidden" name="intent" value="preview-reconciliation" />
      <input type="hidden" name="experienceId" value={experienceId} />
      <Button
        type="submit"
        variant="outline"
        disabled={!canMutate || isReconciling || isBlockedByDisposition}
        className="h-9 cursor-pointer"
      >
        <GitMerge />
        {isReconciling ? "Preparing preview..." : "Reconcile with Meta"}
      </Button>
      {isBlockedByDisposition ? (
        <p className="mt-2 text-xs text-muted-foreground">
          Reset the explicit disposition to default before reconciling.
        </p>
      ) : null}
    </Form>
  );
}

function ReconciliationConfirmation({
  experienceId,
  isReconciling,
  preview,
  onCancelPreview,
}: {
  experienceId: string;
  isReconciling: boolean;
  preview: ReconciliationPreview;
  onCancelPreview: (fingerprint: string) => void;
}) {
  return (
    <section
      aria-label={`Reconciliation preview for ${preview.proposedTestName}`}
      className="rounded-md border border-primary/30 bg-primary/5 p-4"
    >
      <h4 className="text-sm font-semibold">
        Confirm {preview.operation === "create" ? "new" : "updated"} CRO test
      </h4>
      <p className="mt-1 text-xs text-muted-foreground">
        Review the exact effect below. No CRO test changes have been saved yet.
      </p>
      <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
        <PreviewFact
          label="Operation"
          value={preview.operation === "create" ? "Create" : "Update"}
        />
        <PreviewFact
          label="Target CRO test"
          value={
            preview.targetTest === null
              ? `${preview.proposedTestName} (new)`
              : `${preview.targetTest.name} (version ${preview.targetTest.version})`
          }
        />
        <PreviewFact
          label="Members after save"
          value={String(preview.memberCount)}
        />
        <PreviewFact
          label="Status"
          value={
            preview.statusChange === null
              ? "Unchanged"
              : `${preview.statusChange.from === null ? "None" : titleCase(preview.statusChange.from)} → ${titleCase(preview.statusChange.to)}`
          }
        />
        <PreviewFact
          label="Control URL"
          value={
            preview.controlUrlChange === null
              ? "Unchanged"
              : preview.controlUrlChange.to
          }
        />
        <PreviewFact
          label="Member URL changes"
          value={`${preview.memberUrlChanges.added.length} added · ${preview.memberUrlChanges.removed.length} removed`}
        />
      </dl>
      <ExactReconciliationEffects preview={preview} />
      <MemberUrlChanges preview={preview} />
      <WarningList warnings={preview.warnings} />
      <Form method="post" className="mt-4 flex flex-wrap gap-2">
        <input type="hidden" name="intent" value="confirm-reconciliation" />
        <input type="hidden" name="experienceId" value={experienceId} />
        <input
          type="hidden"
          name="previewFingerprint"
          value={preview.fingerprint}
        />
        <Button
          type="submit"
          disabled={isReconciling}
          className="cursor-pointer"
        >
          <GitMerge />
          {isReconciling
            ? preview.operation === "create"
              ? "Creating CRO test..."
              : "Updating CRO test..."
            : preview.finalActionLabel}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={isReconciling}
          className="cursor-pointer"
          onClick={(): void => {
            onCancelPreview(preview.fingerprint);
          }}
        >
          Cancel
        </Button>
      </Form>
    </section>
  );
}

function ExactReconciliationEffects({
  preview,
}: {
  preview: ReconciliationPreview;
}) {
  return (
    <div className="mt-4 grid gap-4">
      <section aria-labelledby={`test-effects-${preview.fingerprint}`}>
        <h5
          id={`test-effects-${preview.fingerprint}`}
          className="text-xs font-semibold uppercase tracking-wide text-muted-foreground"
        >
          All CRO test fields after save
        </h5>
        <dl className="mt-2 grid gap-2 sm:grid-cols-2">
          {preview.testFieldEffects.map((effect) => (
            <ExactFieldEffect key={effect.field} effect={effect} />
          ))}
        </dl>
      </section>
      <section aria-labelledby={`member-effects-${preview.fingerprint}`}>
        <h5
          id={`member-effects-${preview.fingerprint}`}
          className="text-xs font-semibold uppercase tracking-wide text-muted-foreground"
        >
          All member fields after save
        </h5>
        <div className="mt-2 grid gap-3">
          {preview.memberEffects.map((member) => (
            <article
              key={member.key}
              className="min-w-0 rounded-md border bg-background p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h6 className="break-all text-sm font-semibold">
                  {member.label}
                </h6>
                <span className="rounded-full border px-2 py-0.5 text-xs font-medium capitalize">
                  {member.change}
                </span>
              </div>
              <dl className="mt-2 grid gap-2 sm:grid-cols-2">
                {member.fields.map((effect) => (
                  <ExactFieldEffect key={effect.field} effect={effect} />
                ))}
              </dl>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}

function ExactFieldEffect({
  effect,
}: {
  effect: ReconciliationPreview["testFieldEffects"][number];
}) {
  return (
    <div className="min-w-0 rounded-md border bg-muted/30 px-3 py-2">
      <dt className="text-xs text-muted-foreground">{effect.label}</dt>
      <dd className="mt-1 break-all text-xs font-medium">
        {effect.changed
          ? `${previewValue(effect.from)} → ${previewValue(effect.to)}`
          : `Unchanged: ${previewValue(effect.to)}`}
      </dd>
    </div>
  );
}

function previewValue(value: string | null): string {
  return value === null || value.length === 0 ? "None" : value;
}

function PreviewFact({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-md border bg-background px-3 py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 break-words font-medium">{value}</dd>
    </div>
  );
}

function MemberUrlChanges({ preview }: { preview: ReconciliationPreview }) {
  const changes = [
    ...preview.memberUrlChanges.added.map((url: string) => ({
      key: `added:${url}`,
      label: "Add",
      url,
    })),
    ...preview.memberUrlChanges.removed.map((url: string) => ({
      key: `removed:${url}`,
      label: "Remove",
      url,
    })),
  ];
  if (changes.length === 0) return null;

  return (
    <ul className="mt-3 grid gap-1 text-xs text-muted-foreground">
      {changes.map((change) => (
        <li key={change.key} className="break-all">
          <span className="font-medium text-foreground">{change.label}:</span>{" "}
          {change.url}
        </li>
      ))}
    </ul>
  );
}

function MiniMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border bg-background px-2 py-1">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="font-semibold">{value}</div>
    </div>
  );
}

function RowsTable({ rows }: { rows: readonly IntelligemsUrlComparisonRow[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[980px] table-auto text-left text-sm">
        <thead className="border-b bg-muted/60 text-xs uppercase text-muted-foreground">
          <tr>
            <th className="w-64 px-3 py-2 font-medium">Variant</th>
            <th className="w-56 px-3 py-2 font-medium">URLs</th>
            <th className="hidden w-44 px-3 py-2 font-medium lg:table-cell">
              Local status
            </th>
            <th className="px-3 py-2 font-medium">Review</th>
            <th className="w-52 border-l bg-muted px-3 py-2 font-medium md:sticky md:right-0 md:z-20">
              Workflows
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row: IntelligemsUrlComparisonRow) => (
            <ComparisonRow key={rowKey(row)} row={row} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ComparisonRow({ row }: { row: IntelligemsUrlComparisonRow }) {
  const hasMismatch = row.mismatchReasons.length > 0;
  return (
    <tr className="group border-b align-top hover:bg-muted/40">
      <td className="min-w-0 px-3 py-3">
        <VariantSummary row={row} />
        <div className="mt-2 lg:hidden">
          <LocalStatus row={row} />
        </div>
      </td>
      <td className="min-w-0 px-3 py-3">
        <UrlSummary row={row} />
      </td>
      <td className="hidden px-3 py-3 lg:table-cell">
        <LocalStatus row={row} />
      </td>
      <td className="px-3 py-3">
        <StatusPill
          label={hasMismatch ? "Needs review" : "Ready"}
          tone={hasMismatch ? "needs_review" : "ready"}
        />
        <ReasonList reasons={row.mismatchReasons} />
        <ActionList actions={row.suggestedActions} />
      </td>
      <td className="w-52 border-l bg-background px-3 py-3 md:sticky md:right-0 md:z-10 md:shadow-[-8px_0_10px_-10px_rgba(0,0,0,0.45)] md:group-hover:bg-muted">
        <WorkflowLinks row={row} />
      </td>
    </tr>
  );
}

function VariantSummary({ row }: { row: IntelligemsUrlComparisonRow }) {
  if (row.kind === "local_cro_member") {
    return (
      <div>
        <div className="font-medium">Local CRO member</div>
        <div className="mt-1 text-xs text-muted-foreground">
          Missing from Intelligems
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{row.variationName}</span>
        {row.isControl ? (
          <span className="rounded-md border bg-background px-1.5 py-0.5 text-xs text-muted-foreground">
            Control
          </span>
        ) : null}
      </div>
      <div className="mt-1 text-xs text-muted-foreground">
        Split {row.splitPercentage ?? "unknown"} / redirect {row.redirectId}
      </div>
    </div>
  );
}

function UrlSummary({ row }: { row: IntelligemsUrlComparisonRow }) {
  if (row.kind === "local_cro_member") {
    return (
      <div className="grid gap-2">
        <UrlLine label="Local member" value={row.normalizedDestinationUrl} />
      </div>
    );
  }

  return (
    <div className="grid gap-2">
      <UrlLine
        label="Origin"
        value={row.normalizedOriginUrl ?? row.originUrl}
      />
      <UrlLine
        label="Destination"
        value={row.normalizedDestinationUrl ?? row.destinationUrl}
      />
    </div>
  );
}

function UrlLine({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="min-w-0">
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div className="break-all font-mono text-xs">
        {value ?? "Missing URL"}
      </div>
    </div>
  );
}

function LocalStatus({ row }: { row: IntelligemsUrlComparisonRow }) {
  return (
    <div className="grid gap-2 text-xs">
      <LocalStatusLine
        label="Product mapping"
        value={productMappingLabel(row)}
      />
      <LocalStatusLine label="Meta ad group" value={metaMappingLabel(row)} />
      <LocalStatusLine label="CRO test" value={croTestLabel(row)} />
    </div>
  );
}

function LocalStatusLine({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <div className="font-medium text-muted-foreground">{label}</div>
      <div className="truncate">{value}</div>
    </div>
  );
}

function ReasonList({
  reasons,
}: {
  reasons: readonly IntelligemsUrlMismatchReason[];
}) {
  if (reasons.length === 0) {
    return (
      <div className="mt-2 flex items-start gap-1.5 text-xs text-emerald-700 dark:text-emerald-200">
        <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" />
        Local mappings match the synced Intelligems row.
      </div>
    );
  }

  return (
    <ul className="mt-2 grid gap-1.5">
      {reasons.map((reason: IntelligemsUrlMismatchReason) => (
        <li
          key={reason.code}
          className="flex items-start gap-1.5 text-xs text-muted-foreground"
        >
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-600" />
          <span>{reason.message}</span>
        </li>
      ))}
    </ul>
  );
}

function ActionList({
  actions,
}: {
  actions: readonly IntelligemsUrlSuggestedAction[];
}) {
  if (actions.length === 0) return null;
  return (
    <div className="mt-2 grid gap-1 text-xs text-muted-foreground">
      {actions.map((action: IntelligemsUrlSuggestedAction) => (
        <div key={actionKey(action)}>{action.message}</div>
      ))}
    </div>
  );
}

function WorkflowLinks({ row }: { row: IntelligemsUrlComparisonRow }) {
  const urlMappingTarget = buildUrlMappingTarget(row);

  return (
    <div className="grid gap-2">
      <WorkflowLink target={urlMappingTarget} />
    </div>
  );
}

function WorkflowLink({ target }: { target: WorkflowTarget | null }) {
  if (target === null) {
    return (
      <span className="inline-flex h-8 items-center text-xs text-muted-foreground">
        No workflow target
      </span>
    );
  }

  return (
    <Link
      to={target.to}
      className="inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-md border px-2 text-xs font-medium hover:bg-muted"
    >
      <LinkIcon className="size-3.5" />
      {target.label}
    </Link>
  );
}

function StatusPill({
  label,
  tone,
}: {
  label: string;
  tone: "ready" | "needs_review";
}) {
  return (
    <span
      className={clsx(
        "inline-flex h-6 items-center whitespace-nowrap rounded-md border px-2 text-xs font-medium",
        {
          "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-200":
            tone === "ready",
          "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200":
            tone === "needs_review",
        },
      )}
    >
      {label}
    </span>
  );
}

interface WorkflowTarget {
  to: string;
  label: string;
}

function buildUrlMappingTarget(
  row: IntelligemsUrlComparisonRow,
): WorkflowTarget | null {
  if (row.kind === "local_cro_member") return null;

  const targetUrl = targetDestinationUrl(row);
  const mapping = row.matchedDestinationUrlMapping;
  if (mapping !== null) {
    return {
      to: `/admin/url-mappings?id=${encodeURIComponent(mapping.id)}#url-mapping-workspace`,
      label: "Open mapping",
    };
  }

  if (targetUrl === null) {
    return {
      to: "/admin/url-mappings",
      label: "Review mappings",
    };
  }

  if (hasAction(row, "create_destination_url_mapping")) {
    return {
      to: `/admin/url-mappings?mode=create&draftUrl=${encodeURIComponent(targetUrl)}#url-mapping-workspace`,
      label: "Create mapping",
    };
  }

  return {
    to: `/admin/url-mappings?q=${encodeURIComponent(targetUrl)}`,
    label: "Review mappings",
  };
}

function productMappingLabel(row: IntelligemsUrlComparisonRow): string {
  if (row.kind === "local_cro_member") return "Matched through CRO test";
  const mapping = row.matchedDestinationUrlMapping;
  if (mapping === null) return "No active product URL mapping";
  return `${mapping.label} / ${mapping.productSlug} / ${mapping.countryCode}`;
}

function metaMappingLabel(row: IntelligemsUrlComparisonRow): string {
  if (row.kind === "local_cro_member") return "Not evaluated for local gap";
  const mapping = row.matchedMetaAdGroupUrlMapping;
  if (mapping === null) return "No effective Meta ad-group mapping";
  return `${mapping.canonicalAdGroupKey} / ${mapping.effectiveFrom}`;
}

function croTestLabel(row: IntelligemsUrlComparisonRow): string {
  const test =
    row.kind === "local_cro_member"
      ? row.matchedCroSplitTest
      : row.matchedCroSplitTest;
  if (test === null) return "No local CRO split test";
  return `${test.name} / ${test.status}`;
}

function targetDestinationUrl(row: IntelligemsUrlComparisonRow): string | null {
  if (row.kind === "local_cro_member") return row.normalizedDestinationUrl;
  return row.normalizedDestinationUrl ?? row.destinationUrl;
}

function hasAction(
  row: IntelligemsUrlComparisonRow,
  code: IntelligemsUrlSuggestedAction["code"],
): boolean {
  return row.suggestedActions.some(
    (action: IntelligemsUrlSuggestedAction): boolean => action.code === code,
  );
}

function rowKey(row: IntelligemsUrlComparisonRow): string {
  if (row.kind === "local_cro_member") {
    return `${row.kind}:${row.experienceId}:${row.matchedCroSplitTestMember.id}`;
  }
  return `${row.kind}:${row.experienceId}:${row.memberId}`;
}

function actionKey(action: IntelligemsUrlSuggestedAction): string {
  return [
    action.code,
    action.targetUrl,
    action.localCroSplitTestId,
    action.localCroSplitTestMemberId,
  ]
    .filter((value: string | null): value is string => value !== null)
    .join(":");
}

function formatDateWindow(
  experience: IntelligemsExperienceUrlComparison,
): string {
  return `${experience.startedOn ?? "No start"} to ${experience.endedOn ?? "open"}`;
}

function submittedExperience(formData: FormData | undefined): {
  intent:
    "preview-reconciliation" | "confirm-reconciliation" | "reset-disposition";
  experienceId: string;
} | null {
  if (formData === undefined) return null;
  const intent = formData.get("intent");
  if (
    intent !== "preview-reconciliation" &&
    intent !== "confirm-reconciliation" &&
    intent !== "reset-disposition"
  ) {
    return null;
  }
  const experienceId = formData.get("experienceId");
  return typeof experienceId === "string" ? { intent, experienceId } : null;
}
