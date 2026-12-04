import {
  ATTRIBUTION_PRODUCTS_CSV_CURRENCY,
  ATTRIBUTION_PRODUCTS_CSV_MARKETPLACE,
  ATTRIBUTION_PRODUCTS_CSV_TIMEZONE,
  type AttributionProductsCsvImportContext,
  type AttributionProductsCsvPerformanceRow,
  type TransformAttributionProductsCsvResult,
} from "./attribution-products-csv-import.types";

export const ATTRIBUTION_PRODUCTS_CSV_HEADERS: ReadonlyArray<string> = [
  "Date",
  "Product",
  "SKU/ASIN",
  "Total DPV",
  "Total ATC",
  "Total Purchases",
  "Total Product Sales",
];

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const ASIN_PATTERN = /^[A-Z0-9]{10}$/;
const INTEGER_PATTERN = /^(?:\d+|\d{1,3}(?:,\d{3})+)$/;
const CURRENCY_PATTERN = /^\$(\d{1,3}(?:,\d{3})*|\d+)(?:\.(\d{1,2}))?$/;
const MAX_NUMERIC_14_2_CENTS = 99_999_999_999_999n;

interface CsvRecord {
  fields: string[];
  lineNumber: number;
}

export function transformAttributionProductsCsv(
  text: string,
  context: AttributionProductsCsvImportContext,
): TransformAttributionProductsCsvResult {
  const records: CsvRecord[] = parseCsvRecords(text);
  const header: CsvRecord | undefined = records[0];
  if (header === undefined) {
    throw new Error("Attribution PRODUCTS CSV is empty.");
  }
  assertExpectedHeaders(header);

  const rowsByKey = new Map<string, AttributionProductsCsvPerformanceRow>();
  let duplicatesCollapsed = 0;
  for (const record of records.slice(1)) {
    if (isBlankRecord(record)) continue;
    const row = parseRecord(record, context);
    const key = `${row.date}\u0000${row.productAsin}`;
    const existing: AttributionProductsCsvPerformanceRow | undefined =
      rowsByKey.get(key);
    if (existing === undefined) {
      rowsByKey.set(key, row);
      continue;
    }
    if (!rowsEqual(existing, row)) {
      throw new Error(
        `Attribution PRODUCTS CSV line ${record.lineNumber} conflicts with a previous row for ${row.date} / ${row.productAsin}.`,
      );
    }
    duplicatesCollapsed += 1;
  }

  return {
    rows: [...rowsByKey.values()].sort(compareRows),
    duplicatesCollapsed,
  };
}

function parseCsvRecords(text: string): CsvRecord[] {
  const records: CsvRecord[] = [];
  let fields: string[] = [];
  let field = "";
  let lineNumber = 1;
  let recordLineNumber = 1;
  let inQuotes = false;
  let quotedFieldClosed = false;

  const finishField = (): void => {
    fields.push(field);
    field = "";
    quotedFieldClosed = false;
  };
  const finishRecord = (): void => {
    finishField();
    records.push({ fields, lineNumber: recordLineNumber });
    fields = [];
    recordLineNumber = lineNumber + 1;
  };

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === undefined) continue;

    if (inQuotes) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
          quotedFieldClosed = true;
        }
        continue;
      }
      field += character;
      if (character === "\n") lineNumber += 1;
      continue;
    }

    if (quotedFieldClosed) {
      if (character === ",") {
        finishField();
        continue;
      }
      if (character === "\r" || character === "\n") {
        if (character === "\r" && text[index + 1] === "\n") index += 1;
        finishRecord();
        lineNumber += 1;
        continue;
      }
      throw new Error(
        `Attribution PRODUCTS CSV line ${lineNumber} has text after a closing quote.`,
      );
    }

    if (character === '"') {
      if (field.length > 0) {
        throw new Error(
          `Attribution PRODUCTS CSV line ${lineNumber} has an unexpected quote.`,
        );
      }
      inQuotes = true;
      continue;
    }
    if (character === ",") {
      finishField();
      continue;
    }
    if (character === "\r" || character === "\n") {
      if (character === "\r" && text[index + 1] === "\n") index += 1;
      finishRecord();
      lineNumber += 1;
      continue;
    }
    field += character;
  }

  if (inQuotes) {
    throw new Error(
      `Attribution PRODUCTS CSV line ${recordLineNumber} has an unterminated quoted field.`,
    );
  }
  if (field.length > 0 || fields.length > 0 || quotedFieldClosed) {
    finishRecord();
  }
  return records;
}

function assertExpectedHeaders(record: CsvRecord): void {
  const actual = record.fields.map((value, index) =>
    index === 0 ? value.replace(/^\uFEFF/u, "") : value,
  );
  if (
    actual.length !== ATTRIBUTION_PRODUCTS_CSV_HEADERS.length ||
    actual.some(
      (value, index) => value !== ATTRIBUTION_PRODUCTS_CSV_HEADERS[index],
    )
  ) {
    throw new Error(
      `Attribution PRODUCTS CSV header must be exactly ${ATTRIBUTION_PRODUCTS_CSV_HEADERS.join(", ")}.`,
    );
  }
}

function isBlankRecord(record: CsvRecord): boolean {
  return record.fields.length === 1 && record.fields[0]?.trim() === "";
}

function parseRecord(
  record: CsvRecord,
  context: AttributionProductsCsvImportContext,
): AttributionProductsCsvPerformanceRow {
  if (record.fields.length !== ATTRIBUTION_PRODUCTS_CSV_HEADERS.length) {
    throw new Error(
      `Attribution PRODUCTS CSV line ${record.lineNumber} must contain ${ATTRIBUTION_PRODUCTS_CSV_HEADERS.length} columns.`,
    );
  }
  const [
    rawDate = "",
    rawProductName = "",
    rawAsin = "",
    rawDetailPageViews = "",
    rawAddToCarts = "",
    rawPurchases = "",
    rawSales = "",
  ] = record.fields;
  const productName = rawProductName.trim();
  if (productName === "") {
    throw new Error(
      `Attribution PRODUCTS CSV line ${record.lineNumber} is missing Product.`,
    );
  }
  const productAsin = rawAsin.trim().toUpperCase();
  if (!ASIN_PATTERN.test(productAsin)) {
    throw new Error(
      `Attribution PRODUCTS CSV line ${record.lineNumber} has an invalid SKU/ASIN.`,
    );
  }

  return {
    advertiserName: context.advertiserName,
    campaignId: context.campaignId,
    sourceFileName: context.sourceFileName,
    date: parseDate(rawDate, record.lineNumber),
    productAsin,
    productName,
    productSlug: null,
    detailPageViews: parseCount(
      rawDetailPageViews,
      "Total DPV",
      record.lineNumber,
    ),
    addToCarts: parseCount(rawAddToCarts, "Total ATC", record.lineNumber),
    purchases: parseCount(rawPurchases, "Total Purchases", record.lineNumber),
    unitsSold: null,
    totalProductSales: parseMoney(rawSales, record.lineNumber),
    marketplace: ATTRIBUTION_PRODUCTS_CSV_MARKETPLACE,
    currencyCode: ATTRIBUTION_PRODUCTS_CSV_CURRENCY,
    sourceTimezone: ATTRIBUTION_PRODUCTS_CSV_TIMEZONE,
  };
}

function parseDate(raw: string, lineNumber: number): string {
  const value = raw.trim();
  if (!DATE_PATTERN.test(value)) {
    throw new Error(
      `Attribution PRODUCTS CSV line ${lineNumber} has an invalid Date.`,
    );
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== value
  ) {
    throw new Error(
      `Attribution PRODUCTS CSV line ${lineNumber} has a non-calendar Date.`,
    );
  }
  return value;
}

function parseCount(raw: string, label: string, lineNumber: number): number {
  const value = raw.trim();
  if (!INTEGER_PATTERN.test(value)) {
    throw new Error(
      `Attribution PRODUCTS CSV line ${lineNumber} has an invalid ${label} value.`,
    );
  }
  const parsed = Number(value.replaceAll(",", ""));
  if (!Number.isSafeInteger(parsed)) {
    throw new Error(
      `Attribution PRODUCTS CSV line ${lineNumber} has a ${label} value outside JavaScript safe-integer bounds.`,
    );
  }
  return parsed;
}

function parseMoney(raw: string, lineNumber: number): string {
  const value = raw.trim();
  if (value === "-") return "0.00";
  const match = value.match(CURRENCY_PATTERN);
  const whole = match?.[1];
  if (whole === undefined) {
    throw new Error(
      `Attribution PRODUCTS CSV line ${lineNumber} has an invalid Total Product Sales value.`,
    );
  }
  const fraction = (match?.[2] ?? "").padEnd(2, "0");
  const normalizedWhole = whole.replaceAll(",", "");
  const cents = BigInt(normalizedWhole) * 100n + BigInt(fraction || "0");
  if (cents > MAX_NUMERIC_14_2_CENTS) {
    throw new Error(
      `Attribution PRODUCTS CSV line ${lineNumber} has Total Product Sales outside numeric(14,2) bounds.`,
    );
  }
  return `${BigInt(normalizedWhole).toString()}.${fraction || "00"}`;
}

function rowsEqual(
  left: AttributionProductsCsvPerformanceRow,
  right: AttributionProductsCsvPerformanceRow,
): boolean {
  return (
    left.date === right.date &&
    left.advertiserName === right.advertiserName &&
    left.campaignId === right.campaignId &&
    left.sourceFileName === right.sourceFileName &&
    left.productAsin === right.productAsin &&
    left.productName === right.productName &&
    left.detailPageViews === right.detailPageViews &&
    left.addToCarts === right.addToCarts &&
    left.purchases === right.purchases &&
    left.totalProductSales === right.totalProductSales
  );
}

function compareRows(
  left: AttributionProductsCsvPerformanceRow,
  right: AttributionProductsCsvPerformanceRow,
): number {
  const byDate = left.date.localeCompare(right.date);
  return byDate === 0
    ? left.productAsin.localeCompare(right.productAsin)
    : byDate;
}
