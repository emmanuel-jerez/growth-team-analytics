import {
  NORTHBEAM_IDENTITY_COLUMNS,
  NORTHBEAM_METRICS,
  type NorthbeamPerformanceRow,
  type TransformNorthbeamCsvResult,
} from "./northbeam-ingest.types";
import type { NorthbeamAttributionOptions } from "./northbeam-client.types";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Turns one or more Northbeam CSV shards into fact rows.
 *
 * The export echoes the attribution tuple back as display names ("Clicks
 * only", "Accrual performance"), which are Northbeam's UI labels and can be
 * renamed there. The requested identifiers are used for row identity instead,
 * and the echoed values are only checked for internal consistency so a shard
 * carrying a different model than we asked for cannot land silently.
 */
export function transformNorthbeamCsv(
  parts: readonly string[],
  attribution: NorthbeamAttributionOptions,
): TransformNorthbeamCsvResult {
  const rowsByKey = new Map<string, NorthbeamPerformanceRow>();
  let duplicatesCollapsed = 0;

  for (const [partIndex, text] of parts.entries()) {
    const records = parseCsvRecords(text);
    const header = records[0];
    if (header === undefined) {
      throw new Error(`Northbeam CSV part ${partIndex} is empty.`);
    }
    const columnIndex = buildColumnIndex(header, partIndex);

    let echoedModel: string | null = null;
    let echoedWindow: string | null = null;
    let echoedAccounting: string | null = null;

    for (const record of records.slice(1)) {
      if (isBlankRecord(record)) continue;
      if (record.length !== header.length) {
        throw new Error(
          `Northbeam CSV part ${partIndex} has a row with ${record.length} fields but the header has ${header.length}.`,
        );
      }
      const read = (column: string): string =>
        (record[columnIndex[column] ?? -1] ?? "").trim();

      const model = read("attribution_model");
      const window = read("attribution_window");
      const accounting = read("accounting_mode");
      echoedModel ??= model;
      echoedWindow ??= window;
      echoedAccounting ??= accounting;
      if (
        model !== echoedModel ||
        window !== echoedWindow ||
        accounting !== echoedAccounting
      ) {
        throw new Error(
          `Northbeam CSV part ${partIndex} mixes attribution settings (saw "${echoedModel}"/"${echoedWindow}"/"${echoedAccounting}" and "${model}"/"${window}"/"${accounting}"). This ingest requests exactly one combination per export.`,
        );
      }

      const date = read("date");
      if (!DATE_PATTERN.test(date)) {
        throw new Error(
          `Northbeam CSV part ${partIndex} has an unparseable date "${date}".`,
        );
      }

      const row: NorthbeamPerformanceRow = {
        date,
        platform: read("platform"),
        campaignId: read("campaign_id"),
        campaignName: read("campaign_name"),
        adSetId: read("adset_id"),
        adSetName: read("adset_name"),
        adId: read("ad_id"),
        adName: read("ad_name"),
        kind: read("kind"),
        status: read("status"),
        attributionModel: attribution.model,
        attributionWindowDays: attribution.windowDays,
        accountingMode: attribution.accountingMode,
        spend: decimalOrNull(read("spend")),
        attributedRevenue: decimalOrNull(read("attributed_rev")),
        transactions: decimalOrNull(read("transactions")),
        visits: decimalOrNull(read("visits")),
        impressions: decimalOrNull(read("imprs")),
      };

      const key = naturalKey(row);
      const existing = rowsByKey.get(key);
      if (existing === undefined) {
        rowsByKey.set(key, row);
        continue;
      }
      rowsByKey.set(key, row);
      duplicatesCollapsed += 1;
    }

    if (
      echoedWindow !== null &&
      echoedWindow !== String(attribution.windowDays)
    ) {
      throw new Error(
        `Northbeam CSV part ${partIndex} reports attribution window "${echoedWindow}" but the export requested ${attribution.windowDays}.`,
      );
    }
  }

  return { rows: [...rowsByKey.values()], duplicatesCollapsed };
}

/**
 * The natural key mirrors the fact table's primary key. `ad_id` alone is not
 * enough: Northbeam emits non-ad rows (email, SMS, organic) with an empty
 * `ad_id`, and those collide with one another unless campaign and ad set are
 * part of the key.
 */
/** Non-printable so a campaign name containing the delimiter cannot
 * make two different rows build the same key. */
const KEY_SEPARATOR = "\u0000";

export function naturalKey(row: NorthbeamPerformanceRow): string {
  return [
    row.date,
    row.platform,
    row.campaignId,
    row.adSetId,
    row.adId,
    row.attributionModel,
    String(row.attributionWindowDays),
    row.accountingMode,
  ].join(KEY_SEPARATOR);
}

function buildColumnIndex(
  header: readonly string[],
  partIndex: number,
): Record<string, number> {
  const index: Record<string, number> = {};
  header.forEach((name, position) => {
    index[name.trim()] = position;
  });

  const required = [
    ...NORTHBEAM_IDENTITY_COLUMNS,
    ...NORTHBEAM_METRICS.map((metric) => metric.column),
  ];
  const missing = required.filter((column) => index[column] === undefined);
  if (missing.length > 0) {
    throw new Error(
      `Northbeam CSV part ${partIndex} is missing expected column(s): ${missing.join(", ")}. Northbeam names columns after each metric's default label, so a label change upstream shows up here.`,
    );
  }
  return index;
}

/**
 * Kept as a string so Postgres numeric holds Northbeam's full precision;
 * routing a value through a JS float would round it.
 *
 * Every metric goes through here, including the count-shaped ones: multi-touch
 * attribution splits events across touchpoints, so impressions arrive with
 * values like `156922.70833333337` and transactions like `0.111…`. Rounding
 * those to integers would discard real attributed volume without a trace.
 */
function decimalOrNull(value: string): string | null {
  if (value === "") return null;
  if (!Number.isFinite(Number(value))) {
    throw new Error(`Northbeam CSV has a non-numeric value "${value}".`);
  }
  return value;
}

function isBlankRecord(record: readonly string[]): boolean {
  return record.every((field) => field.trim() === "");
}

/**
 * RFC 4180 reader for machine-generated exports. Northbeam embeds commas in
 * campaign names and JSON blobs with escaped quotes in `platform`, so a
 * split-on-comma reader corrupts real rows.
 */
export function parseCsvRecords(text: string): string[][] {
  const records: string[][] = [];
  let fields: string[] = [];
  let field = "";
  let inQuotes = false;

  const finishField = (): void => {
    fields.push(field);
    field = "";
  };
  const finishRecord = (): void => {
    finishField();
    records.push(fields);
    fields = [];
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
        }
        continue;
      }
      field += character;
      continue;
    }

    if (character === '"') {
      inQuotes = true;
      continue;
    }
    if (character === ",") {
      finishField();
      continue;
    }
    if (character === "\r") continue;
    if (character === "\n") {
      finishRecord();
      continue;
    }
    field += character;
  }

  if (inQuotes) {
    throw new Error("Northbeam CSV ended inside an unterminated quoted field.");
  }
  if (field !== "" || fields.length > 0) finishRecord();
  return records;
}
