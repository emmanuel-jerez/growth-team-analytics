import type { MetaSpendIngestStats } from "../ingest/meta-url-matched-spend.types";
import type {
  MetaUrlCoverageAlert,
  MetaUrlCoverageAlertSummary,
  MetaUrlCoverageReview,
} from "./meta-url-coverage.types";

export function buildMetaUrlCoverageReviewAlert(
  review: Pick<
    MetaUrlCoverageReview,
    | "hasDiagnostics"
    | "isTruncated"
    | "totals"
    | "displayedRowLimit"
    | "filters"
  >,
): MetaUrlCoverageAlertSummary {
  const warnings: MetaUrlCoverageAlert[] = [];

  if (!review.hasDiagnostics) {
    warnings.push({
      code: "no_diagnostics",
      severity: "warning",
      title: "No coverage diagnostics",
      message:
        "No Meta URL coverage diagnostics exist for this window. Run or rerun Meta URL spend ingest before treating coverage as clean.",
      count: 1,
    });
  }

  if (review.totals.unmappedCount > 0) {
    warnings.push({
      code: "unmapped_urls",
      severity: "critical",
      title: "Unmapped spend",
      message:
        "Spend-bearing destination URLs have no active product mapping. Create or restore mappings, then rerun the smallest affected window.",
      count: review.totals.unmappedCount,
    });
  }

  if (review.totals.needsReviewCount > 0) {
    warnings.push({
      code: "needs_review_urls",
      severity: "critical",
      title: "Coverage needs review",
      message:
        "Destination URLs need operator review for ambiguous, stale-key, shared tracking-code, missing URL, or separate-traffic signals.",
      count: review.totals.needsReviewCount,
    });
  }

  if (review.totals.productMappedOnlyCount > 0) {
    warnings.push({
      code: "product_mapped_only_urls",
      severity: "warning",
      title: "Product-only coverage",
      message:
        "Destination URLs can write product-level spend but have no ad-group bucket for Attribution joins.",
      count: review.totals.productMappedOnlyCount,
    });
  }

  if (review.isTruncated) {
    warnings.push({
      code: "truncated_review",
      severity: "warning",
      title: "Coverage review truncated",
      message: `Coverage review hit the ${String(
        review.displayedRowLimit,
      )}-row display or diagnostic limit. Narrow the date range or search before treating totals as complete.`,
      count: 1,
    });
  }

  return summarizeAlerts(warnings);
}

export function buildMetaUrlCoverageIngestAlert(input: {
  stats: MetaSpendIngestStats;
  coverageDiagnosticsWritten: number;
}): MetaUrlCoverageAlertSummary {
  const warnings: MetaUrlCoverageAlert[] = [];

  if (
    input.coverageDiagnosticsWritten === 0 &&
    input.stats.spendBearingAds > 0
  ) {
    warnings.push({
      code: "no_diagnostics",
      severity: "critical",
      title: "No coverage diagnostics",
      message:
        "The ingest read spend-bearing Meta ads but wrote no coverage diagnostics. Review the run before trusting dashboard coverage.",
      count: input.stats.spendBearingAds,
    });
  }

  if (input.stats.unmappedSpendBearingAds > 0) {
    warnings.push({
      code: "unmapped_urls",
      severity: "critical",
      title: "Unmapped spend",
      message:
        "Spend-bearing Meta ads were skipped because no destination URL product mapping matched.",
      count: input.stats.unmappedSpendBearingAds,
    });
  }

  if (input.stats.ambiguousSpendBearingAds > 0) {
    warnings.push({
      code: "ambiguous_urls",
      severity: "critical",
      title: "Ambiguous product mapping",
      message:
        "Spend-bearing Meta ads were skipped because their destination URLs matched multiple product mappings.",
      count: input.stats.ambiguousSpendBearingAds,
    });
  }

  if (input.stats.adGroupUnmappedSpendBearingAds > 0) {
    warnings.push({
      code: "product_mapped_only_urls",
      severity: "warning",
      title: "Product-only coverage",
      message:
        "Spend-bearing Meta ads matched product mappings but did not match an ad-group bucket for Attribution joins.",
      count: input.stats.adGroupUnmappedSpendBearingAds,
    });
  }

  if (input.stats.adGroupAmbiguousSpendBearingAds > 0) {
    warnings.push({
      code: "ambiguous_ad_group_urls",
      severity: "warning",
      title: "Ambiguous ad-group mapping",
      message:
        "Spend-bearing Meta ads matched product mappings but matched multiple ad-group buckets.",
      count: input.stats.adGroupAmbiguousSpendBearingAds,
    });
  }

  return summarizeAlerts(warnings);
}

export function formatMetaUrlCoverageAlertSummary(
  summary: MetaUrlCoverageAlertSummary,
): string {
  if (summary.status === "clear") return "none";
  return summary.warnings
    .map((warning: MetaUrlCoverageAlert): string => {
      return `${warning.code}=${String(warning.count)}`;
    })
    .join(",");
}

function summarizeAlerts(
  warnings: readonly MetaUrlCoverageAlert[],
): MetaUrlCoverageAlertSummary {
  return {
    status: warnings.length === 0 ? "clear" : "warning",
    warnings: [...warnings],
    totalWarningCount: warnings.reduce(
      (total: number, warning: MetaUrlCoverageAlert): number =>
        total + warning.count,
      0,
    ),
  };
}
