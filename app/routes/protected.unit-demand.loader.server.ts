import { getAuth } from "@clerk/react-router/server";
import { and, asc, eq, gte, inArray, lte } from "drizzle-orm";

import { isAdminSchemaReadinessError } from "~/lib/admin/route-helpers";
import { db } from "~/lib/db";
import { dailyUnitSales, products, salesChannels } from "~/lib/db/schema";
import { resolveUnitDemandMutationAccess } from "~/lib/unit-demand/mutation-access.server";
import { createDailyUnitDemandForecastDao } from "~/lib/unit-demand/forecasts.server";
import type {
  DailyUnitDemandForecastDraft,
  UnitDemandActualRow,
} from "~/lib/unit-demand/forecasts.types";
import {
  timeServerStep,
  type ServerTimingEntry,
} from "~/lib/routing/server-timing.server";
import type { Route } from "./+types/protected.unit-demand";
import {
  buildUnitDemandDashboardRows,
  resolveUnitDemandDashboardScope,
  summarizeUnitDemandRows,
  UNIT_DEMAND_PRODUCT_OPTIONS,
  UNIT_DEMAND_SALES_CHANNEL,
} from "./protected.unit-demand.model";
import type {
  UnitDemandDashboardLoaderData,
  UnitDemandProductSlug,
} from "./protected.unit-demand.types";

const UNIT_DEMAND_SCHEMA_WARNING =
  "The unit demand dashboard database schema is not ready. Run `pnpm db:migrate` and `pnpm db:seed` against this environment before viewing or editing forecasts.";

interface UnitDemandDashboardLoaderOptions {
  timings: ServerTimingEntry[];
  today?: Date;
  dependencies?: UnitDemandDashboardLoaderDependencies;
}

export interface UnitDemandForecastQuery {
  fromDate: string;
  toDate: string;
  productSlugs: ReadonlyArray<UnitDemandProductSlug>;
  salesChannelSlug: "amazon";
}

export interface UnitDemandActualQuery {
  fromDate: string;
  toDate: string;
  productSlugs: ReadonlyArray<UnitDemandProductSlug>;
  salesChannelSlug: "amazon";
}

export interface UnitDemandLookupQuery {
  productSlugs: ReadonlyArray<UnitDemandProductSlug>;
  salesChannelSlug: "amazon";
}

export interface UnitDemandDashboardLoaderDependencies {
  loadAuth(args: Route.LoaderArgs): Promise<unknown>;
  hasRequiredLookups(query: UnitDemandLookupQuery): Promise<boolean>;
  listForecasts(
    query: UnitDemandForecastQuery,
  ): Promise<ReadonlyArray<DailyUnitDemandForecastDraft>>;
  listActuals(
    query: UnitDemandActualQuery,
  ): Promise<ReadonlyArray<UnitDemandActualRow>>;
}

export async function loadUnitDemandDashboardData(
  args: Route.LoaderArgs,
  options: UnitDemandDashboardLoaderOptions,
): Promise<UnitDemandDashboardLoaderData> {
  const dependencies =
    options.dependencies ?? createUnitDemandDashboardLoaderDependencies();
  const today = options.today ?? new Date();
  const url = new URL(args.request.url);
  const scope = resolveUnitDemandDashboardScope(url.searchParams, today);

  const auth = await timeServerStep(
    options.timings,
    "unit-demand-auth",
    "Unit demand auth",
    dependencies.loadAuth(args),
  );

  let forecasts: ReadonlyArray<DailyUnitDemandForecastDraft>;
  let actuals: ReadonlyArray<UnitDemandActualRow>;
  let hasRequiredLookups: boolean;
  let schemaWarning: string | null = null;

  try {
    [hasRequiredLookups, forecasts, actuals] = await Promise.all([
      timeServerStep(
        options.timings,
        "unit-demand-lookups",
        "Unit demand lookup readiness",
        dependencies.hasRequiredLookups({
          productSlugs: scope.productSlugs,
          salesChannelSlug: UNIT_DEMAND_SALES_CHANNEL.slug,
        }),
      ),
      timeServerStep(
        options.timings,
        "unit-demand-forecasts",
        "Unit demand forecasts",
        dependencies.listForecasts({
          fromDate: scope.fromDate,
          toDate: scope.toDate,
          productSlugs: scope.productSlugs,
          salesChannelSlug: UNIT_DEMAND_SALES_CHANNEL.slug,
        }),
      ),
      timeServerStep(
        options.timings,
        "unit-demand-actuals",
        "Unit demand actuals",
        dependencies.listActuals({
          fromDate: scope.fromDate,
          toDate: scope.toDate,
          productSlugs: scope.productSlugs,
          salesChannelSlug: UNIT_DEMAND_SALES_CHANNEL.slug,
        }),
      ),
    ]);
  } catch (error: unknown) {
    if (!isUnitDemandSchemaReadinessError(error)) throw error;
    forecasts = [];
    actuals = [];
    hasRequiredLookups = false;
    schemaWarning = UNIT_DEMAND_SCHEMA_WARNING;
  }

  if (!hasRequiredLookups) {
    schemaWarning = UNIT_DEMAND_SCHEMA_WARNING;
  }

  const rows = buildUnitDemandDashboardRows({
    dates: scope.dates,
    productOptions: scope.productOptions,
    forecasts,
    actuals,
  });
  const mutationAccess = resolveUnitDemandMutationAccess(auth);
  const canMutate = schemaWarning === null && mutationAccess.canMutate;

  return {
    filters: scope.filters,
    months: scope.months,
    products: UNIT_DEMAND_PRODUCT_OPTIONS,
    salesChannel: UNIT_DEMAND_SALES_CHANNEL,
    rows,
    summary: summarizeUnitDemandRows(rows),
    canMutate,
    schemaWarning,
  };
}

function createUnitDemandDashboardLoaderDependencies(): UnitDemandDashboardLoaderDependencies {
  return {
    async loadAuth(args) {
      return getAuth(args);
    },
    async hasRequiredLookups(query) {
      if (query.productSlugs.length === 0) return false;
      const [productRows, salesChannelRows] = await Promise.all([
        db
          .select({ slug: products.slug })
          .from(products)
          .where(inArray(products.slug, [...query.productSlugs])),
        db
          .select({ slug: salesChannels.slug })
          .from(salesChannels)
          .where(eq(salesChannels.slug, query.salesChannelSlug))
          .limit(1),
      ]);

      return (
        productRows.length === query.productSlugs.length &&
        salesChannelRows.length === 1
      );
    },
    async listForecasts(query) {
      return createDailyUnitDemandForecastDao(db).listForecasts(query);
    },
    async listActuals(query) {
      if (query.productSlugs.length === 0) return [];
      return db
        .select({
          date: dailyUnitSales.date,
          productSlug: dailyUnitSales.productSlug,
          salesChannelSlug: dailyUnitSales.salesChannelSlug,
          unitsSold: dailyUnitSales.unitsSold,
        })
        .from(dailyUnitSales)
        .where(
          and(
            gte(dailyUnitSales.date, query.fromDate),
            lte(dailyUnitSales.date, query.toDate),
            inArray(dailyUnitSales.productSlug, [...query.productSlugs]),
            eq(dailyUnitSales.salesChannelSlug, query.salesChannelSlug),
          ),
        )
        .orderBy(asc(dailyUnitSales.date), asc(dailyUnitSales.productSlug));
    },
  };
}

function isUnitDemandSchemaReadinessError(error: unknown): boolean {
  return isAdminSchemaReadinessError(error, [
    "daily_unit_sales",
    "daily_unit_demand_forecasts",
    "products",
    "sales_channels",
  ]);
}
