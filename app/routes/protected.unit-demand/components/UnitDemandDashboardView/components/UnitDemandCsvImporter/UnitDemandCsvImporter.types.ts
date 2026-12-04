import type { UnitDemandForecastActionData } from "../../../../../protected.unit-demand.types";

export interface UnitDemandCsvImporterProps {
  actionData: UnitDemandForecastActionData | undefined;
  canMutate: boolean;
}
