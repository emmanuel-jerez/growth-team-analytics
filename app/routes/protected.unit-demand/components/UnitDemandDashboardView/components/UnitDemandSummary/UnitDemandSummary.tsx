import { MetricSummaryGrid } from "~/components/MetricSummaryGrid/MetricSummaryGrid";
import type { UnitDemandSummaryProps } from "./UnitDemandSummary.types";

const UNIT_FORMATTER: Intl.NumberFormat = new Intl.NumberFormat("en-US");

export function UnitDemandSummary({ summary }: UnitDemandSummaryProps) {
  return (
    <MetricSummaryGrid as="dl" metricCount={5} className="mb-6">
      <SummaryMetric
        label="Forecasted"
        value={formatUnits(summary.forecastedUnits)}
      />
      <SummaryMetric
        label="Actual"
        value={formatUnits(summary.actualUnitsSold)}
      />
      <SummaryMetric
        label="Variance"
        value={formatSignedUnits(summary.varianceUnits)}
      />
      <SummaryMetric
        label="Missing forecasts"
        value={formatUnits(summary.missingForecastCount)}
      />
      <SummaryMetric
        label="Scope"
        value={`${summary.dateCount}d · ${summary.productCount}p`}
      />
    </MetricSummaryGrid>
  );
}

function SummaryMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-md border border-border bg-card px-4 py-3">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-1 font-heading text-2xl font-semibold tabular-nums">
        {value}
      </dd>
    </div>
  );
}

function formatUnits(value: number): string {
  return UNIT_FORMATTER.format(value);
}

function formatSignedUnits(value: number): string {
  if (value > 0) return `+${UNIT_FORMATTER.format(value)}`;
  return UNIT_FORMATTER.format(value);
}
