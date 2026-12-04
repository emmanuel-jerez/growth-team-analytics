import type {
  UnitDemandFilters,
  UnitDemandMonthOption,
  UnitDemandProductOption,
  UnitDemandSalesChannelOption,
} from "../../../../../protected.unit-demand.types";

export interface UnitDemandBulkEditorProps {
  canMutate: boolean;
  filters: UnitDemandFilters;
  months: ReadonlyArray<UnitDemandMonthOption>;
  products: ReadonlyArray<UnitDemandProductOption>;
  salesChannel: UnitDemandSalesChannelOption;
}
