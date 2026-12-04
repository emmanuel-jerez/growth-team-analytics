/**
 * Data access for the operational incident ledger.
 *
 * The whole surface matches the life of an alert: open an incident, remember
 * which Slack thread it was announced in, find the ones a source has not
 * finished with, and close one out. The ingest failure alerts read the ones
 * still `open`; the mapping triage assistant reads every non-terminal status,
 * because a proposal waits for a human in `proposal_pending`, and it also reads
 * across every status, because a proposal that has closed still records which
 * coverage rows and dates were already reported.
 *
 * `db` is injected rather than imported so the orchestrators that will use this
 * can be tested against a fake, matching every other DAO in the repository.
 *
 * The classification and the evidence are both bounds-checked on the way in, so
 * an unbounded value is refused at the write rather than caught later on the way
 * to a Slack channel. Both are code-assigned; neither is a place for upstream
 * error text to ride along.
 */

import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";

import type { Database } from "../db";
import { operationalIncidents } from "../db/schema";
import {
  assertBoundedIncidentClassification,
  assertBoundedIncidentEvidence,
  NON_TERMINAL_OPERATIONAL_INCIDENT_STATUSES,
  parseIncidentEvidence,
  requireOperationalIncidentKind,
} from "./operational-incidents";
import type {
  OpenOperationalIncident,
  OperationalIncidentKind,
  OperationalIncidentsDao,
  OperationalIncidentStatus,
  OperationalIncidentWindow,
} from "./operational-incidents.types";

export function createOperationalIncidentsDao(
  db: Database,
): OperationalIncidentsDao {
  return {
    async openIncident({ kind, source, window, classification, evidence }) {
      const incidentEvidence = evidence ?? {};
      assertBoundedIncidentClassification(classification);
      assertBoundedIncidentEvidence(incidentEvidence);

      const inserted = await db
        .insert(operationalIncidents)
        .values({
          kind,
          source,
          windowStart: window?.start ?? null,
          windowEnd: window?.end ?? null,
          classification,
          status: "open",
          evidence: incidentEvidence,
        })
        .returning({ id: operationalIncidents.id });

      const row = inserted[0];
      if (row === undefined) {
        throw new Error(
          "operational_incidents insert returned no rows; cannot proceed without an incident id.",
        );
      }
      return { id: row.id };
    },

    async attachSlackThread({
      incidentId,
      channelId,
      threadTs,
    }): Promise<void> {
      const updated = await db
        .update(operationalIncidents)
        .set({
          slackChannelId: channelId,
          slackThreadTs: threadTs,
          updatedAt: sql`now()`,
        })
        .where(eq(operationalIncidents.id, incidentId))
        .returning({ id: operationalIncidents.id });

      if (updated[0] === undefined) {
        throw new Error(
          `Cannot attach a Slack thread to unknown operational incident ${incidentId}.`,
        );
      }
    },

    async listOpenIncidents({ source, kind }) {
      return await listIncidents(db, { source, kind, statuses: ["open"] });
    },

    async listUnsettledIncidents({ source, kind }) {
      return await listIncidents(db, {
        source,
        kind,
        statuses: NON_TERMINAL_OPERATIONAL_INCIDENT_STATUSES,
      });
    },

    async listIncidentsInAnyStatus({ source, kind, windowEndFrom }) {
      return await listIncidents(db, {
        source,
        kind,
        statuses: undefined,
        windowEndFrom,
      });
    },

    async updateStatus({ incidentId, status }) {
      // Scoped to the non-terminal statuses so a second caller cannot re-settle
      // an incident that has already settled: the recovery observer runs on
      // every successful ingest, and a recovery must be posted only once.
      // `proposal_pending` is in that set on purpose, so a mapping proposal can
      // still move on to applied or dismissed.
      const updated = await db
        .update(operationalIncidents)
        .set({ status, updatedAt: sql`now()` })
        .where(
          and(
            eq(operationalIncidents.id, incidentId),
            inArray(operationalIncidents.status, [
              ...NON_TERMINAL_OPERATIONAL_INCIDENT_STATUSES,
            ]),
          ),
        )
        .returning({ id: operationalIncidents.id });

      return { updated: updated[0] !== undefined };
    },
  };
}

/**
 * The one read behind every list operation, so they cannot drift on which
 * columns they project or how they order — only on which rows they accept.
 *
 * `statuses: undefined` means every status, including the terminal ones.
 */
async function listIncidents(
  db: Database,
  input: {
    source: string;
    kind: OperationalIncidentKind | undefined;
    statuses: readonly OperationalIncidentStatus[] | undefined;
    windowEndFrom?: string;
  },
): Promise<readonly OpenOperationalIncident[]> {
  const { source, kind, statuses, windowEndFrom } = input;
  const conditions = [
    eq(operationalIncidents.source, source),
    ...(statuses === undefined
      ? []
      : [inArray(operationalIncidents.status, [...statuses])]),
    ...(kind === undefined ? [] : [eq(operationalIncidents.kind, kind)]),
    ...(windowEndFrom === undefined
      ? []
      : [gte(operationalIncidents.windowEnd, windowEndFrom)]),
  ];
  const rows = await db
    .select({
      id: operationalIncidents.id,
      kind: operationalIncidents.kind,
      source: operationalIncidents.source,
      windowStart: operationalIncidents.windowStart,
      windowEnd: operationalIncidents.windowEnd,
      classification: operationalIncidents.classification,
      slackChannelId: operationalIncidents.slackChannelId,
      slackThreadTs: operationalIncidents.slackThreadTs,
      evidence: operationalIncidents.evidence,
      createdAt: operationalIncidents.createdAt,
    })
    .from(operationalIncidents)
    .where(and(...conditions))
    .orderBy(desc(operationalIncidents.createdAt));

  return rows.map((row): OpenOperationalIncident => ({
    id: row.id,
    kind: requireOperationalIncidentKind(row.kind),
    source: row.source,
    window: toIncidentWindow(row.windowStart, row.windowEnd),
    classification: row.classification,
    slackChannelId: row.slackChannelId,
    slackThreadTs: row.slackThreadTs,
    evidence: parseIncidentEvidence(row.evidence),
    createdAt: row.createdAt,
  }));
}

function toIncidentWindow(
  start: string | null,
  end: string | null,
): OperationalIncidentWindow | null {
  // The window-consistency check constraint makes the mixed cases unreachable
  // in the database; this narrows the pair for callers regardless.
  if (start === null || end === null) return null;
  return { start, end };
}
