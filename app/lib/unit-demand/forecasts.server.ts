import { and, asc, eq, gte, inArray, lte, sql } from "drizzle-orm";

import type { Database } from "../db";
import type { DailyUnitDemandForecast } from "../db/db.types";
import {
  dailyUnitDemandForecasts,
  products,
  salesChannels,
} from "../db/schema";
import type {
  DailyUnitDemandForecastBulkInput,
  DailyUnitDemandForecastBulkMutationResult,
  DailyUnitDemandForecastDao,
  DailyUnitDemandForecastDraft,
  DailyUnitDemandForecastMutationResult,
  UnitDemandForecastActor,
} from "./forecasts.types";
import { isUnitDemandExcludedProductSlug } from "./products";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const UNIT_DEMAND_FORECAST_START_DATE = "2026-01-01";
const UNIT_DEMAND_FORECAST_END_DATE = "2026-12-31";
const POSTGRES_INTEGER_MAX = 2_147_483_647;
const UNIT_DEMAND_SALES_CHANNEL = "amazon";

export async function upsertDailyUnitDemandForecast(
  dao: DailyUnitDemandForecastDao,
  input: {
    draft: DailyUnitDemandForecastDraft;
    actor: UnitDemandForecastActor;
  },
): Promise<DailyUnitDemandForecastMutationResult> {
  const validation = await validateDailyForecastDraft(dao, input.draft);
  if (validation.status === "invalid") return validation;

  return {
    status: "success",
    forecast: await dao.upsertForecast(validation.draft, input.actor),
  };
}

export async function upsertDailyUnitDemandForecasts(
  dao: DailyUnitDemandForecastDao,
  input: DailyUnitDemandForecastBulkInput,
): Promise<DailyUnitDemandForecastBulkMutationResult> {
  const validDrafts: DailyUnitDemandForecastDraft[] = [];
  const lookupCache = new Map<string, boolean>();
  const errors: string[] = [];

  for (const [index, draft] of input.drafts.entries()) {
    const validation = await validateDailyForecastDraft(
      dao,
      draft,
      lookupCache,
    );
    if (validation.status === "invalid") {
      const rowLabel = input.rowLabels?.[index];
      if (rowLabel === undefined) return validation;
      errors.push(...validation.errors.map((error) => `${rowLabel}: ${error}`));
      continue;
    }
    validDrafts.push(validation.draft);
  }

  if (errors.length > 0) return { status: "invalid", errors };
  return {
    status: "success",
    forecasts: await dao.upsertForecasts(validDrafts, input.actor),
  };
}

export function createDailyUnitDemandForecastDao(
  db: Database,
): DailyUnitDemandForecastDao {
  return {
    async upsertForecast(draft, actor) {
      const [forecast] = await db
        .insert(dailyUnitDemandForecasts)
        .values({
          ...draft,
          updatedByClerkUserId: actor.clerkUserId,
          updatedByEmail: actor.email,
        })
        .onConflictDoUpdate({
          target: [
            dailyUnitDemandForecasts.date,
            dailyUnitDemandForecasts.productSlug,
            dailyUnitDemandForecasts.salesChannelSlug,
          ],
          set: {
            forecastedUnits: sql`excluded.forecasted_units`,
            updatedAt: sql`now()`,
            updatedByClerkUserId: actor.clerkUserId,
            updatedByEmail: actor.email,
          },
        })
        .returning();

      return requireDailyForecast(forecast);
    },

    async upsertForecasts(drafts, actor) {
      if (drafts.length === 0) return [];
      return db
        .insert(dailyUnitDemandForecasts)
        .values(
          drafts.map((draft) => ({
            ...draft,
            updatedByClerkUserId: actor.clerkUserId,
            updatedByEmail: actor.email,
          })),
        )
        .onConflictDoUpdate({
          target: [
            dailyUnitDemandForecasts.date,
            dailyUnitDemandForecasts.productSlug,
            dailyUnitDemandForecasts.salesChannelSlug,
          ],
          set: {
            forecastedUnits: sql`excluded.forecasted_units`,
            updatedAt: sql`now()`,
            updatedByClerkUserId: actor.clerkUserId,
            updatedByEmail: actor.email,
          },
        })
        .returning();
    },

    async hasLookups(input) {
      return hasForecastLookups(db, input);
    },

    async listForecasts(input) {
      if (input.productSlugs.length === 0) return [];
      return db
        .select()
        .from(dailyUnitDemandForecasts)
        .where(
          and(
            gte(dailyUnitDemandForecasts.date, input.fromDate),
            lte(dailyUnitDemandForecasts.date, input.toDate),
            inArray(dailyUnitDemandForecasts.productSlug, input.productSlugs),
            eq(
              dailyUnitDemandForecasts.salesChannelSlug,
              input.salesChannelSlug,
            ),
          ),
        )
        .orderBy(
          asc(dailyUnitDemandForecasts.date),
          asc(dailyUnitDemandForecasts.productSlug),
        );
    },
  };
}

async function validateDailyForecastDraft(
  dao: DailyUnitDemandForecastDao,
  draft: DailyUnitDemandForecastDraft,
  lookupCache?: Map<string, boolean>,
): Promise<
  | { status: "valid"; draft: DailyUnitDemandForecastDraft }
  | { status: "invalid"; errors: string[] }
> {
  const errors: string[] = [];
  const normalizedDraft = {
    date: draft.date.trim(),
    productSlug: draft.productSlug.trim(),
    salesChannelSlug: draft.salesChannelSlug.trim(),
    forecastedUnits: draft.forecastedUnits,
  };

  if (!isValidIsoDate(normalizedDraft.date)) {
    errors.push("Forecast date must be a valid ISO date.");
  } else if (!isSupportedForecastDate(normalizedDraft.date)) {
    errors.push(
      `Forecast date must be between ${UNIT_DEMAND_FORECAST_START_DATE} and ${UNIT_DEMAND_FORECAST_END_DATE}.`,
    );
  }

  addCommonForecastDraftErrors(errors, normalizedDraft);
  await addLookupErrors(dao, errors, normalizedDraft, lookupCache);

  if (errors.length > 0) return { status: "invalid", errors };
  return { status: "valid", draft: normalizedDraft };
}

function addCommonForecastDraftErrors(
  errors: string[],
  draft: {
    productSlug: string;
    salesChannelSlug: string;
    forecastedUnits: number;
  },
): void {
  if (draft.productSlug.length === 0) {
    errors.push("Product is required.");
  } else if (isUnitDemandExcludedProductSlug(draft.productSlug)) {
    errors.push("Product must be a sellable Unit Demand product.");
  }
  if (draft.salesChannelSlug.length === 0) {
    errors.push("Sales channel is required.");
  }
  if (
    draft.salesChannelSlug.length > 0 &&
    draft.salesChannelSlug !== UNIT_DEMAND_SALES_CHANNEL
  ) {
    errors.push("Sales channel must be Amazon.");
  }
  if (
    !Number.isSafeInteger(draft.forecastedUnits) ||
    draft.forecastedUnits < 0 ||
    draft.forecastedUnits > POSTGRES_INTEGER_MAX
  ) {
    errors.push(
      `Forecasted units must be a non-negative integer no greater than ${POSTGRES_INTEGER_MAX}.`,
    );
  }
}

async function addLookupErrors(
  dao: Pick<DailyUnitDemandForecastDao, "hasLookups">,
  errors: string[],
  draft: {
    productSlug: string;
    salesChannelSlug: string;
  },
  lookupCache?: Map<string, boolean>,
): Promise<void> {
  if (errors.length > 0) return;
  const lookupKey = `${draft.productSlug}\u0000${draft.salesChannelSlug}`;
  let hasLookups = lookupCache?.get(lookupKey);
  if (hasLookups === undefined) {
    hasLookups = await dao.hasLookups({
      productSlug: draft.productSlug,
      salesChannelSlug: draft.salesChannelSlug,
    });
    lookupCache?.set(lookupKey, hasLookups);
  }
  if (!hasLookups) {
    errors.push("Product and sales channel must be seeded lookup rows.");
  }
}

async function hasForecastLookups(
  db: Database,
  input: {
    productSlug: string;
    salesChannelSlug: string;
  },
): Promise<boolean> {
  const [productRows, salesChannelRows] = await Promise.all([
    db
      .select({ slug: products.slug })
      .from(products)
      .where(eq(products.slug, input.productSlug))
      .limit(1),
    db
      .select({ slug: salesChannels.slug })
      .from(salesChannels)
      .where(eq(salesChannels.slug, input.salesChannelSlug))
      .limit(1),
  ]);

  return productRows.length === 1 && salesChannelRows.length === 1;
}

function isValidIsoDate(date: string): boolean {
  if (!DATE_PATTERN.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) return false;
  return parsed.toISOString().slice(0, 10) === date;
}

function isSupportedForecastDate(date: string): boolean {
  return (
    date >= UNIT_DEMAND_FORECAST_START_DATE &&
    date <= UNIT_DEMAND_FORECAST_END_DATE
  );
}

function requireDailyForecast(
  forecast: DailyUnitDemandForecast | undefined,
): DailyUnitDemandForecast {
  if (forecast === undefined) {
    throw new Error("Daily unit-demand forecast write did not return a row.");
  }
  return forecast;
}
