import type {
  AttributionLevel,
  FunnelAdGroupRow,
  FunnelDayCell,
  FunnelTemperatureBucket,
} from "~/lib/attribution/attribution-funnel.types";
import type {
  CroSplitTestAdGroupAnnotationsByKey,
  CroSplitTestReport,
} from "~/lib/attribution/cro-split-test-reporting.types";
import type { WideGridRow } from "~/components/WideGrid/WideGrid.types";
import type { AttributionPlatform } from "~/lib/ingest/attribution-campaign-parser.types";
import type { MonthDescriptor } from "~/lib/months/months.types";

export interface AttributionLoaderData {
  months: ReadonlyArray<MonthDescriptor>;
  activeMonth: MonthDescriptor;
  activeMonthYm: string;
  reportingScope: AttributionReportingScope;
  level: AttributionLevel;
  activeAdGroupTableId: string;
  monthKpis: AttributionMonthKpis | null;
  trendPoints: ReadonlyArray<AttributionTrendPoint>;
  summaryGrid: AttributionSummaryGridPayload;
  temperatureBreakdown: ReadonlyArray<FunnelTemperatureBucket>;
  funnelAdGroupsByTable: Readonly<
    Record<string, ReadonlyArray<FunnelAdGroupRow>>
  >;
  croSplitTestReports: ReadonlyArray<CroSplitTestReport>;
  croAdGroupAnnotations: CroSplitTestAdGroupAnnotationsByKey;
  lastUpdatedLabel: string | null;
}

export type AttributionReportingRange = "month" | "custom";

export interface AttributionReportingScope {
  range: AttributionReportingRange;
  since: string;
  until: string;
}

export interface AttributionReportingWindowDisplay {
  label: string;
  since: string;
  until: string;
}

/**
 * How the Daily Performance tables are laid out. `combined` appends every
 * selected table's columns onto one wide grid; `split` renders each selected
 * table on its own so its columns can be sorted without reordering the others.
 */
export type SummaryGridLayout = "combined" | "split";

export interface AttributionSummaryGridPayload {
  rows: ReadonlyArray<WideGridRow>;
  totals: WideGridRow | null;
  dayCount: number;
  pendingDayCount: number;
  noteDayCount: number;
}

/**
 * Per-platform funnel data, keyed by date (YYYY-MM-DD) -> product
 * slug -> metrics. This is an internal server-side shape used to derive
 * display-ready grid payloads before loader serialization.
 */
export type FunnelByPlatform = Readonly<
  Record<
    AttributionPlatform,
    Readonly<Record<string, Readonly<Record<string, FunnelDayCell>>>>
  >
>;

export type ProductRevenueByDate = Readonly<
  Record<string, Readonly<Record<string, number>>>
>;

export interface DailySummaryGridRow {
  date: string;
  dayOfWeek: string;
  isWeekend: boolean;
  isPending: boolean;
  totalAdSpend: number | null;
  totalAmazonRevenue: number | null;
  asinDiffVsOverall: number | null;
  mer: number | null;
  contributionMargin: number | null;
  notes: string | null;
}

export interface AttributionMonthCroTestKpis {
  active: number;
  completed: number;
  total: number;
}

export interface AttributionMonthKpis {
  totalAmazonRevenue: number | null;
  totalAdSpend: number | null;
  mer: number | null;
  metaRevenueWithBrb: number;
  tiktokRevenueWithBrb: number;
  croTests: AttributionMonthCroTestKpis;
}

export interface AttributionTrendPoint {
  date: string;
  isPending: boolean;
  totalAmazonRevenue: number | null;
  totalAdSpend: number | null;
  attributionRevenueWithBrb: number | null;
  metaAttributionRevenueWithBrb: number | null;
  tiktokAttributionRevenueWithBrb: number | null;
  mer: number | null;
  attributionRoas: number | null;
}
