import type {
  DailyUnitDemandForecastDraft,
  UnitDemandActualRow,
} from "~/lib/unit-demand/forecasts.types";
import { UNIT_DEMAND_PRODUCT_ROWS } from "~/lib/unit-demand/products";
import type {
  UnitDemandDashboardRow,
  UnitDemandDashboardSummary,
  UnitDemandDateRangeFilter,
  UnitDemandFilters,
  UnitDemandMonthOption,
  UnitDemandProductFilter,
  UnitDemandProductOption,
  UnitDemandProductSlug,
  UnitDemandSalesChannelOption,
} from "./protected.unit-demand.types";

const MONTH_PATTERN: RegExp = /^(\d{4})-(\d{2})$/;
const ISO_DATE_PATTERN: RegExp = /^\d{4}-\d{2}-\d{2}$/;
const UNIT_DEMAND_START_DATE = "2026-01-01";
const UNIT_DEMAND_END_DATE = "2026-12-31";
const MONTH_FORMATTER: Intl.DateTimeFormat = new Intl.DateTimeFormat("en-US", {
  month: "long",
  timeZone: "UTC",
  year: "numeric",
});
const DAY_FORMATTER: Intl.DateTimeFormat = new Intl.DateTimeFormat("en-US", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const WEEKDAY_FORMATTER: Intl.DateTimeFormat = new Intl.DateTimeFormat(
  "en-US",
  {
    timeZone: "UTC",
    weekday: "short",
  },
);

export const UNIT_DEMAND_PRODUCT_OPTIONS: ReadonlyArray<UnitDemandProductOption> =
  UNIT_DEMAND_PRODUCT_ROWS.map((product) => ({
    value: product.slug,
    label: product.displayName,
  }));

export const UNIT_DEMAND_SALES_CHANNEL: UnitDemandSalesChannelOption = {
  slug: "amazon",
  label: "Amazon",
};

const UNIT_DEMAND_PRODUCT_SLUGS: ReadonlySet<string> = new Set(
  UNIT_DEMAND_PRODUCT_OPTIONS.map((option) => option.value),
);
export interface UnitDemandDashboardScope {
  filters: UnitDemandFilters;
  months: ReadonlyArray<UnitDemandMonthOption>;
  productOptions: ReadonlyArray<UnitDemandProductOption>;
  productSlugs: ReadonlyArray<UnitDemandProductSlug>;
  dates: ReadonlyArray<string>;
  fromDate: string;
  toDate: string;
}

export function resolveUnitDemandDashboardScope(
  searchParams: URLSearchParams,
  today: Date,
): UnitDemandDashboardScope {
  const defaultMonth = monthValueFromDate(today);
  const requestedMonth = parseMonthValue(searchParams.get("month"));
  const month = requestedMonth ?? defaultMonth;
  const activeMonth = monthOptionFromValue(month);
  const months = buildUnitDemandMonthOptions();
  const product = decodeProductFilter(searchParams.get("product"));
  const productOptions = productOptionsForFilter(product);
  const range = decodeRangeFilter(searchParams.get("range"));
  const dateRange = resolveDateRange({
    range,
    activeMonth: activeMonth.option,
    fromDate: searchParams.get("from"),
    toDate: searchParams.get("to"),
  });

  return {
    filters: {
      range,
      month: activeMonth.option.value,
      fromDate: dateRange.fromDate,
      toDate: dateRange.toDate,
      product,
    },
    months,
    productOptions,
    productSlugs: productOptions.map((option) => option.value),
    dates: datesInRange(dateRange.fromDate, dateRange.toDate),
    fromDate: dateRange.fromDate,
    toDate: dateRange.toDate,
  };
}

export function buildUnitDemandDashboardRows(input: {
  dates: ReadonlyArray<string>;
  productOptions: ReadonlyArray<UnitDemandProductOption>;
  forecasts: ReadonlyArray<DailyUnitDemandForecastDraft>;
  actuals: ReadonlyArray<UnitDemandActualRow>;
}): UnitDemandDashboardRow[] {
  const forecastsByKey = new Map(
    input.forecasts.map((forecast) => [rowKey(forecast), forecast]),
  );
  const actualsByKey = new Map<string, number>();

  for (const actual of input.actuals) {
    const key = rowKey(actual);
    actualsByKey.set(key, (actualsByKey.get(key) ?? 0) + actual.unitsSold);
  }

  const rows: UnitDemandDashboardRow[] = [];

  for (const date of input.dates) {
    for (const product of input.productOptions) {
      const key = rowKey({
        date,
        productSlug: product.value,
        salesChannelSlug: UNIT_DEMAND_SALES_CHANNEL.slug,
      });
      const forecast = forecastsByKey.get(key);
      const hasActualUnitsSold = actualsByKey.has(key);
      const actualUnitsSold = actualsByKey.get(key) ?? 0;
      const forecastedUnits = forecast?.forecastedUnits ?? null;
      rows.push({
        date,
        dateLabel: formatDateLabel(date),
        weekdayLabel: formatWeekdayLabel(date),
        productSlug: product.value,
        productLabel: product.label,
        salesChannelSlug: UNIT_DEMAND_SALES_CHANNEL.slug,
        salesChannelLabel: UNIT_DEMAND_SALES_CHANNEL.label,
        forecastedUnits,
        actualUnitsSold,
        hasActualUnitsSold,
        varianceUnits:
          forecastedUnits === null ? null : actualUnitsSold - forecastedUnits,
        hasForecast: forecastedUnits !== null,
      });
    }
  }

  return rows;
}

export function summarizeUnitDemandRows(
  rows: ReadonlyArray<UnitDemandDashboardRow>,
): UnitDemandDashboardSummary {
  let forecastedUnits = 0;
  let actualUnitsSold = 0;
  let varianceUnits = 0;
  let missingForecastCount = 0;
  const dates: Set<string> = new Set();
  const products: Set<UnitDemandProductSlug> = new Set();

  for (const row of rows) {
    dates.add(row.date);
    products.add(row.productSlug);
    forecastedUnits += row.forecastedUnits ?? 0;
    actualUnitsSold += row.actualUnitsSold;
    varianceUnits += row.varianceUnits ?? 0;
    if (!row.hasForecast) missingForecastCount += 1;
  }

  return {
    dateCount: dates.size,
    productCount: products.size,
    rowCount: rows.length,
    forecastedUnits,
    actualUnitsSold,
    varianceUnits,
    missingForecastCount,
  };
}

export function productLabel(productSlug: UnitDemandProductSlug): string {
  return (
    UNIT_DEMAND_PRODUCT_OPTIONS.find((option) => option.value === productSlug)
      ?.label ?? productSlug
  );
}

function buildUnitDemandMonthOptions(): ReadonlyArray<UnitDemandMonthOption> {
  const months: UnitDemandMonthOption[] = [];
  for (let monthIndex = 0; monthIndex < 12; monthIndex += 1) {
    months.push(monthOption(2026, monthIndex));
  }
  return months;
}

function monthValueFromDate(date: Date): string {
  const month = date.getUTCFullYear() === 2026 ? date.getUTCMonth() + 1 : 1;
  return `2026-${pad2(month)}`;
}

function parseMonthValue(value: string | null): string | null {
  if (value === null) return null;
  const parsed = parseMonthParts(value);
  if (parsed === null || parsed.year !== 2026) return null;
  return `${parsed.year}-${pad2(parsed.month)}`;
}

function monthOptionFromValue(value: string): {
  option: UnitDemandMonthOption;
} {
  const parsed = parseMonthParts(value);
  if (parsed === null || parsed.year !== 2026) {
    return { option: monthOption(2026, 0) };
  }
  return {
    option: monthOption(parsed.year, parsed.month - 1),
  };
}

function parseMonthParts(
  value: string,
): { year: number; month: number } | null {
  const match = MONTH_PATTERN.exec(value);
  if (match === null) return null;
  const yearText = match[1];
  const monthText = match[2];
  if (yearText === undefined || monthText === undefined) return null;

  const year = Number.parseInt(yearText, 10);
  const month = Number.parseInt(monthText, 10);
  if (!Number.isSafeInteger(year) || !Number.isSafeInteger(month)) return null;
  if (month < 1 || month > 12) return null;
  return { year, month };
}

function monthOption(year: number, monthIndex: number): UnitDemandMonthOption {
  const date = new Date(Date.UTC(year, monthIndex, 1));
  const end = new Date(Date.UTC(year, monthIndex + 1, 0));
  return {
    value: `${year}-${pad2(monthIndex + 1)}`,
    label: MONTH_FORMATTER.format(date),
    since: isoDate(date),
    until: isoDate(end),
  };
}

function decodeProductFilter(value: string | null): UnitDemandProductFilter {
  if (value !== null && isUnitDemandProductSlug(value)) return value;
  return "all";
}

function productOptionsForFilter(
  filter: UnitDemandProductFilter,
): ReadonlyArray<UnitDemandProductOption> {
  if (filter === "all") return UNIT_DEMAND_PRODUCT_OPTIONS;
  return UNIT_DEMAND_PRODUCT_OPTIONS.filter(
    (option) => option.value === filter,
  );
}

function isUnitDemandProductSlug(
  value: string,
): value is UnitDemandProductSlug {
  return UNIT_DEMAND_PRODUCT_SLUGS.has(value);
}

function decodeRangeFilter(value: string | null): UnitDemandDateRangeFilter {
  if (value === "month" || value === "custom" || value === "all") return value;
  return "month";
}

function resolveDateRange(input: {
  range: UnitDemandDateRangeFilter;
  activeMonth: UnitDemandMonthOption;
  fromDate: string | null;
  toDate: string | null;
}): { fromDate: string; toDate: string } {
  if (input.range === "month") {
    return {
      fromDate: input.activeMonth.since,
      toDate: input.activeMonth.until,
    };
  }
  if (input.range === "custom") {
    const fromDate = parsePlanningDate(input.fromDate);
    const toDate = parsePlanningDate(input.toDate);
    if (fromDate !== null && toDate !== null && fromDate <= toDate) {
      return { fromDate, toDate };
    }
  }
  return {
    fromDate: UNIT_DEMAND_START_DATE,
    toDate: UNIT_DEMAND_END_DATE,
  };
}

function parsePlanningDate(value: string | null): string | null {
  if (value === null || !isValidIsoDate(value)) return null;
  if (value < UNIT_DEMAND_START_DATE || value > UNIT_DEMAND_END_DATE) {
    return null;
  }
  return value;
}

function datesInRange(fromDate: string, toDate: string): ReadonlyArray<string> {
  const dates: string[] = [];
  let current = fromDate;

  while (current <= toDate) {
    dates.push(current);
    current = addDaysIso(current, 1);
  }

  return dates;
}

function addDaysIso(date: string, days: number): string {
  const parsed = dateFromIso(date);
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return isoDate(parsed);
}

function dateFromIso(date: string): Date {
  if (!isValidIsoDate(date)) {
    throw new Error(`Expected ISO date, received "${date}".`);
  }
  return new Date(`${date}T00:00:00.000Z`);
}

function isValidIsoDate(date: string): boolean {
  if (!ISO_DATE_PATTERN.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) return false;
  return parsed.toISOString().slice(0, 10) === date;
}

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function formatDateLabel(date: string): string {
  return DAY_FORMATTER.format(dateFromIso(date));
}

function formatWeekdayLabel(date: string): string {
  return WEEKDAY_FORMATTER.format(dateFromIso(date));
}

function rowKey(input: {
  date: string;
  productSlug: string;
  salesChannelSlug: string;
}): string {
  return `${input.date}|${input.productSlug}|${input.salesChannelSlug}`;
}

function pad2(value: number): string {
  return value.toString().padStart(2, "0");
}
