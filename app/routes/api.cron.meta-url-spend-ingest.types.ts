import type { IngestWindow } from "~/lib/ingest/amazon-ingest.types";
import type { MetaSpendIngestStats } from "~/lib/ingest/meta-url-matched-spend.types";
import type { MetaUrlCoverageAlertSummary } from "~/lib/meta-url-coverage/meta-url-coverage.types";

export interface CronMetaUrlSpendIngestSuccess {
  ok: true;
  ingestRunId: string;
  rowsWritten: number;
  adGroupRowsWritten: number;
  staleAdGroupCleanupTargets: number;
  coverageDiagnosticsWritten: number;
  coverageAlert: MetaUrlCoverageAlertSummary;
  stats: MetaSpendIngestStats;
  window: IngestWindow;
}

export interface CronMetaUrlSpendIngestFailure {
  ok: false;
  error: string;
}

export type CronMetaUrlSpendIngestResponse =
  CronMetaUrlSpendIngestSuccess | CronMetaUrlSpendIngestFailure;
