import type { MonthData, MonthDescriptor } from "../../../../../home.types";

export interface EmptyMonthProps {
  month: MonthDescriptor;
}

export interface MonthPanelProps {
  data: MonthData;
}

export interface PendingLegendProps {
  pendingDaysCount: number;
}
