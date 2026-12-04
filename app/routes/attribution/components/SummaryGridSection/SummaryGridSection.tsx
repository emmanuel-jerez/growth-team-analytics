import { SplitGrid } from "~/components/SplitGrid/SplitGrid";
import { WideGrid } from "~/components/WideGrid/WideGrid";
import type { WideGridColumnGroup } from "~/components/WideGrid/WideGrid.types";
import { MetricSummaryGrid } from "~/components/MetricSummaryGrid/MetricSummaryGrid";
import { isDashboardPlatformVisible } from "~/lib/attribution/attribution-funnel";
import { fmtCurrency, fmtRatio } from "../../../attribution.grid";
import {
  META_USA_AD_SPEND_LABEL,
  META_USA_EFFICIENCY_LABEL,
  META_USA_SPEND_SCOPE_NOTICE,
} from "../../../attribution.metrics";
import type {
  AttributionMonthKpis,
  AttributionReportingWindowDisplay,
  AttributionSummaryGridPayload,
  SummaryGridLayout,
} from "../../../attribution.types";
import { FunnelTemperatureBreakdownSection } from "../FunnelTemperatureBreakdownSection/FunnelTemperatureBreakdownSection";
import { AttributionTrendChart } from "../AttributionTrendChart/AttributionTrendChart";
import { SummaryLayoutSelector } from "../SummaryLayoutSelector/SummaryLayoutSelector";
import type { SummaryGridSectionProps } from "./SummaryGridSection.types";

function formatCroTestCount(
  croTests: AttributionMonthKpis["croTests"],
): string {
  if (croTests.total === 0) return "None";
  if (croTests.completed === 0) return `${croTests.active} active`;
  if (croTests.active === 0) return `${croTests.completed} completed`;
  return `${croTests.active} active, ${croTests.completed} completed`;
}

function KpiTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-h-[4.25rem] min-w-0 rounded-lg border border-border bg-card px-3 py-2">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-1 truncate text-lg font-semibold tabular-nums">
        {value}
      </dd>
    </div>
  );
}

function TikTokRevenueKpiTile({
  isVisible,
  value,
}: {
  isVisible: boolean;
  value: string;
}) {
  if (!isVisible) return null;

  return <KpiTile label="TikTok revenue with BRB" value={value} />;
}

function MonthKpiTiles({ monthKpis }: { monthKpis: AttributionMonthKpis }) {
  const isTikTokVisible: boolean = isDashboardPlatformVisible("TIKTOK");

  return (
    <MetricSummaryGrid
      as="dl"
      metricCount={isTikTokVisible ? 6 : 5}
      className="min-h-[13.25rem] gap-2 sm:min-h-[4.25rem]"
    >
      <KpiTile
        label="Amazon revenue"
        value={fmtCurrency(monthKpis.totalAmazonRevenue)}
      />
      <KpiTile
        label={META_USA_AD_SPEND_LABEL}
        value={fmtCurrency(monthKpis.totalAdSpend)}
      />
      <KpiTile
        label={META_USA_EFFICIENCY_LABEL}
        value={fmtRatio(monthKpis.mer)}
      />
      <KpiTile
        label="Meta revenue with BRB"
        value={fmtCurrency(monthKpis.metaRevenueWithBrb)}
      />
      <TikTokRevenueKpiTile
        isVisible={isTikTokVisible}
        value={fmtCurrency(monthKpis.tiktokRevenueWithBrb)}
      />
      <KpiTile
        label="CRO tests"
        value={formatCroTestCount(monthKpis.croTests)}
      />
    </MetricSummaryGrid>
  );
}

function SpendScopeNotice({ isVisible }: { isVisible: boolean }) {
  if (!isVisible) return null;

  return (
    <p className="rounded-lg border border-border bg-muted/35 px-3 py-2 text-xs text-muted-foreground">
      <span className="font-medium text-foreground">Metric scope: </span>
      {META_USA_SPEND_SCOPE_NOTICE}
    </p>
  );
}

function DataNotesStrip({
  pendingRows,
  noteRows,
}: {
  pendingRows: number;
  noteRows: number;
}) {
  if (pendingRows === 0 && noteRows === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border bg-muted/35 px-3 py-2 text-xs text-muted-foreground">
      {pendingRows > 0 ? (
        <span className="font-medium text-foreground">
          {pendingRows} pending day{pendingRows === 1 ? "" : "s"}
        </span>
      ) : null}
      {noteRows > 0 ? (
        <span>
          {noteRows} day{noteRows === 1 ? "" : "s"} with notes
        </span>
      ) : null}
    </div>
  );
}

function EmptyDataState({
  reportingWindow,
}: {
  reportingWindow: AttributionReportingWindowDisplay;
}) {
  return (
    <section
      aria-label="No data"
      className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed py-20 text-muted-foreground"
    >
      <p className="text-sm">
        No data for {reportingWindow.label} ({reportingWindow.since} to{" "}
        {reportingWindow.until}).
      </p>
    </section>
  );
}

function EmptySelectionState() {
  return (
    <section
      aria-label="No tables selected"
      className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed py-20 text-muted-foreground"
    >
      <p className="text-sm">
        No tables selected. Click a chip above or "All" to show data.
      </p>
    </section>
  );
}

function DailyPerformanceHeading({
  reportingWindow,
  dayCount,
  layout,
  onLayoutChange,
}: {
  reportingWindow: AttributionReportingWindowDisplay;
  dayCount: number;
  layout: SummaryGridLayout;
  onLayoutChange: (layout: SummaryGridLayout) => void;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
      <div className="flex flex-col gap-1">
        <h2 className="font-heading text-lg font-semibold tracking-tight">
          Daily Performance
        </h2>
        <p className="text-xs text-muted-foreground">
          {reportingWindow.label} · {dayCount} day{dayCount === 1 ? "" : "s"}
        </p>
      </div>
      <SummaryLayoutSelector layout={layout} onSelect={onLayoutChange} />
    </div>
  );
}

function DailyPerformanceTables({
  reportingWindow,
  summaryGrid,
  visibleGroups,
  layout,
}: {
  reportingWindow: AttributionReportingWindowDisplay;
  summaryGrid: AttributionSummaryGridPayload;
  visibleGroups: ReadonlyArray<WideGridColumnGroup>;
  layout: SummaryGridLayout;
}) {
  if (summaryGrid.dayCount === 0) {
    return <EmptyDataState reportingWindow={reportingWindow} />;
  }
  if (visibleGroups.length === 0) return <EmptySelectionState />;
  if (layout === "split") {
    return (
      <SplitGrid
        groups={visibleGroups}
        rows={summaryGrid.rows}
        totals={summaryGrid.totals}
      />
    );
  }
  return (
    <WideGrid
      groups={visibleGroups}
      rows={summaryGrid.rows}
      totals={summaryGrid.totals}
    />
  );
}

export function SummaryGridSection({
  reportingWindow,
  monthKpis,
  trendPoints,
  summaryGrid,
  temperatureBreakdown,
  hasCroDisclosure,
  visibleGroups,
  layout,
  onLayoutChange,
}: SummaryGridSectionProps) {
  return (
    <section
      className="flex min-h-[36rem] flex-col gap-4"
      aria-label="Daily performance"
    >
      {monthKpis !== null ? <MonthKpiTiles monthKpis={monthKpis} /> : null}
      <SpendScopeNotice isVisible={monthKpis !== null} />
      <AttributionTrendChart
        points={trendPoints}
        reportingWindow={reportingWindow}
      />
      <FunnelTemperatureBreakdownSection
        buckets={temperatureBreakdown}
        hasCroDisclosure={hasCroDisclosure}
        reportingWindow={reportingWindow}
      />
      <DataNotesStrip
        pendingRows={summaryGrid.pendingDayCount}
        noteRows={summaryGrid.noteDayCount}
      />
      <DailyPerformanceHeading
        reportingWindow={reportingWindow}
        dayCount={summaryGrid.dayCount}
        layout={layout}
        onLayoutChange={onLayoutChange}
      />
      <DailyPerformanceTables
        reportingWindow={reportingWindow}
        summaryGrid={summaryGrid}
        visibleGroups={visibleGroups}
        layout={layout}
      />
    </section>
  );
}
