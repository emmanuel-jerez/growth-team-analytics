import type { DailyUnitDemandForecast } from "~/lib/db/db.types";
import type { DailyUnitDemandForecastDraft } from "~/lib/unit-demand/forecasts.types";

export type UnitDemandProductSlug = string;
export type UnitDemandProductFilter = "all" | UnitDemandProductSlug;
export type UnitDemandDateRangeFilter = "all" | "month" | "custom";

export interface UnitDemandProductOption {
  value: UnitDemandProductSlug;
  label: string;
}

export interface UnitDemandSalesChannelOption {
  slug: "amazon";
  label: string;
}

export interface UnitDemandMonthOption {
  value: string;
  label: string;
  since: string;
  until: string;
}

export interface UnitDemandFilters {
  range: UnitDemandDateRangeFilter;
  month: string;
  fromDate: string;
  toDate: string;
  product: UnitDemandProductFilter;
}

export interface UnitDemandDashboardRow {
  date: string;
  dateLabel: string;
  weekdayLabel: string;
  productSlug: UnitDemandProductSlug;
  productLabel: string;
  salesChannelSlug: "amazon";
  salesChannelLabel: string;
  forecastedUnits: number | null;
  actualUnitsSold: number;
  hasActualUnitsSold: boolean;
  varianceUnits: number | null;
  hasForecast: boolean;
}

export interface UnitDemandDashboardSummary {
  dateCount: number;
  productCount: number;
  rowCount: number;
  forecastedUnits: number;
  actualUnitsSold: number;
  varianceUnits: number;
  missingForecastCount: number;
}

export interface UnitDemandDashboardLoaderData {
  filters: UnitDemandFilters;
  months: ReadonlyArray<UnitDemandMonthOption>;
  products: ReadonlyArray<UnitDemandProductOption>;
  salesChannel: UnitDemandSalesChannelOption;
  rows: ReadonlyArray<UnitDemandDashboardRow>;
  summary: UnitDemandDashboardSummary;
  canMutate: boolean;
  schemaWarning: string | null;
}

export type UnitDemandForecastActionData =
  | {
      status: "success";
      message: string;
      forecast: DailyUnitDemandForecast | null;
      savedCount: number;
      importResult?: {
        fileName: string;
        savedCount: number;
      };
    }
  | {
      status: "unauthorized";
      message: string;
    }
  | {
      status: "invalid";
      errors: string[];
      draft: DailyUnitDemandForecastDraft | null;
    }
  | {
      status: "not_found";
      message: string;
    };
