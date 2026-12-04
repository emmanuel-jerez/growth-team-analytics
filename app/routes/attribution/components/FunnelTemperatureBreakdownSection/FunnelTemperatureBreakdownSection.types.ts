import type { FunnelTemperatureBucket } from "~/lib/attribution/attribution-funnel.types";
import type { AttributionReportingWindowDisplay } from "../../../attribution.types";

export interface FunnelTemperatureBreakdownSectionProps {
  buckets: ReadonlyArray<FunnelTemperatureBucket>;
  hasCroDisclosure: boolean;
  reportingWindow: AttributionReportingWindowDisplay;
}
