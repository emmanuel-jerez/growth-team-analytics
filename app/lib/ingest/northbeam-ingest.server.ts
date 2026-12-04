import * as readline from "node:readline/promises";
import { pathToFileURL } from "node:url";
import {
  computeDefaultIngestWindow,
  failIngestLifecycle,
  parseCliWindow,
  startIngestLifecycle,
} from "./ingest-lifecycle.server";
import type { IngestWindow } from "./ingest-lifecycle.types";
import {
  awaitNorthbeamExport,
  createNorthbeamExport,
  downloadNorthbeamCsvParts,
  resolveNorthbeamEnv,
} from "./northbeam-client.server";
import type {
  NorthbeamAttributionOptions,
  NorthbeamRequestOptions,
  ResolvedNorthbeamEnv,
} from "./northbeam-client.types";
import { createNorthbeamIngestDao } from "./northbeam-dao.server";
import {
  NORTHBEAM_METRIC_IDS,
  NORTHBEAM_SOURCE,
  NorthbeamIngestError,
  type NorthbeamIngestClient,
  type RunNorthbeamIngestInput,
  type RunNorthbeamIngestResult,
  type RunNorthbeamIngestWithDefaultsInput,
} from "./northbeam-ingest.types";
import { transformNorthbeamCsv } from "./northbeam-transform.server";
import { assertProdSafety } from "./prod-safety.server";

export { createNorthbeamIngestDao } from "./northbeam-dao.server";
export { resolveNorthbeamEnv } from "./northbeam-client.server";
export { transformNorthbeamCsv } from "./northbeam-transform.server";

const LOG_PREFIX = "northbeam-ingest";
const ERROR_MESSAGE_MAX_BYTES = 1024;

/**
 * How many trailing days each scheduled run re-fetches.
 *
 * Northbeam restates recent days as modeled conversions settle, and how far
 * back a restatement reaches is not yet measured on this account — see the
 * open question in `docs/northbeam-ingest-runbook.md`. Fourteen days is a
 * deliberately generous starting point: re-fetching is cheap (one export, well
 * under the 60/minute creation limit) and the window is replaced wholesale, so
 * an over-wide window costs time rather than correctness. Narrow it once the
 * restatement behaviour has been measured, not before.
 */
export const NORTHBEAM_REFETCH_DAYS = 14;

/**
 * The attribution combination treated as canonical.
 *
 * `northbeam_custom` is Northbeam's id for the "Clicks only" model — the id is
 * a historical name, not a custom model of ours. This tuple is part of every
 * row's identity, so changing it here starts a new series beside the old one
 * rather than rewriting history.
 */
export const NORTHBEAM_DEFAULT_ATTRIBUTION: NorthbeamAttributionOptions = {
  model: "northbeam_custom",
  windowDays: 7,
  accountingMode: "accrual",
};

/**
 * How far Northbeam's data is actually fresh, for `ingest_runs.source_as_of`.
 *
 * `docs/data-model.md` defines that column as the upstream system's "fresh up
 * to here" mark, distinct from `finished_at`, which is wall-clock. Writing the
 * fetch time would have claimed a horizon of "now" for data that stops at the
 * last requested day, so a freshness reader would have read a scheduled run as
 * a day fresher than it is.
 *
 * The end of the last requested day is taken in UTC even though the window
 * itself is built from Pacific dates. Northbeam's own day boundary for this
 * account is not established, and UTC end-of-day is the earlier of the two
 * candidates — understating freshness by a few hours is the harmless direction.
 * The floor against `now` only matters for a hand-run window ending today or
 * later, where the day has not finished yet.
 */
export function resolveNorthbeamSourceAsOf(
  window: IngestWindow,
  now: Date,
): Date {
  const windowEndMs = Date.parse(`${window.until}T23:59:59.999Z`);
  if (Number.isNaN(windowEndMs)) return now;
  return new Date(Math.min(windowEndMs, now.getTime()));
}

export function createDefaultNorthbeamIngestClient(
  env: ResolvedNorthbeamEnv,
  options: NorthbeamRequestOptions = {},
): NorthbeamIngestClient {
  return {
    async fetchCsvParts({ window, attribution }) {
      const exportId = await createNorthbeamExport(
        env,
        {
          since: window.since,
          until: window.until,
          attribution,
          metricIds: NORTHBEAM_METRIC_IDS,
        },
        options,
      );
      const result = await awaitNorthbeamExport(env, exportId, options);
      return downloadNorthbeamCsvParts(result, options);
    },
  };
}

export async function runNorthbeamIngest(
  input: RunNorthbeamIngestInput,
): Promise<RunNorthbeamIngestResult> {
  const logger = input.logger ?? console;
  const { ingestRunId } = await startIngestLifecycle({
    dao: input.dao,
    source: NORTHBEAM_SOURCE,
    window: input.window,
    logPrefix: LOG_PREFIX,
    logger,
  });

  try {
    const parts = await input.client.fetchCsvParts({
      window: input.window,
      attribution: input.attribution,
    });
    logger.log(
      `[${LOG_PREFIX}] downloaded ${parts.length} CSV part(s) for ${input.window.since}..${input.window.until}`,
    );

    const { rows, duplicatesCollapsed } = transformNorthbeamCsv(
      parts,
      input.attribution,
    );
    if (duplicatesCollapsed > 0) {
      logger.warn(
        `[${LOG_PREFIX}] collapsed ${duplicatesCollapsed} duplicate row(s) sharing a natural key`,
      );
    }
    logger.log(
      `[${LOG_PREFIX}] parsed ${rows.length} row(s); model=${input.attribution.model} window=${input.attribution.windowDays}d accounting=${input.attribution.accountingMode}`,
    );

    const { rowsWritten } = await input.dao.commitSuccess({
      runId: ingestRunId,
      window: input.window,
      attribution: input.attribution,
      rows,
      fetchedAt: input.now,
      sourceAsOf: resolveNorthbeamSourceAsOf(input.window, input.now),
    });
    logger.log(
      `[${LOG_PREFIX}] ingest_runs.id=${ingestRunId} succeeded; rowsWritten=${rowsWritten}`,
    );

    return {
      ingestRunId,
      status: "succeeded",
      window: input.window,
      rowsWritten,
      duplicatesCollapsed,
    };
  } catch (error: unknown) {
    const errorMessage = await failIngestLifecycle({
      dao: input.dao,
      ingestRunId,
      error,
      logPrefix: LOG_PREFIX,
      logger,
      maxErrorBytes: ERROR_MESSAGE_MAX_BYTES,
    });
    throw new NorthbeamIngestError(
      `Northbeam ingest run ${ingestRunId} failed: ${errorMessage}`,
      ingestRunId,
      error,
    );
  }
}

export async function runNorthbeamIngestWithDefaults(
  input: RunNorthbeamIngestWithDefaultsInput = {},
): Promise<RunNorthbeamIngestResult> {
  const logger = input.logger ?? console;
  const now = input.now ?? new Date();
  const window =
    input.window ?? computeDefaultIngestWindow(now, NORTHBEAM_REFETCH_DAYS);
  const attribution = input.attribution ?? NORTHBEAM_DEFAULT_ATTRIBUTION;

  await assertProdSafety({
    databaseUrl: input.databaseUrl ?? process.env["DATABASE_URL"] ?? "",
    target: input.target ?? process.env["INGEST_TARGET"] ?? "dev",
    unattended:
      input.unattended ?? process.env["INGEST_PROD_UNATTENDED"] === "1",
    window,
    isTty: input.isTty ?? Boolean(process.stdin.isTTY),
    prompt:
      input.prompt ??
      (async (): Promise<string> => {
        throw new Error(
          "Prod safety prompt is unavailable. Call runNorthbeamIngestWithDefaults with a prompt when targeting prod from a TTY.",
        );
      }),
    log: (message: string): void => logger.log(message),
    prodCommand: "pnpm northbeam:ingest:prod",
    logPrefix: LOG_PREFIX,
    ...(input.prodHosts !== undefined ? { prodHosts: input.prodHosts } : {}),
  });

  const client =
    input.client ??
    createDefaultNorthbeamIngestClient(resolveNorthbeamEnv(), {
      ...(input.deadlineAtMs === undefined
        ? {}
        : { deadlineAtMs: input.deadlineAtMs }),
    });
  const dao = input.dao ?? createNorthbeamIngestDao((await import("../db")).db);

  return runNorthbeamIngest({ dao, client, window, attribution, now, logger });
}

function resolveCliWindow(argv: readonly string[], now: Date): IngestWindow {
  return (
    parseCliWindow(argv) ??
    computeDefaultIngestWindow(now, NORTHBEAM_REFETCH_DAYS)
  );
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
      const now = new Date();
      const result = await runNorthbeamIngestWithDefaults({
        window: resolveCliWindow(process.argv.slice(2), now),
        now,
        databaseUrl: process.env["DATABASE_URL"] ?? "",
        target: process.env["INGEST_TARGET"] ?? "dev",
        unattended: process.env["INGEST_PROD_UNATTENDED"] === "1",
        isTty: Boolean(process.stdin.isTTY),
        prompt: (question) => rl.question(question),
      });
      console.log(
        `[${LOG_PREFIX}] DONE. ingest_runs.id=${result.ingestRunId} status=${result.status} rowsWritten=${result.rowsWritten} window=${result.window.since}..${result.window.until}`,
      );
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[${LOG_PREFIX}] failed: ${message}`);
      process.exit(1);
    } finally {
      rl.close();
    }
  })();
}
