import type {
  AttributionReportingRange,
  AttributionReportingScope,
} from "../../../attribution.types";
import type { MonthDescriptor } from "~/lib/months/months";

export interface AttributionDateRangeSelection {
  range: AttributionReportingRange;
  month: string;
  from: string;
  to: string;
}

export interface AttributionDateRangeSelectorProps {
  months: ReadonlyArray<MonthDescriptor>;
  activeMonthYm: string;
  reportingScope: AttributionReportingScope;
  onApply: (selection: AttributionDateRangeSelection) => void;
}
