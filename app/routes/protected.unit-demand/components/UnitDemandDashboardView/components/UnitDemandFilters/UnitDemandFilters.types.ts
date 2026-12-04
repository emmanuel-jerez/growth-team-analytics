import type {
  UnitDemandFilters,
  UnitDemandMonthOption,
  UnitDemandProductOption,
} from "../../../../../protected.unit-demand.types";

export interface UnitDemandFiltersProps {
  filters: UnitDemandFilters;
  months: ReadonlyArray<UnitDemandMonthOption>;
  products: ReadonlyArray<UnitDemandProductOption>;
}
