import type { UnitDemandDashboardRow } from "../../../../../protected.unit-demand.types";

export interface UnitDemandTableProps {
  canMutate: boolean;
  rows: ReadonlyArray<UnitDemandDashboardRow>;
}
