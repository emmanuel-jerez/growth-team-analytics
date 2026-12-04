import type { IngestSource } from "./ingest.types";

/**
 * Inclusive marketplace-local calendar window. Both ends are `YYYY-MM-DD`.
 */
export interface IngestWindow {
  since: string;
  until: string;
}

export interface StartIngestRunInput {
  source: IngestSource;
  windowStart: string;
  windowEnd: string;
}

export interface CommitIngestRunFailureInput {
  runId: string;
  errorMessage: string;
}

export interface IngestRunLifecycleDao {
  startRun: (input: StartIngestRunInput) => Promise<{ id: string }>;
  commitFailure: (input: CommitIngestRunFailureInput) => Promise<void>;
}

export interface StartIngestLifecycleInput {
  dao: IngestRunLifecycleDao;
  source: IngestSource;
  window: IngestWindow;
  logPrefix: string;
  logger: Pick<Console, "log">;
}

export interface StartedIngestLifecycle {
  ingestRunId: string;
}

export interface FailIngestLifecycleInput {
  dao: IngestRunLifecycleDao;
  ingestRunId: string;
  error: unknown;
  logPrefix: string;
  logger: Pick<Console, "log">;
  maxErrorBytes: number;
}
