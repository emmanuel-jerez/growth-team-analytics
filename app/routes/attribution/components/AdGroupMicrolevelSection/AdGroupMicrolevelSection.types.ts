import type {
  CroSplitTestAdGroupAnnotationsByKey,
  CroSplitTestAdGroupAnnotation,
} from "~/lib/attribution/cro-split-test-reporting.types";
import type {
  FunnelAdGroupRow,
  FunnelTable,
} from "~/lib/attribution/attribution-funnel.types";
import type { AttributionReportingWindowDisplay } from "../../../attribution.types";

export type AdGroupCroAnnotation = CroSplitTestAdGroupAnnotation;

export interface AdGroupMicrolevelSectionProps {
  reportingWindow: AttributionReportingWindowDisplay;
  activeTable: FunnelTable;
  activeAdGroupParam: string | null;
  shouldSyncAdGroupParam: boolean;
  rowsByTable: Readonly<Record<string, ReadonlyArray<FunnelAdGroupRow>>>;
  croAdGroupAnnotations: CroSplitTestAdGroupAnnotationsByKey;
  onSelectAdGroup: (adGroupName: string) => void;
  onOpenCroSummary: () => void;
}
