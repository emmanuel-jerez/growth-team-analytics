import type { AttributionReportingWindowDisplay } from "../../../attribution.types";

export interface AttributionHeaderProps {
  reportingWindow: AttributionReportingWindowDisplay;
  lastUpdatedLabel: string | null;
}
