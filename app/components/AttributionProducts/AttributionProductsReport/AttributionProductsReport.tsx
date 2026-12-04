import {
  AlertTriangle,
  DatabaseZap,
  FileSpreadsheet,
  LoaderCircle,
} from "lucide-react";

import type { AttributionProductsMissingRange } from "~/lib/attribution-products/attribution-products.types";
import {
  formatAttributionProductsDate,
  formatAttributionProductsDateTime,
} from "../AttributionProducts.formatting";
import { AttributionProductsSummary } from "../AttributionProductsSummary/AttributionProductsSummary";
import { AttributionProductsTable } from "../AttributionProductsTable/AttributionProductsTable";
import { AttributionProductsTrend } from "../AttributionProductsTrend/AttributionProductsTrend";
import type { AttributionProductsReportProps } from "./AttributionProductsReport.types";

export function AttributionProductsReportView({
  report,
  isLoading,
}: AttributionProductsReportProps) {
  if (report === null) {
    return (
      <EmptyReportState>
        No Amazon Attribution PRODUCTS campaigns are available for this
        reporting window.
      </EmptyReportState>
    );
  }

  return (
    <>
      <LoadingNotice isLoading={isLoading} />
      <CoverageNotice report={report} />
      <ManualSourceNotice report={report} />
      <FreshnessNotice report={report} />
      <MetricAvailabilityNotice report={report} />
      {report.products.length === 0 ? (
        <EmptyReportState>
          This exact campaign has no product rows in the selected window.
        </EmptyReportState>
      ) : (
        <>
          <AttributionProductsSummary totals={report.totals} />
          <AttributionProductsTrend report={report} />
          <AttributionProductsTable rows={report.products} />
        </>
      )}
    </>
  );
}

function MetricAvailabilityNotice({
  report,
}: {
  report: NonNullable<AttributionProductsReportProps["report"]>;
}) {
  if (!report.missingMetrics.includes("unitsSold")) return null;
  return (
    <div
      role="status"
      className="mb-4 flex items-start gap-2 rounded-md border border-slate-500/40 bg-slate-500/10 px-4 py-3 text-sm text-slate-800 dark:text-slate-300"
    >
      <DatabaseZap className="mt-0.5 size-4 shrink-0" aria-hidden />
      <p>
        Units sold is unavailable for this report because its source did not
        include that measure. It is shown as a dash, not treated as zero.
      </p>
    </div>
  );
}

function LoadingNotice({ isLoading }: { isLoading: boolean }) {
  if (!isLoading) return null;
  return (
    <div
      aria-live="polite"
      className="mb-4 flex items-center gap-2 rounded-md border border-blue-500/30 bg-blue-500/10 px-4 py-3 text-sm text-blue-700 dark:text-blue-300"
    >
      <LoaderCircle className="size-4 animate-spin" aria-hidden />
      Loading the selected Products report…
    </div>
  );
}

function CoverageNotice({
  report,
}: {
  report: NonNullable<AttributionProductsReportProps["report"]>;
}) {
  if (report.coverage.isComplete) return null;
  const rangeLabels: string = report.coverage.missingRanges
    .slice(0, 3)
    .map(formatMissingRange)
    .join(", ");
  const extraRangeCount: number = Math.max(
    0,
    report.coverage.missingRanges.length - 3,
  );

  return (
    <div
      role="status"
      className="mb-4 flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300"
    >
      <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
      <p>
        Incomplete ingest coverage. Missing {rangeLabels}
        {extraRangeCount > 0 ? ` and ${extraRangeCount} more range(s)` : ""}.
        Displayed totals include only stored source rows; missing days are not
        treated as zero.
      </p>
    </div>
  );
}

function ManualSourceNotice({
  report,
}: {
  report: NonNullable<AttributionProductsReportProps["report"]>;
}) {
  // Keyed off the source, not off the freshness status, so this notice and the
  // header badge can never disagree about what the campaign is.
  if (report.sourceKind !== "manual-csv") return null;
  return (
    <div
      role="status"
      className="mb-4 flex items-start gap-2 rounded-md border border-slate-500/40 bg-slate-500/10 px-4 py-3 text-sm text-slate-800 dark:text-slate-300"
    >
      <FileSpreadsheet className="mt-0.5 size-4 shrink-0" aria-hidden />
      <p>
        Manually imported from an Amazon Campaign product report.
        {/* The campaign's newest import, which is not necessarily the one that
            produced the rows in view: a later import of a different window
            still moves this date. */}
        {report.freshness.lastSuccessfulAt === null
          ? ""
          : ` Most recent import: ${formatAttributionProductsDateTime(report.freshness.lastSuccessfulAt)}.`}{" "}
        This campaign has no scheduled ingest, so its figures stay fixed until
        someone imports a newer export.
      </p>
    </div>
  );
}

function FreshnessNotice({
  report,
}: {
  report: NonNullable<AttributionProductsReportProps["report"]>;
}) {
  // A manual source is described by `ManualSourceNotice` instead: an age
  // against the daily-cron horizon says nothing about an import nobody
  // scheduled.
  if (
    report.freshness.status === "current" ||
    report.sourceKind === "manual-csv"
  ) {
    return null;
  }
  const detail: string =
    report.freshness.status === "missing" ||
    report.freshness.lastSuccessfulAt === null
      ? "No successful PRODUCTS ingest is recorded."
      : `The latest successful PRODUCTS ingest finished ${formatAttributionProductsDateTime(report.freshness.lastSuccessfulAt)}.`;
  return (
    <div
      role="status"
      className="mb-4 flex items-start gap-2 rounded-md border border-orange-500/40 bg-orange-500/10 px-4 py-3 text-sm text-orange-800 dark:text-orange-300"
    >
      <DatabaseZap className="mt-0.5 size-4 shrink-0" aria-hidden />
      <p>
        Source freshness needs attention. {detail} Verify the report before
        making time-sensitive decisions.
      </p>
    </div>
  );
}

function EmptyReportState({ children }: { children: string }) {
  return (
    <div className="rounded-lg border border-dashed border-border bg-card px-6 py-16 text-center">
      <DatabaseZap
        className="mx-auto size-8 text-muted-foreground"
        aria-hidden
      />
      <h2 className="mt-4 font-heading text-lg font-semibold">
        No product report data
      </h2>
      <p className="mx-auto mt-2 max-w-xl text-sm text-muted-foreground">
        {children}
      </p>
    </div>
  );
}

function formatMissingRange(range: AttributionProductsMissingRange): string {
  if (range.since === range.until) {
    return formatAttributionProductsDate(range.since);
  }
  return `${formatAttributionProductsDate(range.since)}–${formatAttributionProductsDate(range.until)}`;
}
