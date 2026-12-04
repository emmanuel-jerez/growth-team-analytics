import type { MonthDataYearGroup } from "../../../../../home.model";

export interface MonthTabsProps {
  monthGroups: ReadonlyArray<MonthDataYearGroup>;
}

export interface MonthBadgeProps {
  daysCount: number;
  isVisible?: boolean;
}
