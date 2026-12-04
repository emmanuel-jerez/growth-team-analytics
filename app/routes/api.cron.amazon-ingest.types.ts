import type { IngestWindow } from "~/lib/ingest/amazon-ingest.types";

export interface CronAmazonIngestSuccess {
  ok: true;
  ingestRunId: string;
  rowsWritten: number;
  window: IngestWindow;
}

export interface CronAmazonIngestFailure {
  ok: false;
  error: string;
}

export type CronAmazonIngestResponse =
  CronAmazonIngestSuccess | CronAmazonIngestFailure;
