import type { CroSplitTestReport } from "~/lib/attribution/cro-split-test-reporting.types";
import type { AttributionReportingWindowDisplay } from "../../../attribution.types";

export interface CroSplitTestSummarySectionProps {
  reportingWindow: AttributionReportingWindowDisplay;
  reports: ReadonlyArray<CroSplitTestReport>;
}
