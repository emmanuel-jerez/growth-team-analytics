import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import * as readline from "node:readline/promises";
import { pathToFileURL } from "node:url";
import { createAttributionProductsCsvImportDao } from "./attribution-products-csv-import-dao.server";
import { transformAttributionProductsCsv } from "./attribution-products-csv-import-transform.server";
import {
  ATTRIBUTION_PRODUCTS_CSV_SOURCE,
  AttributionProductsCsvImportError,
  type AttributionProductsCsvImportCliInput,
  type AttributionProductsCsvImportDao,
  type AttributionProductsCsvPerformanceRow,
  type IngestWindow,
  type RunAttributionProductsCsvImportInput,
  type RunAttributionProductsCsvImportResult,
  type RunAttributionProductsCsvImportWithDefaultsInput,
} from "./attribution-products-csv-import.types";
import {
  failIngestLifecycle,
  parseCliWindow,
  startIngestLifecycle,
} from "./ingest-lifecycle.server";
import { assertProdSafety } from "./prod-safety.server";

export { PROD_DB_HOSTS } from "./prod-safety.server";

const ERROR_MESSAGE_MAX_BYTES = 1024;
const CLI_FLAGS = new Set([
  "--file",
  "--advertiser-name",
  "--campaign-id",
  "--since",
  "--until",
]);

export function parseAttributionProductsCsvImportCliArgs(
  argv: readonly string[],
): AttributionProductsCsvImportCliInput {
  const values = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === undefined || !CLI_FLAGS.has(flag)) {
      throw new Error(
        "Expected --file, --advertiser-name, --campaign-id, --since, and --until.",
      );
    }
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`${flag} requires a value.`);
    }
    if (values.has(flag)) {
      throw new Error(`${flag} may be provided only once.`);
    }
    values.set(flag, value);
    index += 1;
  }

  const filePath = requiredCliValue(values, "--file");
  const advertiserName = csvImportAdvertiserName(
    requiredCliValue(values, "--advertiser-name"),
  );
  const campaignId = requiredCliValue(values, "--campaign-id");
  const since = requiredCliValue(values, "--since");
  const until = requiredCliValue(values, "--until");
  const window = parseCliWindow(["--since", since, "--until", until]);
  if (window === null) {
    throw new Error("--since and --until are required.");
  }
  const sourceFileName = basename(filePath);
  if (sourceFileName === "") {
    throw new Error("--file must identify a CSV file.");
  }

  return {
    filePath,
    advertiserName,
    campaignId,
    sourceFileName,
    window,
  };
}

export async function runAttributionProductsCsvImport(
  input: RunAttributionProductsCsvImportInput,
): Promise<RunAttributionProductsCsvImportResult> {
  const logger = input.logger ?? console;
  const { ingestRunId } = await startIngestLifecycle({
    dao: input.dao,
    source: ATTRIBUTION_PRODUCTS_CSV_SOURCE,
    window: input.window,
    logPrefix: "attribution-products-csv-import",
    logger,
  });

  try {
    const { rowsWritten } = await input.dao.commitSuccess({
      runId: ingestRunId,
      window: input.window,
      context: input.context,
      rows: input.rows,
      sourceAsOf: undefined,
    });
    logger.log(
      `[attribution-products-csv-import] ingest_runs.id=${ingestRunId} succeeded; rowsWritten=${rowsWritten}`,
    );
    return {
      ingestRunId,
      status: "succeeded",
      rowsWritten,
      duplicatesCollapsed: input.duplicatesCollapsed,
      window: input.window,
    };
  } catch (error: unknown) {
    const errorMessage = await failIngestLifecycle({
      dao: input.dao,
      ingestRunId,
      error,
      logPrefix: "attribution-products-csv-import",
      logger,
      maxErrorBytes: ERROR_MESSAGE_MAX_BYTES,
    });
    throw new AttributionProductsCsvImportError(
      `Attribution PRODUCTS CSV import ${ingestRunId} failed: ${errorMessage}`,
      ingestRunId,
      error,
    );
  }
}

export async function runAttributionProductsCsvImportWithDefaults(
  input: RunAttributionProductsCsvImportWithDefaultsInput,
): Promise<RunAttributionProductsCsvImportResult> {
  if (input.unattended) {
    throw new Error(
      `Refusing to run: INGEST_PROD_UNATTENDED is set, but the Attribution PRODUCTS CSV import is operator-driven and has no cron path. Unset it and run \`pnpm attribution:products:import-csv:prod\` from an interactive terminal.`,
    );
  }
  const logger = input.logger ?? console;
  const readCsv =
    input.readCsv ??
    (async (filePath: string): Promise<string> => readFile(filePath, "utf8"));
  const text = await readCsv(input.cliInput.filePath);
  const transformed = transformAttributionProductsCsv(text, input.cliInput);
  if (transformed.rows.length === 0) {
    throw new Error(
      "Attribution PRODUCTS CSV must contain at least one product row.",
    );
  }
  assertRowsWithinWindow(transformed.rows, input.cliInput.window);

  // The declared window is what gets recorded as coverage, and the durable
  // campaign record is append-only, so print the dates the export actually
  // contains next to it. That is the operator's only chance to notice a
  // mistyped `--since`/`--until` before typing `WRITE PROD`.
  const observed = observedDateRange(transformed.rows);
  logger.log(
    `[attribution-products-csv-import] sourceFile=${input.cliInput.sourceFileName} campaign=${input.cliInput.campaignId} window=${input.cliInput.window.since}..${input.cliInput.window.until} observedDates=${observed.since}..${observed.until} rows=${transformed.rows.length}`,
  );
  await assertProdSafety({
    databaseUrl: input.databaseUrl,
    target: input.target,
    // Rejected above: this importer never takes the cron/unattended branch, so
    // a prod write always reaches the TTY + typed `WRITE PROD` gate.
    unattended: false,
    window: input.cliInput.window,
    isTty: input.isTty,
    prompt: input.prompt,
    prodCommand: "pnpm attribution:products:import-csv:prod",
    logPrefix: "attribution-products-csv-import",
    ...(input.prodHosts === undefined ? {} : { prodHosts: input.prodHosts }),
  });

  const loadDb =
    input.loadDb ??
    (async () => {
      const mod = await import("../db");
      return mod.db;
    });
  const dao: AttributionProductsCsvImportDao =
    input.dao ?? createAttributionProductsCsvImportDao(await loadDb());
  return runAttributionProductsCsvImport({
    context: input.cliInput,
    window: input.cliInput.window,
    rows: transformed.rows,
    duplicatesCollapsed: transformed.duplicatesCollapsed,
    dao,
    logger,
  });
}

function requiredCliValue(
  values: ReadonlyMap<string, string>,
  flag: string,
): string {
  const value = values.get(flag)?.trim();
  if (value === undefined || value === "") {
    throw new Error(`${flag} requires a non-empty value.`);
  }
  return value;
}

function csvImportAdvertiserName(value: string): string {
  return value.toLocaleLowerCase().includes("csv import")
    ? value
    : `${value} (CSV import)`;
}

function observedDateRange(
  rows: readonly AttributionProductsCsvPerformanceRow[],
): IngestWindow {
  const dates = rows.map((row) => row.date).sort();
  const since = dates[0];
  const until = dates[dates.length - 1];
  if (since === undefined || until === undefined) {
    throw new Error("Attribution PRODUCTS CSV has no dated rows to summarize.");
  }
  return { since, until };
}

function assertRowsWithinWindow(
  rows: readonly AttributionProductsCsvPerformanceRow[],
  window: IngestWindow,
): void {
  const outOfWindowRow = rows.find(
    (row) => row.date < window.since || row.date > window.until,
  );
  if (outOfWindowRow !== undefined) {
    throw new Error(
      `Attribution PRODUCTS CSV row date ${outOfWindowRow.date} is outside declared window ${window.since}..${window.until}.`,
    );
  }
}

const entryArg: string | undefined = process.argv[1];
const isDirectInvocation =
  entryArg !== undefined && import.meta.url === pathToFileURL(entryArg).href;

if (isDirectInvocation) {
  void (async (): Promise<void> => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    try {
      const cliInput = parseAttributionProductsCsvImportCliArgs(
        process.argv.slice(2),
      );
      const result = await runAttributionProductsCsvImportWithDefaults({
        cliInput,
        databaseUrl: process.env["DATABASE_URL"] ?? "",
        target: process.env["INGEST_TARGET"] ?? "dev",
        unattended: process.env["INGEST_PROD_UNATTENDED"] === "1",
        isTty: Boolean(process.stdin.isTTY),
        prompt: (question: string) => rl.question(question),
      });
      console.log(
        `[attribution-products-csv-import] DONE. ingest_runs.id=${result.ingestRunId} status=${result.status} rowsWritten=${result.rowsWritten} duplicatesCollapsed=${result.duplicatesCollapsed} window=${result.window.since}..${result.window.until}`,
      );
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[attribution-products-csv-import] failed: ${message}`);
      process.exitCode = 1;
    } finally {
      rl.close();
    }
  })();
}
