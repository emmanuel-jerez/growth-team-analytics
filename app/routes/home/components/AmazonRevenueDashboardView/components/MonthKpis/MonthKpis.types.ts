import type { AmazonRevenueSummary } from "../../../../../home.types";

export interface MonthKpisProps {
  summary: AmazonRevenueSummary;
}

export interface KpiCardProps {
  label: string;
  value: string;
  helper: string;
  icon: React.ReactNode;
}
