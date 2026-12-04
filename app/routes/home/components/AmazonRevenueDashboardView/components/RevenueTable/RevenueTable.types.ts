import type {
  AmazonDailyRevenueRow,
  AmazonRevenueSummary,
  RevenueSortDirection,
} from "../../../../../home.types";

export interface PendingBadgeProps {
  isVisible: boolean;
}

export interface RevenueTableProps {
  rows: ReadonlyArray<AmazonDailyRevenueRow>;
  summary: AmazonRevenueSummary;
}

export interface SortIndicatorProps {
  direction: RevenueSortDirection;
}
