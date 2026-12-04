import type { IngestWindow } from "~/lib/ingest/amazon-ingest.types";

export interface CronAttributionIngestSuccess {
  ok: true;
  ingestRunId: string;
  rowsWritten: number;
  window: IngestWindow;
}

export interface CronAttributionIngestFailure {
  ok: false;
  error: string;
}

export type CronAttributionIngestResponse =
  CronAttributionIngestSuccess | CronAttributionIngestFailure;
