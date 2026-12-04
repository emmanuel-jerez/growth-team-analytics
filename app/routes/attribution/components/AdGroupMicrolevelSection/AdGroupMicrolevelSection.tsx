import { ArrowUpRight, Trophy } from "lucide-react";
import clsx from "clsx";
import React from "react";
import {
  bundleAdGroupsByMonth,
  summarizeAdGroupMetrics,
  type AdGroupMonthBundle,
} from "~/lib/attribution/attribution-funnel-adgroups-display";
import type {
  FunnelAdGroupMetrics,
  FunnelAdGroupRow,
  FunnelTable,
} from "~/lib/attribution/attribution-funnel.types";
import {
  dayForIsoDate,
  fmtCurrency,
  fmtInt,
  fmtPreciseCurrency,
  fmtRatio,
  formatDateShort,
} from "../../../attribution.grid";
import type {
  AdGroupCroAnnotation,
  AdGroupMicrolevelSectionProps,
} from "./AdGroupMicrolevelSection.types";
import { AdGroupTrendChart } from "./components/AdGroupTrendChart/AdGroupTrendChart";

const DAILY_TABLE_HEADER_CELL_CLASS: string =
  "sticky top-0 z-10 bg-card p-2 text-xs font-medium text-muted-foreground";

function AdGroupMonthSummaryStats({
  totals,
}: {
  totals: FunnelAdGroupMetrics;
}) {
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
      <span>{fmtCurrency(totals.adSpend)} spend</span>
      <span>
        {fmtInt(totals.clickThroughs)} click
        {totals.clickThroughs === 1 ? "" : "s"}
      </span>
      <span>{fmtCurrency(totals.revenueWithBrb)} rev</span>
      <span>ROAS {fmtRatio(totals.roas)}</span>
      <span>EPV {fmtPreciseCurrency(totals.epv)}</span>
    </span>
  );
}

function findAdGroupBundle(
  bundles: ReadonlyArray<AdGroupMonthBundle>,
  canonicalAdGroupKey: string | null,
): AdGroupMonthBundle | null {
  if (canonicalAdGroupKey === null) return null;
  for (const bundle of bundles) {
    if (bundle.canonicalAdGroupKey === canonicalAdGroupKey) return bundle;
  }
  return null;
}

function formatCroRole(role: AdGroupCroAnnotation["memberRole"]): string {
  return role === "control" ? "Control" : "Variant";
}

function formatCroStatus(status: AdGroupCroAnnotation["testStatus"]): string {
  return status.charAt(0).toUpperCase() + status.slice(1);
}

function formatWinnerDate(annotation: AdGroupCroAnnotation): string | null {
  if (annotation.winnerEffectiveDate !== null) {
    return `Winner effective ${formatDateShort(annotation.winnerEffectiveDate)}`;
  }
  if (annotation.winnerChosenAt !== null) {
    return `Winner chosen ${formatDateShort(annotation.winnerChosenAt.slice(0, 10))}`;
  }
  return null;
}

function lookupCroAnnotations(
  annotationsByKey: AdGroupMicrolevelSectionProps["croAdGroupAnnotations"],
  canonicalAdGroupKey: string,
): ReadonlyArray<AdGroupCroAnnotation> {
  return annotationsByKey[canonicalAdGroupKey] ?? [];
}

function CroAnnotationPills({
  annotations,
}: {
  annotations: ReadonlyArray<AdGroupCroAnnotation>;
}) {
  if (annotations.length === 0) return null;

  return (
    <span className="flex flex-wrap items-center gap-1">
      {annotations.map((annotation: AdGroupCroAnnotation) => (
        <span
          key={`${annotation.testId}-${annotation.memberId}`}
          className="inline-flex w-fit items-center gap-1 rounded-md border border-border bg-background px-1.5 py-0.5 text-xs font-medium text-muted-foreground"
        >
          {annotation.isWinner ? (
            <Trophy className="size-3 text-amber-600" aria-hidden />
          ) : null}
          CRO · {formatCroRole(annotation.memberRole)}
        </span>
      ))}
    </span>
  );
}

function AdGroupDailyTable({
  tableId,
  bundle,
}: {
  tableId: string;
  bundle: AdGroupMonthBundle;
}) {
  return (
    <div className="min-h-[16rem] flex-1 overflow-auto lg:min-h-0">
      <table className="w-max min-w-full border-separate border-spacing-0 text-sm">
        <thead>
          <tr className="border-b border-border">
            <th className={clsx(DAILY_TABLE_HEADER_CELL_CLASS, "text-left")}>
              Date
            </th>
            <th className={clsx(DAILY_TABLE_HEADER_CELL_CLASS, "text-left")}>
              Day
            </th>
            <th className={clsx(DAILY_TABLE_HEADER_CELL_CLASS, "text-right")}>
              Clicks
            </th>
            <th className={clsx(DAILY_TABLE_HEADER_CELL_CLASS, "text-right")}>
              Spend
            </th>
            <th className={clsx(DAILY_TABLE_HEADER_CELL_CLASS, "text-right")}>
              Revenue with BRB
            </th>
            <th className={clsx(DAILY_TABLE_HEADER_CELL_CLASS, "text-right")}>
              ROAS
            </th>
            <th className={clsx(DAILY_TABLE_HEADER_CELL_CLASS, "text-right")}>
              EPV
            </th>
          </tr>
        </thead>
        <tbody>
          {bundle.dailyRows.map((row: FunnelAdGroupRow) => (
            <tr
              key={`${tableId}-${bundle.canonicalAdGroupKey}-${row.date}`}
              className="border-b border-border transition-colors hover:bg-muted/50"
            >
              <td className="p-2 text-sm tabular-nums whitespace-nowrap">
                {formatDateShort(row.date)}
              </td>
              <td className="p-2 text-sm whitespace-nowrap text-muted-foreground">
                {dayForIsoDate(row.date)}
              </td>
              <td className="p-2 text-right text-sm tabular-nums whitespace-nowrap">
                {fmtInt(row.clickThroughs)}
              </td>
              <td className="p-2 text-right text-sm tabular-nums whitespace-nowrap">
                {fmtCurrency(row.adSpend)}
              </td>
              <td className="p-2 text-right text-sm tabular-nums whitespace-nowrap">
                {fmtCurrency(row.revenueWithBrb)}
              </td>
              <td className="p-2 text-right text-sm tabular-nums whitespace-nowrap">
                {fmtRatio(row.roas)}
              </td>
              <td className="p-2 text-right text-sm tabular-nums whitespace-nowrap">
                {fmtPreciseCurrency(row.epv)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AdGroupListItem({
  bundle,
  croAnnotations,
  isSelected,
  onSelect,
}: {
  bundle: AdGroupMonthBundle;
  croAnnotations: ReadonlyArray<AdGroupCroAnnotation>;
  isSelected: boolean;
  onSelect: (canonicalAdGroupKey: string) => void;
}) {
  const handlePointerDown = (): void => {
    onSelect(bundle.canonicalAdGroupKey);
  };

  return (
    <button
      type="button"
      onPointerDown={handlePointerDown}
      aria-pressed={isSelected}
      className={clsx(
        "flex w-full cursor-pointer flex-col gap-1 rounded-md border px-3 py-2 text-left transition-colors",
        {
          "border-border bg-accent text-accent-foreground": isSelected,
          "border-transparent hover:bg-muted/60": !isSelected,
        },
      )}
    >
      <span className="text-sm font-medium leading-snug">
        {bundle.adGroupName}
      </span>
      <CroAnnotationPills annotations={croAnnotations} />
      <AdGroupMonthSummaryStats totals={bundle.monthTotals} />
    </button>
  );
}

function CroContextPanel({
  annotations,
  onOpenCroSummary,
}: {
  annotations: ReadonlyArray<AdGroupCroAnnotation>;
  onOpenCroSummary: () => void;
}) {
  if (annotations.length === 0) return null;

  return (
    <div className="border-b border-border bg-muted/30 px-4 py-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase text-muted-foreground">
            CRO context
          </p>
          <div className="mt-2 flex flex-col gap-2">
            {annotations.map((annotation: AdGroupCroAnnotation) => {
              const winnerDate: string | null = formatWinnerDate(annotation);
              return (
                <div
                  key={`${annotation.testId}-${annotation.memberId}`}
                  className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm"
                >
                  <span className="font-medium">{annotation.testName}</span>
                  <span className="text-muted-foreground">
                    {formatCroRole(annotation.memberRole)} ·{" "}
                    {formatCroStatus(annotation.testStatus)}
                  </span>
                  {annotation.isWinner ? (
                    <span className="inline-flex w-fit items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-xs font-medium text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/20 dark:text-amber-100">
                      <Trophy className="size-3" aria-hidden />
                      Winner
                    </span>
                  ) : null}
                  {winnerDate !== null ? (
                    <span className="text-xs text-muted-foreground">
                      {winnerDate}
                    </span>
                  ) : null}
                </div>
              );
            })}
          </div>
          {annotations.some(
            (annotation: AdGroupCroAnnotation): boolean =>
              annotation.memberRole === "variant",
          ) ? (
            <p className="mt-2 text-xs text-muted-foreground">
              Variant revenue includes BRB from Amazon Attribution; spend stays
              on the control URL mapping.
            </p>
          ) : null}
        </div>
        <button
          type="button"
          onMouseDown={onOpenCroSummary}
          className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border bg-background px-2.5 py-1.5 text-xs font-medium hover:bg-muted"
        >
          CRO summary
          <ArrowUpRight className="size-3.5" aria-hidden />
        </button>
      </div>
    </div>
  );
}

function AdGroupDetailPanel({
  tableId,
  bundle,
  croAnnotations,
  onOpenCroSummary,
  reportingWindow,
}: {
  tableId: string;
  bundle: AdGroupMonthBundle;
  croAnnotations: ReadonlyArray<AdGroupCroAnnotation>;
  onOpenCroSummary: () => void;
  reportingWindow: AdGroupMicrolevelSectionProps["reportingWindow"];
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border px-4 py-3">
        <h3 className="min-w-0 text-sm font-semibold leading-snug">
          {bundle.adGroupName}
        </h3>
        <AdGroupMonthSummaryStats totals={bundle.monthTotals} />
      </div>
      <CroContextPanel
        annotations={croAnnotations}
        onOpenCroSummary={onOpenCroSummary}
      />
      <div className="border-b border-border p-4">
        <AdGroupTrendChart
          rows={bundle.dailyRows}
          since={reportingWindow.since}
          until={reportingWindow.until}
        />
      </div>
      <AdGroupDailyTable tableId={tableId} bundle={bundle} />
    </div>
  );
}

function AdGroupDetailEmpty() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center text-sm text-muted-foreground">
      <p>Select an ad group to view its daily breakdown.</p>
    </div>
  );
}

function AdGroupSection({
  table,
  rows,
  croAdGroupAnnotations,
  activeAdGroupParam,
  shouldSyncAdGroupParam,
  onSelectAdGroup,
  onOpenCroSummary,
  reportingWindow,
}: {
  table: FunnelTable;
  rows: ReadonlyArray<FunnelAdGroupRow>;
  croAdGroupAnnotations: AdGroupMicrolevelSectionProps["croAdGroupAnnotations"];
  activeAdGroupParam: string | null;
  shouldSyncAdGroupParam: boolean;
  onSelectAdGroup: (adGroupName: string) => void;
  onOpenCroSummary: () => void;
  reportingWindow: AdGroupMicrolevelSectionProps["reportingWindow"];
}) {
  const bundles: ReadonlyArray<AdGroupMonthBundle> = React.useMemo(
    () => bundleAdGroupsByMonth(rows),
    [rows],
  );
  const tableTotals: FunnelAdGroupMetrics | null = React.useMemo(
    () => summarizeAdGroupMetrics(rows),
    [rows],
  );
  const activeCanonicalAdGroupKey: string | null = React.useMemo(():
    string | null => {
    if (bundles.length === 0) return null;
    if (
      activeAdGroupParam !== null &&
      bundles.some(
        (bundle: AdGroupMonthBundle) =>
          bundle.canonicalAdGroupKey === activeAdGroupParam,
      )
    ) {
      return activeAdGroupParam;
    }
    const first: AdGroupMonthBundle | undefined = bundles[0];
    return first !== undefined ? first.canonicalAdGroupKey : null;
  }, [bundles, activeAdGroupParam]);

  const selectedBundle: AdGroupMonthBundle | null = React.useMemo(
    () => findAdGroupBundle(bundles, activeCanonicalAdGroupKey),
    [bundles, activeCanonicalAdGroupKey],
  );
  const selectedCroAnnotations: ReadonlyArray<AdGroupCroAnnotation> =
    React.useMemo(() => {
      if (selectedBundle === null) return [];
      return lookupCroAnnotations(
        croAdGroupAnnotations,
        selectedBundle.canonicalAdGroupKey,
      );
    }, [croAdGroupAnnotations, selectedBundle]);

  React.useEffect(() => {
    if (!shouldSyncAdGroupParam) return;
    if (activeCanonicalAdGroupKey === null) return;
    if (activeCanonicalAdGroupKey === activeAdGroupParam) return;
    onSelectAdGroup(activeCanonicalAdGroupKey);
  }, [
    activeCanonicalAdGroupKey,
    activeAdGroupParam,
    onSelectAdGroup,
    shouldSyncAdGroupParam,
  ]);

  const handleSelectAdGroup = (canonicalAdGroupKey: string): void => {
    onSelectAdGroup(canonicalAdGroupKey);
  };

  return (
    <section className="flex min-h-[34rem] flex-col gap-3">
      <div>
        <h2 className="font-heading text-lg font-semibold tracking-tight">
          {table.label}
        </h2>
        <p className="text-xs text-muted-foreground">
          {fmtInt(bundles.length)} ad group{bundles.length === 1 ? "" : "s"} ·
          select one for daily metrics
        </p>
      </div>
      {bundles.length === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          No ad-group data for this table in the selected month.
        </p>
      ) : (
        <div className="grid min-h-[30rem] grid-cols-1 gap-4 lg:grid-cols-[minmax(14rem,20rem)_minmax(0,1fr)]">
          <nav
            aria-label={`${table.label} ad groups`}
            className="flex max-h-[24rem] flex-col gap-1 overflow-auto rounded-lg border border-border bg-card p-2 lg:max-h-[38rem]"
          >
            {bundles.map((bundle: AdGroupMonthBundle) => (
              <AdGroupListItem
                key={`${table.id}-${bundle.canonicalAdGroupKey}`}
                bundle={bundle}
                croAnnotations={lookupCroAnnotations(
                  croAdGroupAnnotations,
                  bundle.canonicalAdGroupKey,
                )}
                isSelected={
                  bundle.canonicalAdGroupKey === activeCanonicalAdGroupKey
                }
                onSelect={handleSelectAdGroup}
              />
            ))}
          </nav>
          <div className="flex min-h-[22rem] flex-col overflow-hidden rounded-lg border border-border bg-card lg:min-h-0">
            {selectedBundle !== null ? (
              <AdGroupDetailPanel
                tableId={table.id}
                bundle={selectedBundle}
                croAnnotations={selectedCroAnnotations}
                onOpenCroSummary={onOpenCroSummary}
                reportingWindow={reportingWindow}
              />
            ) : (
              <AdGroupDetailEmpty />
            )}
          </div>
        </div>
      )}
      {tableTotals !== null ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-sm font-semibold">
          <span>Table total</span>
          <AdGroupMonthSummaryStats totals={tableTotals} />
        </div>
      ) : null}
    </section>
  );
}

export function AdGroupMicrolevelSection({
  reportingWindow,
  activeTable,
  activeAdGroupParam,
  shouldSyncAdGroupParam,
  rowsByTable,
  croAdGroupAnnotations,
  onSelectAdGroup,
  onOpenCroSummary,
}: AdGroupMicrolevelSectionProps) {
  const rows: ReadonlyArray<FunnelAdGroupRow> =
    rowsByTable[activeTable.id] ?? [];

  if (rows.length === 0) {
    return (
      <section
        aria-label="No ad group data"
        className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed py-20 text-muted-foreground"
      >
        <p className="text-sm">
          No ad-group data for {activeTable.label} in {reportingWindow.label} (
          {reportingWindow.since} to {reportingWindow.until}).
        </p>
      </section>
    );
  }

  return (
    <AdGroupSection
      table={activeTable}
      rows={rows}
      croAdGroupAnnotations={croAdGroupAnnotations}
      activeAdGroupParam={activeAdGroupParam}
      shouldSyncAdGroupParam={shouldSyncAdGroupParam}
      onSelectAdGroup={onSelectAdGroup}
      onOpenCroSummary={onOpenCroSummary}
      reportingWindow={reportingWindow}
    />
  );
}
