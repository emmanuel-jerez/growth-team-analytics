import { addDays, pacificDateString } from "../time/marketplace-date.server";
import type {
  FailIngestLifecycleInput,
  IngestWindow,
  StartedIngestLifecycle,
  StartIngestLifecycleInput,
} from "./ingest-lifecycle.types";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export async function startIngestLifecycle(
  input: StartIngestLifecycleInput,
): Promise<StartedIngestLifecycle> {
  const { dao, source, window, logPrefix, logger } = input;
  const { id: ingestRunId } = await dao.startRun({
    source,
    windowStart: window.since,
    windowEnd: window.until,
  });
  logger.log(
    `[${logPrefix}] started ingest_runs.id=${ingestRunId} source=${source} window=${window.since}..${window.until}`,
  );
  return { ingestRunId };
}

export async function failIngestLifecycle(
  input: FailIngestLifecycleInput,
): Promise<string> {
  const { dao, ingestRunId, error, logPrefix, logger, maxErrorBytes } = input;
  const errorMessage = truncateBytes(errorToMessage(error), maxErrorBytes);
  await dao.commitFailure({ runId: ingestRunId, errorMessage });
  logger.log(
    `[${logPrefix}] ingest_runs.id=${ingestRunId} FAILED: ${errorMessage}`,
  );
  return errorMessage;
}

export function computeDefaultIngestWindow(
  now: Date,
  days: number,
): IngestWindow {
  const todayPacific = pacificDateString(now);
  const until = addDays(todayPacific, -1);
  const since = addDays(until, -(days - 1));
  return { since, until };
}

export function parseCliWindow(argv: readonly string[]): IngestWindow | null {
  const sinceIdx = argv.indexOf("--since");
  const untilIdx = argv.indexOf("--until");
  if (sinceIdx === -1 && untilIdx === -1) return null;
  if (sinceIdx === -1 || untilIdx === -1) {
    throw new Error(
      "`--since` and `--until` must be provided together (e.g. `--since 2026-01-01 --until 2026-01-31`).",
    );
  }
  const since = argv[sinceIdx + 1];
  const until = argv[untilIdx + 1];
  if (since === undefined || until === undefined) {
    throw new Error("`--since` and `--until` each require a YYYY-MM-DD value.");
  }
  if (!DATE_PATTERN.test(since) || !DATE_PATTERN.test(until)) {
    throw new Error(
      `--since and --until must be YYYY-MM-DD; got --since=${since} --until=${until}.`,
    );
  }
  if (since > until) {
    throw new Error(
      `--since (${since}) must be on or before --until (${until}).`,
    );
  }
  return { since, until };
}

export function truncateBytes(value: string, maxBytes: number): string {
  const encoder = new TextEncoder();
  const encoded = encoder.encode(value);
  if (encoded.byteLength <= maxBytes) return value;
  let output = "";
  let outputBytes = 0;
  for (const char of value) {
    const charBytes = encoder.encode(char).byteLength;
    if (outputBytes + charBytes > maxBytes) break;
    output += char;
    outputBytes += charBytes;
  }
  return output;
}

function errorToMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
