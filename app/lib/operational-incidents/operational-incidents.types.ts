/**
 * Vocabulary and seam types for the operational incident ledger.
 *
 * Kept in a sibling `.types.ts` so the DAO, the delivery helpers, and their
 * tests can share the vocabulary without any of them pulling in another's
 * implementation surface. The string literals here are the same values the
 * `operational_incidents` check constraints allow — change both together.
 */

/**
 * What kind of thing the incident records. Constrained in SQL by
 * `operational_incidents_kind_check`.
 */
export type OperationalIncidentKind =
  "ingest_failure" | "token_health" | "mapping_proposal";

/**
 * Where the incident is in its life. `open` is the only entry state.
 * `recovered`, `applied`, and `dismissed` are terminal; `proposal_pending` is
 * an intermediate a mapping proposal passes through on its way to one of those.
 * Constrained in SQL by `operational_incidents_status_check`, and by
 * `NON_TERMINAL_OPERATIONAL_INCIDENT_STATUSES` on the write path.
 *
 * `recovered` is reserved for observed recovery — a later successful run whose
 * window demonstrably covers the affected dates. Never set it on a retry
 * attempt or in anticipation.
 */
export type OperationalIncidentStatus =
  "open" | "recovered" | "proposal_pending" | "applied" | "dismissed";

/**
 * The affected date range, as marketplace-local `YYYY-MM-DD` strings. Absent
 * when the incident has no date window at all (a stale credential covers no
 * dates).
 */
export interface OperationalIncidentWindow {
  start: string;
  end: string;
}

/**
 * The code-assembled facts behind an alert.
 *
 * This is deliberately a closed set of scalar-ish keys rather than an open
 * record. Raw upstream error text, response payloads, and stack traces must
 * never reach a Slack consumer (`docs/claude-tag.md`), and the cheapest way to
 * keep them out is to give them nowhere to sit: there is no `message`,
 * `error`, or `detail` key to drop them into. `failureCategory` is a
 * code-assigned label from a fixed vocabulary in the calling layer, not a
 * passthrough for `ingest_runs.error_message`.
 *
 * `findIncidentEvidenceViolations` and `assertBoundedIncidentEvidence` enforce
 * the remaining bounds at runtime, because a type alone cannot stop a caller
 * from formatting an exception into a string field.
 */
export interface OperationalIncidentEvidence {
  /** How many rows, ads, or facts the classification counted. */
  affectedCount?: number;
  /** Dollars at stake, when the classification computed a figure. */
  amountAtStake?: number;
  /** Code-assigned failure category. Never upstream error text. */
  failureCategory?: string;
  /** Named surfaces the classification says are affected, for blast radius. */
  affectedSurfaces?: readonly string[];
  /** The `ingest_runs.id` this incident was raised from, when there was one. */
  ingestRunId?: string;
  /**
   * The coverage rows a mapping proposal is about, as the `coverageRow` keys
   * the coverage-review page deep-links by.
   *
   * Recording them is what lets a proposal be settled against the destination
   * URLs it actually named. The alternative — settling on "is anything still
   * unmapped?" — would let one ignored proposal suppress every later one,
   * including a proposal about a different URL that had just started bleeding
   * spend.
   */
  coverageRowKeys?: readonly string[];
}

export interface OpenOperationalIncidentInput {
  kind: OperationalIncidentKind;
  /** Matches `ingest_runs.source` where the incident came from an ingest. */
  source: string;
  /** Omit entirely when the incident covers no dates. */
  window?: OperationalIncidentWindow;
  /** Code-assigned, never model-assigned. */
  classification: string;
  evidence?: OperationalIncidentEvidence;
}

export interface AttachSlackThreadInput {
  incidentId: string;
  channelId: string;
  threadTs: string;
}

export interface UpdateOperationalIncidentStatusInput {
  incidentId: string;
  status: Exclude<OperationalIncidentStatus, "open">;
}

export interface ListOpenOperationalIncidentsInput {
  source: string;
  kind?: OperationalIncidentKind;
}

/**
 * The same question one status wider: everything that has not settled yet,
 * which for a mapping proposal means the `proposal_pending` rows a human has
 * been asked about but has not acted on.
 */
export interface ListUnsettledOperationalIncidentsInput {
  source: string;
  kind?: OperationalIncidentKind;
}

export interface ListOperationalIncidentsInAnyStatusInput {
  source: string;
  kind?: OperationalIncidentKind;
  /**
   * Only incidents whose window ends on or after this ISO date, which is what
   * keeps the read proportional: a caller asking what has already been reported
   * about a window cannot be answered by an incident that predates it.
   */
  windowEndFrom: string;
}

/**
 * An unsettled incident as an observer needs to see it: enough to decide
 * whether a later run's window covers this one, and where to reply if so.
 */
export interface OpenOperationalIncident {
  id: string;
  kind: OperationalIncidentKind;
  source: string;
  window: OperationalIncidentWindow | null;
  classification: string;
  slackChannelId: string | null;
  slackThreadTs: string | null;
  evidence: OperationalIncidentEvidence;
  createdAt: Date;
}

export interface OperationalIncidentsDao {
  openIncident: (
    input: OpenOperationalIncidentInput,
  ) => Promise<{ id: string }>;
  attachSlackThread: (input: AttachSlackThreadInput) => Promise<void>;
  listOpenIncidents: (
    input: ListOpenOperationalIncidentsInput,
  ) => Promise<readonly OpenOperationalIncident[]>;
  /**
   * Every incident still in a non-terminal status, newest first. Same shape as
   * `listOpenIncidents`, one status wider — a mapping proposal spends its
   * waiting life in `proposal_pending`, which `listOpenIncidents` cannot see.
   */
  listUnsettledIncidents: (
    input: ListUnsettledOperationalIncidentsInput,
  ) => Promise<readonly OpenOperationalIncident[]>;
  /**
   * Every incident naming dates in a window, whatever status it reached,
   * newest first.
   *
   * The terminal ones are the point. A settled incident is still a record that
   * something was already said about those dates, which is what lets a caller
   * report a condition once instead of on every run — a closed mapping proposal
   * no longer suppresses anything by being unsettled, but it still says its
   * URLs have been reported through its window's last date.
   */
  listIncidentsInAnyStatus: (
    input: ListOperationalIncidentsInAnyStatusInput,
  ) => Promise<readonly OpenOperationalIncident[]>;
  updateStatus: (
    input: UpdateOperationalIncidentStatusInput,
  ) => Promise<{ updated: boolean }>;
}
