import { getAuth } from "@clerk/react-router/server";

import { actorFromAdminAuth } from "~/lib/admin/audit-actor.server";
import { isAdminSchemaReadinessError } from "~/lib/admin/route-helpers";
import { readFormString as readString } from "~/lib/admin/route-actions";
import { isTrustedAdminMutationOrigin } from "~/lib/admin/route-actions";
import { db } from "~/lib/db";
import { parseUnitDemandForecastCsv } from "~/lib/unit-demand/forecast-csv";
import { resolveUnitDemandMutationAccess } from "~/lib/unit-demand/mutation-access.server";
import {
  createDailyUnitDemandForecastDao,
  upsertDailyUnitDemandForecast,
  upsertDailyUnitDemandForecasts,
} from "~/lib/unit-demand/forecasts.server";
import type {
  DailyUnitDemandForecastDraft,
  DailyUnitDemandForecastMutationResult,
} from "~/lib/unit-demand/forecasts.types";

import type { UnitDemandForecastActionData } from "./protected.unit-demand.types";

const UNIT_DEMAND_SCHEMA_WARNING =
  "The unit demand forecast database schema is not ready. Run `pnpm db:migrate` and `pnpm db:seed` against this environment before editing forecasts.";
const ISO_DATE_PATTERN: RegExp = /^\d{4}-\d{2}-\d{2}$/;
const UNIT_DEMAND_FORECAST_START_DATE = "2026-01-01";
const UNIT_DEMAND_FORECAST_END_DATE = "2026-12-31";
const MAX_BULK_FORECAST_DAYS = 366;
const MAX_FORECAST_CSV_BYTES = 1_000_000;

type UnitDemandForecastActionArgs = Parameters<typeof getAuth>[0] & {
  request: Request;
};

export async function runUnitDemandForecastAction(
  args: UnitDemandForecastActionArgs,
): Promise<UnitDemandForecastActionData> {
  if (!isTrustedAdminMutationOrigin(args.request)) {
    return {
      status: "unauthorized",
      message: "Request origin could not be verified.",
    };
  }

  const auth = await getAuth(args);
  const mutationAccess = resolveUnitDemandMutationAccess(auth);

  if (!mutationAccess.canMutate) {
    return {
      status: "unauthorized",
      message:
        mutationAccess.denialMessage ??
        "Your account cannot change unit demand forecasts.",
    };
  }

  const actor = await actorFromAdminAuth(args, auth);
  if (actor === null) {
    return {
      status: "unauthorized",
      message: "A signed-in Clerk user is required.",
    };
  }

  const formData = await args.request.formData();
  const intent = readString(formData, "intent");
  if (intent === "csv-import-forecasts") {
    return runCsvForecastAction(formData, actor);
  }
  if (intent === "bulk-upsert-forecast") {
    return runBulkForecastAction(formData, actor);
  }

  if (intent !== "upsert-forecast") {
    return {
      status: "not_found",
      message: "Unknown unit demand forecast action.",
    };
  }

  const draft = draftFromFormData(formData);
  if (draft === null) {
    return {
      status: "invalid",
      errors: ["The submitted form was incomplete."],
      draft: null,
    };
  }

  try {
    return mutationToActionData(
      await upsertDailyUnitDemandForecast(
        createDailyUnitDemandForecastDao(db),
        {
          draft,
          actor,
        },
      ),
      draft,
    );
  } catch (error: unknown) {
    if (!isSchemaReadinessError(error)) throw error;
    return {
      status: "invalid",
      errors: [UNIT_DEMAND_SCHEMA_WARNING],
      draft,
    };
  }
}

async function runCsvForecastAction(
  formData: FormData,
  actor: {
    clerkUserId: string;
    email: string | null;
  },
): Promise<UnitDemandForecastActionData> {
  const upload = formData.get("forecastCsv");
  if (!(upload instanceof File) || upload.size === 0) {
    return {
      status: "invalid",
      errors: ["Choose a non-empty CSV file to upload."],
      draft: null,
    };
  }
  if (!upload.name.toLowerCase().endsWith(".csv")) {
    return {
      status: "invalid",
      errors: ["Choose a file with a .csv extension."],
      draft: null,
    };
  }
  if (upload.size > MAX_FORECAST_CSV_BYTES) {
    return {
      status: "invalid",
      errors: ["Forecast CSV files cannot exceed 1 MB."],
      draft: null,
    };
  }

  let contents: string;
  try {
    contents = await upload.text();
  } catch {
    return {
      status: "invalid",
      errors: ["The uploaded CSV file could not be read."],
      draft: null,
    };
  }

  const parsed = parseUnitDemandForecastCsv(contents);
  if (parsed.status === "invalid") {
    return {
      status: "invalid",
      errors: parsed.errors,
      draft: null,
    };
  }

  const drafts = parsed.rows.map((row) => row.draft);
  try {
    const result = await upsertDailyUnitDemandForecasts(
      createDailyUnitDemandForecastDao(db),
      {
        drafts,
        actor,
        rowLabels: parsed.rows.map((row) => `CSV row ${row.lineNumber}`),
      },
    );
    if (result.status === "invalid") {
      return {
        status: "invalid",
        errors: limitCsvErrors(result.errors),
        draft: drafts[0] ?? null,
      };
    }

    return {
      status: "success",
      message: `${result.forecasts.length} forecast rows imported.`,
      forecast: result.forecasts.at(-1) ?? null,
      savedCount: result.forecasts.length,
      importResult: {
        fileName: upload.name,
        savedCount: result.forecasts.length,
      },
    };
  } catch (error: unknown) {
    if (!isSchemaReadinessError(error)) throw error;
    return {
      status: "invalid",
      errors: [UNIT_DEMAND_SCHEMA_WARNING],
      draft: drafts[0] ?? null,
    };
  }
}

function limitCsvErrors(errors: readonly string[]): string[] {
  const maximumErrors = 20;
  if (errors.length <= maximumErrors) return [...errors];
  return [
    ...errors.slice(0, maximumErrors),
    `${errors.length - maximumErrors} additional CSV errors were omitted.`,
  ];
}

async function runBulkForecastAction(
  formData: FormData,
  actor: {
    clerkUserId: string;
    email: string | null;
  },
): Promise<UnitDemandForecastActionData> {
  const draftResult = rangeDraftsFromFormData(formData);
  if (draftResult.status === "invalid") {
    return {
      status: "invalid",
      errors: draftResult.errors,
      draft: null,
    };
  }

  const drafts = draftResult.drafts;
  const dao = createDailyUnitDemandForecastDao(db);
  try {
    const result = await upsertDailyUnitDemandForecasts(dao, {
      drafts,
      actor,
    });
    if (result.status === "invalid") {
      return {
        status: "invalid",
        errors: result.errors,
        draft: drafts[0] ?? null,
      };
    }
    const latestForecast = result.forecasts.at(-1) ?? null;
    return {
      status: "success",
      message: `${result.forecasts.length} forecast days saved.`,
      forecast: latestForecast,
      savedCount: result.forecasts.length,
    };
  } catch (error: unknown) {
    if (!isSchemaReadinessError(error)) throw error;
    return {
      status: "invalid",
      errors: [UNIT_DEMAND_SCHEMA_WARNING],
      draft: drafts[0] ?? null,
    };
  }
}

function isSchemaReadinessError(error: unknown): boolean {
  return isAdminSchemaReadinessError(error, [
    "daily_unit_demand_forecasts",
    "products",
    "sales_channels",
  ]);
}

function draftFromFormData(
  formData: FormData,
): DailyUnitDemandForecastDraft | null {
  const date = readString(formData, "date");
  const productSlug = readString(formData, "productSlug");
  const salesChannelSlug = readString(formData, "salesChannelSlug");
  const forecastedUnits = readForecastedUnits(formData);

  if (
    date === null ||
    productSlug === null ||
    salesChannelSlug === null ||
    forecastedUnits === null
  ) {
    return null;
  }

  return {
    date,
    productSlug,
    salesChannelSlug,
    forecastedUnits,
  };
}

function rangeDraftsFromFormData(formData: FormData):
  | { status: "valid"; drafts: DailyUnitDemandForecastDraft[] }
  | {
      status: "invalid";
      errors: string[];
    } {
  const fromDate = readString(formData, "fromDate");
  const toDate = readString(formData, "toDate");
  const productSlug = readString(formData, "productSlug");
  const salesChannelSlug = readString(formData, "salesChannelSlug");
  const forecastedUnits = readForecastedUnits(formData);

  if (
    fromDate === null ||
    toDate === null ||
    productSlug === null ||
    salesChannelSlug === null ||
    forecastedUnits === null
  ) {
    return {
      status: "invalid",
      errors: ["The submitted bulk forecast range was incomplete."],
    };
  }

  const rangeErrors = validateBulkForecastRange(fromDate, toDate);
  if (rangeErrors.length > 0) {
    return { status: "invalid", errors: rangeErrors };
  }

  const drafts: DailyUnitDemandForecastDraft[] = [];
  let current = fromDate;
  while (current <= toDate) {
    drafts.push({
      date: current,
      productSlug,
      salesChannelSlug,
      forecastedUnits,
    });
    current = addDaysIso(current, 1);
  }

  return { status: "valid", drafts };
}

function readForecastedUnits(formData: FormData): number | null {
  const value = readString(formData, "forecastedUnits");
  if (value === null || value.trim().length === 0) return null;
  const numericValue = Number(value);
  return Number.isSafeInteger(numericValue) ? numericValue : null;
}

function mutationToActionData(
  result: DailyUnitDemandForecastMutationResult,
  draft: DailyUnitDemandForecastDraft,
): UnitDemandForecastActionData {
  if (result.status === "success") {
    return {
      status: "success",
      message: "Forecast saved.",
      forecast: result.forecast,
      savedCount: 1,
    };
  }
  return {
    status: "invalid",
    errors: result.errors,
    draft,
  };
}

function addDaysIso(date: string, days: number): string {
  const parsed = new Date(`${date}T00:00:00.000Z`);
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}

function isValidIsoDate(date: string): boolean {
  if (!ISO_DATE_PATTERN.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) return false;
  return parsed.toISOString().slice(0, 10) === date;
}

function validateBulkForecastRange(fromDate: string, toDate: string): string[] {
  const errors: string[] = [];
  if (!isValidIsoDate(fromDate) || !isValidIsoDate(toDate)) {
    errors.push("Bulk forecast dates must be valid ISO dates.");
    return errors;
  }
  if (fromDate > toDate) {
    errors.push("Bulk forecast start date must be on or before end date.");
    return errors;
  }
  if (
    fromDate < UNIT_DEMAND_FORECAST_START_DATE ||
    toDate > UNIT_DEMAND_FORECAST_END_DATE
  ) {
    errors.push(
      `Bulk forecast dates must be between ${UNIT_DEMAND_FORECAST_START_DATE} and ${UNIT_DEMAND_FORECAST_END_DATE}.`,
    );
    return errors;
  }
  if (dayCountInclusive(fromDate, toDate) > MAX_BULK_FORECAST_DAYS) {
    errors.push(
      `Bulk forecast range cannot exceed ${MAX_BULK_FORECAST_DAYS} days.`,
    );
  }
  return errors;
}

function dayCountInclusive(fromDate: string, toDate: string): number {
  const fromTime = new Date(`${fromDate}T00:00:00.000Z`).getTime();
  const toTime = new Date(`${toDate}T00:00:00.000Z`).getTime();
  return Math.floor((toTime - fromTime) / 86_400_000) + 1;
}
