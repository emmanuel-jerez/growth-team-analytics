import type { IngestWindow } from "~/lib/ingest/ingest-lifecycle.types";

export interface CronNorthbeamIngestSuccess {
  ok: true;
  ingestRunId: string;
  rowsWritten: number;
  window: IngestWindow;
}

export interface CronNorthbeamIngestFailure {
  ok: false;
  error: string;
}

export type CronNorthbeamIngestResponse =
  CronNorthbeamIngestSuccess | CronNorthbeamIngestFailure;
