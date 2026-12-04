import type { IngestWindow } from "~/lib/ingest/ingest-lifecycle.types";

export interface CronAttributionProductsIngestSuccess {
  ok: true;
  ingestRunId: string;
  rowsWritten: number;
  duplicatesCollapsed: number;
  window: IngestWindow;
}

export interface CronAttributionProductsIngestFailure {
  ok: false;
  error: string;
}

export type CronAttributionProductsIngestResponse =
  CronAttributionProductsIngestSuccess | CronAttributionProductsIngestFailure;
