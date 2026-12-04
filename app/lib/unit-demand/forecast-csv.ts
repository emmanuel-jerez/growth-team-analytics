import type { DailyUnitDemandForecastDraft } from "./forecasts.types";
import { UNIT_DEMAND_PRODUCT_ROWS } from "./products";

const MAX_CSV_ROWS = 1_000;
const MAX_REPORTED_ERRORS = 20;
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const US_DATE_PATTERN = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;
const PRODUCT_SLUG_BY_NORMALIZED_INPUT: ReadonlyMap<string, string> =
  buildProductSlugByNormalizedInput();

type ForecastCsvField =
  "date" | "productSlug" | "salesChannelSlug" | "forecastedUnits";

interface ParsedCsvRow {
  cells: string[];
  lineNumber: number;
}

export interface ForecastCsvDraft {
  draft: DailyUnitDemandForecastDraft;
  lineNumber: number;
}

export type ForecastCsvParseResult =
  | {
      status: "success";
      rows: ForecastCsvDraft[];
    }
  | {
      status: "invalid";
      errors: string[];
    };

const HEADER_ALIASES: Readonly<Record<string, ForecastCsvField>> = {
  date: "date",
  "forecast date": "date",
  product: "productSlug",
  "product slug": "productSlug",
  channel: "salesChannelSlug",
  "sales channel": "salesChannelSlug",
  "sales channel slug": "salesChannelSlug",
  forecast: "forecastedUnits",
  units: "forecastedUnits",
  "forecasted units": "forecastedUnits",
};

export function parseUnitDemandForecastCsv(
  contents: string,
): ForecastCsvParseResult {
  const parsed = parseCsv(contents);
  if (parsed.status === "invalid") return parsed;

  const nonBlankRows = parsed.rows.filter((row) => !isBlankRow(row.cells));
  const headerRow = nonBlankRows[0];
  if (headerRow === undefined) {
    return invalidResult(["The CSV file is empty."]);
  }

  const headerResult = resolveHeaders(headerRow);
  if (headerResult.status === "invalid") return headerResult;

  const dataRows = nonBlankRows.slice(1);
  if (dataRows.length === 0) {
    return invalidResult(["The CSV file does not contain any forecast rows."]);
  }
  if (dataRows.length > MAX_CSV_ROWS) {
    return invalidResult([
      `CSV uploads cannot exceed ${MAX_CSV_ROWS.toLocaleString("en-US")} forecast rows.`,
    ]);
  }

  const errors: string[] = [];
  const rows: ForecastCsvDraft[] = [];
  const firstLineByKey = new Map<string, number>();

  for (const row of dataRows) {
    const rowResult = draftFromRow(row, headerResult.fieldIndexes);
    if (rowResult.status === "invalid") {
      errors.push(...rowResult.errors);
      continue;
    }

    const key = forecastKey(rowResult.row.draft);
    const firstLine = firstLineByKey.get(key);
    if (firstLine !== undefined) {
      errors.push(
        `CSV row ${row.lineNumber}: duplicates the forecast key from row ${firstLine}.`,
      );
      continue;
    }

    firstLineByKey.set(key, row.lineNumber);
    rows.push(rowResult.row);
  }

  if (errors.length > 0) return invalidResult(errors);
  return { status: "success", rows };
}

function parseCsv(
  contents: string,
):
  | { status: "success"; rows: ParsedCsvRow[] }
  | { status: "invalid"; errors: string[] } {
  const rows: ParsedCsvRow[] = [];
  let cells: string[] = [];
  let cell = "";
  let lineNumber = 1;
  let rowStartLine = 1;
  let isQuoted = false;
  let quoteWasClosed = false;

  function finishCell(): void {
    cells.push(cell);
    cell = "";
    quoteWasClosed = false;
  }

  function finishRow(): void {
    finishCell();
    rows.push({ cells, lineNumber: rowStartLine });
    cells = [];
    rowStartLine = lineNumber + 1;
  }

  for (let index = 0; index < contents.length; index += 1) {
    const character = contents[index];
    if (character === undefined) continue;

    if (isQuoted) {
      if (character !== '"') {
        cell += character;
        if (character === "\n") lineNumber += 1;
        continue;
      }

      if (contents[index + 1] === '"') {
        cell += '"';
        index += 1;
        continue;
      }

      isQuoted = false;
      quoteWasClosed = true;
      continue;
    }

    if (
      quoteWasClosed &&
      character !== "," &&
      character !== "\r" &&
      character !== "\n"
    ) {
      return invalidResult([
        `CSV row ${rowStartLine}: unexpected text after a closing quote.`,
      ]);
    }

    if (character === '"') {
      if (cell.length > 0) {
        return invalidResult([
          `CSV row ${rowStartLine}: a quoted value must start at the beginning of a cell.`,
        ]);
      }
      isQuoted = true;
      continue;
    }

    if (character === ",") {
      finishCell();
      continue;
    }

    if (character === "\r" || character === "\n") {
      if (character === "\r" && contents[index + 1] === "\n") index += 1;
      finishRow();
      lineNumber += 1;
      continue;
    }

    cell += character;
  }

  if (isQuoted) {
    return invalidResult([
      `CSV row ${rowStartLine}: a quoted value is missing its closing quote.`,
    ]);
  }

  if (cell.length > 0 || cells.length > 0 || quoteWasClosed) {
    finishRow();
  }

  return { status: "success", rows };
}

function resolveHeaders(headerRow: ParsedCsvRow):
  | {
      status: "success";
      fieldIndexes: ReadonlyMap<ForecastCsvField, number>;
    }
  | { status: "invalid"; errors: string[] } {
  const fieldIndexes = new Map<ForecastCsvField, number>();
  const errors: string[] = [];

  headerRow.cells.forEach((rawHeader, index) => {
    const normalizedHeader = normalizeHeader(
      index === 0 ? rawHeader.replace(/^\uFEFF/, "") : rawHeader,
    );
    const field = HEADER_ALIASES[normalizedHeader];
    if (field === undefined) return;

    if (fieldIndexes.has(field)) {
      errors.push(
        `CSV row ${headerRow.lineNumber}: more than one column maps to ${fieldLabel(field)}.`,
      );
      return;
    }
    fieldIndexes.set(field, index);
  });

  for (const requiredField of [
    "date",
    "productSlug",
    "forecastedUnits",
  ] satisfies ForecastCsvField[]) {
    if (!fieldIndexes.has(requiredField)) {
      errors.push(
        `CSV header is missing ${fieldLabel(requiredField)}. Download the template for the supported columns.`,
      );
    }
  }

  if (errors.length > 0) return invalidResult(errors);
  return { status: "success", fieldIndexes };
}

function draftFromRow(
  row: ParsedCsvRow,
  fieldIndexes: ReadonlyMap<ForecastCsvField, number>,
):
  | { status: "success"; row: ForecastCsvDraft }
  | { status: "invalid"; errors: string[] } {
  const dateValue = readCell(row.cells, fieldIndexes.get("date"));
  const productValue = readCell(row.cells, fieldIndexes.get("productSlug"));
  const channelValue = readCell(
    row.cells,
    fieldIndexes.get("salesChannelSlug"),
  );
  const unitsValue = readCell(row.cells, fieldIndexes.get("forecastedUnits"));
  const errors: string[] = [];

  const date = normalizeDate(dateValue);
  if (date === null) {
    errors.push(
      `CSV row ${row.lineNumber}: Date must be a valid YYYY-MM-DD or M/D/YYYY value.`,
    );
  }

  const productSlug = normalizeProductSlug(productValue);
  if (productSlug.length === 0) {
    errors.push(`CSV row ${row.lineNumber}: Product is required.`);
  }

  const salesChannelSlug =
    channelValue.length === 0 ? "amazon" : normalizeSlug(channelValue);
  const forecastedUnits = Number(unitsValue);
  if (unitsValue.length === 0 || !Number.isSafeInteger(forecastedUnits)) {
    errors.push(
      `CSV row ${row.lineNumber}: Forecasted Units must be a whole number.`,
    );
  }

  if (errors.length > 0 || date === null) return invalidResult(errors);
  return {
    status: "success",
    row: {
      lineNumber: row.lineNumber,
      draft: {
        date,
        productSlug,
        salesChannelSlug,
        forecastedUnits,
      },
    },
  };
}

function normalizeDate(value: string): string | null {
  const trimmed = value.trim();
  const isoMatch = ISO_DATE_PATTERN.exec(trimmed);
  if (isoMatch !== null) {
    return validCalendarDate(
      Number(isoMatch[1]),
      Number(isoMatch[2]),
      Number(isoMatch[3]),
    );
  }

  const usMatch = US_DATE_PATTERN.exec(trimmed);
  if (usMatch === null) return null;
  return validCalendarDate(
    Number(usMatch[3]),
    Number(usMatch[1]),
    Number(usMatch[2]),
  );
}

function validCalendarDate(
  year: number,
  month: number,
  day: number,
): string | null {
  const candidate = new Date(Date.UTC(year, month - 1, day));
  if (
    candidate.getUTCFullYear() !== year ||
    candidate.getUTCMonth() !== month - 1 ||
    candidate.getUTCDate() !== day
  ) {
    return null;
  }
  return candidate.toISOString().slice(0, 10);
}

function normalizeSlug(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

function normalizeProductSlug(value: string): string {
  const normalized = normalizeSlug(value);
  return PRODUCT_SLUG_BY_NORMALIZED_INPUT.get(normalized) ?? normalized;
}

function buildProductSlugByNormalizedInput(): ReadonlyMap<string, string> {
  const slugs = new Map<string, string>();
  for (const product of UNIT_DEMAND_PRODUCT_ROWS) {
    slugs.set(normalizeSlug(product.slug), product.slug);
    slugs.set(normalizeSlug(product.displayName), product.slug);
  }
  return slugs;
}

function normalizeHeader(value: string): string {
  return value.trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
}

function readCell(cells: readonly string[], index: number | undefined): string {
  if (index === undefined) return "";
  return cells[index]?.trim() ?? "";
}

function isBlankRow(cells: readonly string[]): boolean {
  return cells.every((cell) => cell.trim().length === 0);
}

function forecastKey(draft: DailyUnitDemandForecastDraft): string {
  return `${draft.date}\u0000${draft.productSlug}\u0000${draft.salesChannelSlug}`;
}

function fieldLabel(field: ForecastCsvField): string {
  switch (field) {
    case "date":
      return "Date";
    case "productSlug":
      return "Product";
    case "salesChannelSlug":
      return "Sales Channel";
    case "forecastedUnits":
      return "Forecasted Units";
  }
}

function invalidResult(errors: readonly string[]): {
  status: "invalid";
  errors: string[];
} {
  if (errors.length <= MAX_REPORTED_ERRORS) {
    return { status: "invalid", errors: [...errors] };
  }

  return {
    status: "invalid",
    errors: [
      ...errors.slice(0, MAX_REPORTED_ERRORS),
      `${errors.length - MAX_REPORTED_ERRORS} additional CSV errors were omitted.`,
    ],
  };
}
