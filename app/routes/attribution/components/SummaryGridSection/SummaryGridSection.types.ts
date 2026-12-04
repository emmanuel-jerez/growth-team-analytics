import type { WideGridColumnGroup } from "~/components/WideGrid/WideGrid.types";
import type {
  AttributionMonthKpis,
  AttributionReportingWindowDisplay,
  AttributionSummaryGridPayload,
  AttributionTrendPoint,
  SummaryGridLayout,
} from "../../../attribution.types";
import type { FunnelTemperatureBucket } from "~/lib/attribution/attribution-funnel.types";

export interface SummaryGridSectionProps {
  reportingWindow: AttributionReportingWindowDisplay;
  monthKpis: AttributionMonthKpis | null;
  trendPoints: ReadonlyArray<AttributionTrendPoint>;
  summaryGrid: AttributionSummaryGridPayload;
  temperatureBreakdown: ReadonlyArray<FunnelTemperatureBucket>;
  hasCroDisclosure: boolean;
  visibleGroups: ReadonlyArray<WideGridColumnGroup>;
  layout: SummaryGridLayout;
  onLayoutChange: (layout: SummaryGridLayout) => void;
}
