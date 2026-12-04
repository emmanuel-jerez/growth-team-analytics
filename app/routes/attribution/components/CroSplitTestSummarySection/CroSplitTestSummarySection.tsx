import { AlertTriangle, CheckCircle2, Trophy } from "lucide-react";
import React from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "~/components/ui/table";
import type {
  CroSplitTestCoverageMetadata,
  CroSplitTestDailyReportRow,
  CroSplitTestMemberReport,
  CroSplitTestReport,
} from "~/lib/attribution/cro-split-test-reporting.types";
import {
  dayForIsoDate,
  fmtCurrency,
  fmtInt,
  fmtRatio,
  formatDateShort,
} from "../../../attribution.grid";
import type { CroSplitTestSummarySectionProps } from "./CroSplitTestSummarySection.types";

function formatWindow(report: CroSplitTestReport): string {
  const startsOn: string = formatDateShort(report.startsOn);
  const endsOn: string =
    report.endsOn === null ? "open" : formatDateShort(report.endsOn);
  return `${startsOn} to ${endsOn}`;
}

function formatProductSlug(productSlug: string): string {
  return productSlug.replaceAll("_", " ");
}

function formatRole(role: CroSplitTestMemberReport["role"]): string {
  return role === "control" ? "Control" : "Variant";
}

function formatStatus(status: CroSplitTestReport["status"]): string {
  return status.charAt(0).toUpperCase() + status.slice(1);
}

function formatWinnerLabel(report: CroSplitTestReport): string {
  const winner: CroSplitTestMemberReport | undefined = report.members.find(
    (member: CroSplitTestMemberReport): boolean => member.isWinner,
  );

  if (winner === undefined) return "Winner pending";
  return `${formatRole(winner.role)} winner`;
}

function formatWinnerDetail(report: CroSplitTestReport): string {
  if (report.winnerEffectiveDate !== null) {
    return `Effective ${formatDateShort(report.winnerEffectiveDate)}`;
  }

  if (report.winnerChosenAt !== null) {
    return `Chosen ${formatDateShort(report.winnerChosenAt.slice(0, 10))}`;
  }

  return "No winner selected";
}

function formatDatePreview(dates: ReadonlyArray<string>): string {
  if (dates.length === 0) return "None";

  const shown: string = dates
    .slice(0, 3)
    .map((date: string): string => formatDateShort(date))
    .join(", ");
  const hiddenCount: number = dates.length - 3;

  if (hiddenCount <= 0) return shown;
  return `${shown} +${hiddenCount}`;
}

function totalMemberPurchases(
  members: ReadonlyArray<CroSplitTestMemberReport>,
): number {
  return members.reduce(
    (sum: number, member: CroSplitTestMemberReport): number =>
      sum + member.purchases,
    0,
  );
}

function hasCoverageGaps(coverage: CroSplitTestCoverageMetadata): boolean {
  return (
    coverage.datesMissingSpend.length > 0 ||
    coverage.datesMissingRevenue.length > 0
  );
}

function hasMissingSpend(
  report: CroSplitTestReport,
  row: CroSplitTestDailyReportRow,
): boolean {
  return report.coverage.datesMissingSpend.includes(row.date);
}

function hasMissingRevenue(
  report: CroSplitTestReport,
  row: CroSplitTestDailyReportRow,
): boolean {
  return report.coverage.datesMissingRevenue.includes(row.date);
}

function CoverageBadge({ report }: { report: CroSplitTestReport }) {
  const hasGaps: boolean = hasCoverageGaps(report.coverage);

  return (
    <span className="inline-flex w-fit items-center gap-1 rounded-md border border-border px-2 py-1 text-xs font-medium">
      {hasGaps ? (
        <AlertTriangle className="size-3.5 text-amber-600" aria-hidden />
      ) : (
        <CheckCircle2 className="size-3.5 text-emerald-600" aria-hidden />
      )}
      {hasGaps ? "Partial coverage" : "Coverage complete"}
    </span>
  );
}

function WinnerBadge({ report }: { report: CroSplitTestReport }) {
  const hasWinner: boolean = report.winnerMemberId !== null;

  return (
    <div className="flex flex-col items-start gap-1 sm:items-end">
      <span className="inline-flex w-fit items-center gap-1 rounded-md border border-border px-2 py-1 text-xs font-medium">
        {hasWinner ? (
          <Trophy className="size-3.5 text-amber-600" aria-hidden />
        ) : null}
        {formatWinnerLabel(report)}
      </span>
      <span className="text-xs text-muted-foreground">
        {formatWinnerDetail(report)}
      </span>
    </div>
  );
}

function SplitPercentage({ member }: { member: CroSplitTestMemberReport }) {
  if (member.splitPercentage === null) return null;
  return (
    <span className="text-xs text-muted-foreground tabular-nums">
      {member.splitPercentage}%
    </span>
  );
}

function MetricTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-md border border-border bg-background px-3 py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 truncate font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

function TestTotals({ report }: { report: CroSplitTestReport }) {
  return (
    <dl className="grid grid-cols-2 gap-2 text-sm md:grid-cols-4 xl:grid-cols-7">
      <MetricTile
        label="Control spend"
        value={fmtCurrency(report.totals.adSpend)}
      />
      <MetricTile
        label="Impressions"
        value={fmtInt(report.totals.impressions)}
      />
      <MetricTile label="Ad clicks" value={fmtInt(report.totals.adClicks)} />
      <MetricTile
        label="Revenue with BRB"
        value={fmtCurrency(report.totals.revenueWithBrb)}
      />
      <MetricTile
        label="Purchases"
        value={fmtInt(totalMemberPurchases(report.members))}
      />
      <MetricTile label="ROAS" value={fmtRatio(report.totals.roas)} />
      <MetricTile
        label="Control spend days"
        value={`${report.coverage.daysWithMatchedControlSpend}/${report.coverage.testWindowDays}`}
      />
    </dl>
  );
}

function SpendSourceStrip() {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/35 px-3 py-2 text-xs">
      <span className="font-medium text-foreground">
        Spend source: control URL mapping
      </span>
      <span className="text-muted-foreground">
        Control URL owns spend; members show BRB-inclusive Attribution revenue.
      </span>
    </div>
  );
}

function CoverageNotes({ report }: { report: CroSplitTestReport }) {
  if (!hasCoverageGaps(report.coverage)) {
    return null;
  }

  return (
    <div className="grid gap-2 text-xs text-muted-foreground md:grid-cols-2">
      <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/20 dark:text-amber-100">
        Missing spend days:{" "}
        {formatDatePreview(report.coverage.datesMissingSpend)}
      </div>
      <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/20 dark:text-amber-100">
        Missing revenue days:{" "}
        {formatDatePreview(report.coverage.datesMissingRevenue)}
      </div>
    </div>
  );
}

function MemberRowsTable({
  members,
}: {
  members: ReadonlyArray<CroSplitTestMemberReport>;
}) {
  return (
    <div className="overflow-auto rounded-md border border-border">
      <Table className="min-w-[760px]">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead>Member</TableHead>
            <TableHead>Attribution ad group</TableHead>
            <TableHead>Destination URL</TableHead>
            <TableHead className="text-right">Revenue with BRB</TableHead>
            <TableHead className="text-right">Click-throughs</TableHead>
            <TableHead className="text-right">Purchases</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {members.map((member: CroSplitTestMemberReport) => (
            <TableRow key={member.id}>
              <TableCell>
                <div className="flex min-w-32 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">
                      {formatRole(member.role)}
                    </span>
                    {member.isWinner ? (
                      <span className="inline-flex w-fit items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-xs font-medium text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/20 dark:text-amber-100">
                        <Trophy className="size-3" aria-hidden />
                        Winner
                      </span>
                    ) : null}
                  </div>
                  <SplitPercentage member={member} />
                </div>
              </TableCell>
              <TableCell>
                <span className="block max-w-64 truncate">
                  {member.amazonAttributionAdGroupName}
                </span>
              </TableCell>
              <TableCell>
                <span className="block max-w-72 truncate text-muted-foreground">
                  {member.destinationUrl}
                </span>
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {fmtCurrency(member.revenueWithBrb)}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {fmtInt(member.clickThroughs)}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {fmtInt(member.purchases)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function DailyCoverageLabel({
  report,
  row,
}: {
  report: CroSplitTestReport;
  row: CroSplitTestDailyReportRow;
}) {
  const missingSpend: boolean = hasMissingSpend(report, row);
  const missingRevenue: boolean = hasMissingRevenue(report, row);

  if (!missingSpend && !missingRevenue) {
    return <span className="text-muted-foreground">Matched</span>;
  }

  if (missingSpend && missingRevenue) {
    return <span className="font-medium text-amber-700">Missing both</span>;
  }

  return (
    <span className="font-medium text-amber-700">
      {missingSpend ? "Spend not matched" : "Revenue not matched"}
    </span>
  );
}

function DailyRowsTable({ report }: { report: CroSplitTestReport }) {
  if (report.dailyRows.length === 0) {
    return (
      <p className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">
        No matched control spend or BRB-inclusive Attribution revenue rows in
        this selected window.
      </p>
    );
  }

  return (
    <div className="overflow-auto rounded-md border border-border">
      <Table className="min-w-[680px]">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead>Date</TableHead>
            <TableHead>Day</TableHead>
            <TableHead className="text-right">Spend</TableHead>
            <TableHead className="text-right">Revenue with BRB</TableHead>
            <TableHead className="text-right">ROAS</TableHead>
            <TableHead>Coverage</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {report.dailyRows.map((row: CroSplitTestDailyReportRow) => (
            <TableRow key={`${report.id}-${row.date}`}>
              <TableCell className="tabular-nums">
                {formatDateShort(row.date)}
              </TableCell>
              <TableCell className="text-muted-foreground">
                {dayForIsoDate(row.date)}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {fmtCurrency(row.adSpend)}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {fmtCurrency(row.revenueWithBrb)}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {fmtRatio(row.roas)}
              </TableCell>
              <TableCell>
                <DailyCoverageLabel report={report} row={row} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function CroSplitTestReportCard({ report }: { report: CroSplitTestReport }) {
  return (
    <article className="rounded-lg border border-border bg-card p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <span className="w-fit rounded-md border border-border px-2 py-1 text-xs font-medium capitalize">
              {formatStatus(report.status)}
            </span>
            <CoverageBadge report={report} />
          </div>
          <h3 className="font-heading text-base font-semibold tracking-tight">
            {report.name}
          </h3>
          <p className="mt-1 text-xs text-muted-foreground">
            {formatWindow(report)} · {formatProductSlug(report.productSlug)}
          </p>
        </div>
        <WinnerBadge report={report} />
      </div>

      <div className="mt-4 grid gap-4">
        <TestTotals report={report} />
        <SpendSourceStrip />
        <CoverageNotes report={report} />

        <section aria-label={`${report.name} members`} className="grid gap-2">
          <h4 className="font-heading text-sm font-semibold">Members</h4>
          <MemberRowsTable members={report.members} />
        </section>

        <section
          aria-label={`${report.name} daily rows`}
          className="grid gap-2"
        >
          <h4 className="font-heading text-sm font-semibold">Daily coverage</h4>
          <DailyRowsTable report={report} />
        </section>
      </div>
    </article>
  );
}

function EmptyCroSplitTestState({
  reportingWindow,
}: CroSplitTestSummarySectionProps) {
  return (
    <section aria-label="CRO split tests" className="mt-8 grid gap-3">
      <div>
        <h2 className="font-heading text-lg font-semibold tracking-tight">
          CRO Split Tests
        </h2>
      </div>
      <div className="rounded-lg border border-dashed py-12 text-center text-sm text-muted-foreground">
        No CRO split tests overlap {reportingWindow.label}.
      </div>
    </section>
  );
}

export function CroSplitTestSummarySection({
  reportingWindow,
  reports,
}: CroSplitTestSummarySectionProps): React.ReactElement {
  if (reports.length === 0) {
    return (
      <EmptyCroSplitTestState
        reportingWindow={reportingWindow}
        reports={reports}
      />
    );
  }

  return (
    <section aria-label="CRO split tests" className="mt-8 flex flex-col gap-3">
      <div>
        <h2 className="font-heading text-lg font-semibold tracking-tight">
          CRO Split Tests
        </h2>
        <p className="text-xs text-muted-foreground">
          Test cards combine control URL spend with member revenue that includes
          BRB.
        </p>
      </div>
      <div className="grid gap-4">
        {reports.map((report: CroSplitTestReport) => (
          <CroSplitTestReportCard key={report.id} report={report} />
        ))}
      </div>
    </section>
  );
}
