import type { DailyUnitDemandForecast, DailyUnitSale } from "../db/db.types";

export interface UnitDemandForecastActor {
  clerkUserId: string;
  email: string | null;
}

export interface DailyUnitDemandForecastBulkInput {
  drafts: readonly DailyUnitDemandForecastDraft[];
  actor: UnitDemandForecastActor;
  rowLabels?: readonly string[];
}

export interface DailyUnitDemandForecastDraft {
  date: string;
  productSlug: string;
  salesChannelSlug: string;
  forecastedUnits: number;
}

export type DailyUnitDemandForecastMutationResult =
  | {
      status: "success";
      forecast: DailyUnitDemandForecast;
    }
  | {
      status: "invalid";
      errors: string[];
    };

export type DailyUnitDemandForecastBulkMutationResult =
  | {
      status: "success";
      forecasts: DailyUnitDemandForecast[];
    }
  | {
      status: "invalid";
      errors: string[];
    };

export interface DailyUnitDemandForecastDao {
  upsertForecast(
    draft: DailyUnitDemandForecastDraft,
    actor: UnitDemandForecastActor,
  ): Promise<DailyUnitDemandForecast>;
  upsertForecasts(
    drafts: readonly DailyUnitDemandForecastDraft[],
    actor: UnitDemandForecastActor,
  ): Promise<DailyUnitDemandForecast[]>;
  hasLookups(input: {
    productSlug: string;
    salesChannelSlug: string;
  }): Promise<boolean>;
  listForecasts(input: {
    fromDate: string;
    toDate: string;
    productSlugs: readonly string[];
    salesChannelSlug: string;
  }): Promise<DailyUnitDemandForecast[]>;
}

export interface UnitDemandActualRow {
  date: string;
  productSlug: string;
  salesChannelSlug: string;
  unitsSold: number;
}

export type UnitDemandActualSource = Pick<
  DailyUnitSale,
  "date" | "productSlug" | "salesChannelSlug" | "unitsSold"
>;
