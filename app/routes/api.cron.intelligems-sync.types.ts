import type { IngestWindow } from "~/lib/ingest/amazon-ingest.types";
import type { IntelligemsAutomaticReconciliationSummary } from "~/lib/intelligems-url-testing/automatic-reconciliation.server";

export interface CronIntelligemsSyncSuccess {
  ok: true;
  ingestRunId: string;
  experiencesSynced: number;
  splitUrlMembersWritten: number;
  window: IngestWindow;
  automation: IntelligemsAutomaticReconciliationSummary;
}

export interface CronIntelligemsSyncFailure {
  ok: false;
  error: string;
}

export type CronIntelligemsSyncResponse =
  CronIntelligemsSyncSuccess | CronIntelligemsSyncFailure;
