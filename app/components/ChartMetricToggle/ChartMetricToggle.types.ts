export interface ChartMetricToggleOption {
  id: string;
  label: string;
  color: string;
}

export interface ChartMetricToggleProps {
  isVisible: boolean;
  metrics: ReadonlyArray<ChartMetricToggleOption>;
  selectedMetricIds: ReadonlySet<string>;
  onToggle: (metricId: string) => void;
}
