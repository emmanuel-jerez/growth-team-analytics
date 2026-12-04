import type {
  IntelligemsExperienceUrlComparison,
  IntelligemsUrlComparisonRow,
  IntelligemsUrlMappingComparison,
} from "~/lib/intelligems-url-testing/comparison.types";

import type { IntelligemsUrlTestReviewFilters } from "./protected.intelligems-url-tests.types";

export function decodeIntelligemsUrlTestReviewFilters(
  searchParams: URLSearchParams,
): IntelligemsUrlTestReviewFilters {
  const statusParam = searchParams.get("status");
  return {
    search: searchParams.get("q")?.trim() ?? "",
    status: isFilterStatus(statusParam) ? statusParam : "all",
  };
}

function isFilterStatus(
  value: string | null,
): value is IntelligemsUrlTestReviewFilters["status"] {
  return value === "all" || value === "needs_review" || value === "ready";
}

/**
 * Narrows an already-loaded comparison. This is pure over loader data — the
 * loader reads the same rows whatever `q` and `status` are — which is what
 * lets the route treat both params as client-only and skip the loader
 * entirely when the operator changes a filter.
 */
export function filterIntelligemsUrlComparison(
  comparison: IntelligemsUrlMappingComparison,
  filters: IntelligemsUrlTestReviewFilters,
): IntelligemsUrlMappingComparison {
  const search = filters.search.toLowerCase();
  const experiences = comparison.experiences
    .map(
      (
        experience: IntelligemsExperienceUrlComparison,
      ): IntelligemsExperienceUrlComparison | null => {
        const experienceMatchesSearch =
          search.length === 0 ||
          experienceSearchText(experience).includes(search);
        const rows = experience.rows.filter(
          (row: IntelligemsUrlComparisonRow): boolean => {
            return (
              rowMatchesStatus(row, filters.status) &&
              (experienceMatchesSearch || rowSearchText(row).includes(search))
            );
          },
        );
        if (rows.length === 0) return null;

        return {
          ...experience,
          rows,
          mismatchReasons: uniqueReasons(rows),
          suggestedActions: uniqueActions(rows),
        };
      },
    )
    .filter(
      (
        experience: IntelligemsExperienceUrlComparison | null,
      ): experience is IntelligemsExperienceUrlComparison =>
        experience !== null,
    );
  const rows = experiences.flatMap(
    (experience: IntelligemsExperienceUrlComparison) => experience.rows,
  );

  return comparisonWithNonSerializedRows(
    {
      experiences,
      totals: {
        experienceCount: experiences.length,
        rowCount: rows.length,
        mismatchedRowCount: rows.filter(
          (row: IntelligemsUrlComparisonRow): boolean =>
            row.mismatchReasons.length > 0,
        ).length,
        suggestedActionCount: rows.reduce(
          (total: number, row: IntelligemsUrlComparisonRow): number =>
            total + row.suggestedActions.length,
          0,
        ),
      },
    },
    rows,
  );
}

export function emptyIntelligemsUrlComparison(): IntelligemsUrlMappingComparison {
  return comparisonWithNonSerializedRows(
    {
      experiences: [],
      totals: {
        experienceCount: 0,
        rowCount: 0,
        mismatchedRowCount: 0,
        suggestedActionCount: 0,
      },
    },
    [],
  );
}

function comparisonWithNonSerializedRows(
  comparison: Omit<IntelligemsUrlMappingComparison, "rows">,
  rows: IntelligemsUrlComparisonRow[],
): IntelligemsUrlMappingComparison {
  const completeComparison: IntelligemsUrlMappingComparison = {
    ...comparison,
    rows,
  };
  Object.defineProperty(completeComparison, "rows", {
    configurable: false,
    enumerable: false,
    value: rows,
    writable: false,
  });
  return completeComparison;
}

function rowMatchesStatus(
  row: IntelligemsUrlComparisonRow,
  status: IntelligemsUrlTestReviewFilters["status"],
): boolean {
  if (status === "all") return true;
  const hasMismatch = row.mismatchReasons.length > 0;
  return status === "needs_review" ? hasMismatch : !hasMismatch;
}

function experienceSearchText(
  experience: IntelligemsExperienceUrlComparison,
): string {
  return [
    experience.name,
    experience.experienceId,
    experience.type,
    experience.status,
    experience.startedOn,
    experience.endedOn,
  ]
    .filter((value: string | null): value is string => value !== null)
    .join(" ")
    .toLowerCase();
}

function rowSearchText(row: IntelligemsUrlComparisonRow): string {
  if (row.kind === "local_cro_member") {
    return [
      row.normalizedDestinationUrl,
      row.matchedCroSplitTest.name,
      row.matchedCroSplitTestMember.amazonAttributionCampaignName,
      row.matchedCroSplitTestMember.amazonAttributionAdGroupName,
      ...row.mismatchReasons.map((reason) => reason.message),
      ...row.suggestedActions.map((action) => action.message),
    ]
      .join(" ")
      .toLowerCase();
  }

  return [
    row.variationName,
    row.originUrl,
    row.destinationUrl,
    row.normalizedOriginUrl,
    row.normalizedDestinationUrl,
    row.matchedDestinationUrlMapping?.label,
    row.matchedMetaAdGroupUrlMapping?.canonicalAdGroupKey,
    row.matchedCroSplitTest?.name,
    row.matchedCroSplitTestMember?.amazonAttributionCampaignName,
    row.matchedCroSplitTestMember?.amazonAttributionAdGroupName,
    ...row.mismatchReasons.map((reason) => reason.message),
    ...row.suggestedActions.map((action) => action.message),
  ]
    .filter((value: string | null | undefined): value is string => {
      return value !== null && value !== undefined;
    })
    .join(" ")
    .toLowerCase();
}

function uniqueReasons(
  rows: readonly IntelligemsUrlComparisonRow[],
): IntelligemsExperienceUrlComparison["mismatchReasons"] {
  const byCode = new Map<
    string,
    IntelligemsExperienceUrlComparison["mismatchReasons"][number]
  >();
  for (const row of rows) {
    for (const reason of row.mismatchReasons) {
      byCode.set(reason.code, reason);
    }
  }
  return [...byCode.values()];
}

function uniqueActions(
  rows: readonly IntelligemsUrlComparisonRow[],
): IntelligemsExperienceUrlComparison["suggestedActions"] {
  const byKey = new Map<
    string,
    IntelligemsExperienceUrlComparison["suggestedActions"][number]
  >();
  for (const row of rows) {
    for (const action of row.suggestedActions) {
      byKey.set(
        `${action.code}:${action.targetUrl ?? ""}:${action.localCroSplitTestId ?? ""}:${action.localCroSplitTestMemberId ?? ""}`,
        action,
      );
    }
  }
  return [...byKey.values()];
}
