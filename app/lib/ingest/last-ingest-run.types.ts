/**
 * Latest successful run for an ingest source. Drives the "Last updated"
 * notice rendered on the dashboards from `ingest_runs`.
 */
export interface LastIngestRun {
  finishedAt: Date;
  sourceAsOf: Date | null;
}
