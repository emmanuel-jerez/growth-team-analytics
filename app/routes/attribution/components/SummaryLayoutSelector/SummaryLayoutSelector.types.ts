import type { SummaryGridLayout } from "../../../attribution.types";

export interface SummaryLayoutSelectorProps {
  layout: SummaryGridLayout;
  onSelect: (layout: SummaryGridLayout) => void;
}

export interface SummaryLayoutOption {
  id: SummaryGridLayout;
  label: string;
  title: string;
}
