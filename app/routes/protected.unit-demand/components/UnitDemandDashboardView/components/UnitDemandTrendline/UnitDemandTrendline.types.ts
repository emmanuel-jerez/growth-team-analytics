import type { UnitDemandDashboardRow } from "../../../../../protected.unit-demand.types";

export interface UnitDemandTrendlineProps {
  rows: ReadonlyArray<UnitDemandDashboardRow>;
}

export interface UnitDemandTrendlinePoint {
  date: string;
  dateLabel: string;
  actualUnitsSold: number | null;
  forecastedUnits: number | null;
  actualRowCount: number;
  missingActualCount: number;
  missingForecastCount: number;
}
