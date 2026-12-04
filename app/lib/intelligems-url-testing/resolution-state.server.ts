import { and, desc, eq, inArray, sql } from "drizzle-orm";

import type { Database } from "../db";
import {
  intelligemsAutomationAttempts,
  intelligemsExperienceDispositions,
  intelligemsMemberResolutionObservations,
} from "../db/schema";
import {
  initialIntelligemsNotificationStatus,
  SUCCESSFUL_INTELLIGEMS_RESOLUTION_CAPTURE_STATUSES,
} from "./resolution-state";
import type {
  AppendIntelligemsExperienceDispositionInput,
  AppendIntelligemsResolutionObservationInput,
  IntelligemsResolutionStateDao,
} from "./resolution-state.types";

export function createIntelligemsResolutionStateDao(
  db: Database,
): IntelligemsResolutionStateDao {
  return {
    async appendObservation(input) {
      const rows = await db
        .insert(intelligemsMemberResolutionObservations)
        .values(toResolutionObservationRow(input))
        .returning();

      return requireRow(rows, "resolution observation");
    },

    async loadLastSuccessfulLiveCapture({
      experienceId,
      variationId,
      redirectId,
    }) {
      const rows = await db
        .select()
        .from(intelligemsMemberResolutionObservations)
        .where(
          and(
            eq(
              intelligemsMemberResolutionObservations.experienceId,
              experienceId,
            ),
            eq(
              intelligemsMemberResolutionObservations.variationId,
              variationId,
            ),
            eq(intelligemsMemberResolutionObservations.redirectId, redirectId),
            eq(intelligemsMemberResolutionObservations.liveCapture, true),
            inArray(
              intelligemsMemberResolutionObservations.captureStatus,
              SUCCESSFUL_INTELLIGEMS_RESOLUTION_CAPTURE_STATUSES,
            ),
          ),
        )
        .orderBy(
          desc(intelligemsMemberResolutionObservations.observedAt),
          desc(intelligemsMemberResolutionObservations.createdAt),
        )
        .limit(1);

      return rows[0] ?? null;
    },

    async appendDisposition(input) {
      const rows = await db
        .insert(intelligemsExperienceDispositions)
        .values(toExperienceDispositionRow(input))
        .returning();

      return requireRow(rows, "experience disposition");
    },

    async loadCurrentDisposition(experienceId) {
      const rows = await db
        .select()
        .from(intelligemsExperienceDispositions)
        .where(eq(intelligemsExperienceDispositions.experienceId, experienceId))
        .orderBy(
          desc(intelligemsExperienceDispositions.createdAt),
          desc(intelligemsExperienceDispositions.id),
        )
        .limit(1);

      return rows[0] ?? null;
    },

    async recordAttempt(input) {
      const observedAt = input.observedAt ?? new Date();
      const updatedAt = new Date();
      const rows = await db
        .insert(intelligemsAutomationAttempts)
        .values({
          experienceId: input.experienceId,
          result: input.result,
          reasonCode: input.reasonCode ?? null,
          fingerprint: input.fingerprint,
          firstObservedAt: observedAt,
          lastObservedAt: observedAt,
          lastIngestRunId: input.lastIngestRunId ?? null,
          notificationStatus:
            input.notificationStatus ??
            initialIntelligemsNotificationStatus(input.result),
          updatedAt,
        })
        .onConflictDoUpdate({
          target: [
            intelligemsAutomationAttempts.experienceId,
            intelligemsAutomationAttempts.fingerprint,
          ],
          set: {
            result: sql`excluded.result`,
            reasonCode: sql`excluded.reason_code`,
            firstObservedAt: sql`LEAST(${intelligemsAutomationAttempts.firstObservedAt}, excluded.first_observed_at)`,
            lastObservedAt: sql`GREATEST(${intelligemsAutomationAttempts.lastObservedAt}, excluded.last_observed_at)`,
            occurrenceCount: sql`${intelligemsAutomationAttempts.occurrenceCount} + 1`,
            lastIngestRunId: sql`COALESCE(excluded.last_ingest_run_id, ${intelligemsAutomationAttempts.lastIngestRunId})`,
            updatedAt: sql`excluded.updated_at`,
          },
        })
        .returning();

      return requireRow(rows, "automation attempt");
    },

    async updateAttemptNotification(input) {
      const rows = await db
        .update(intelligemsAutomationAttempts)
        .set({
          notificationStatus: input.notificationStatus,
          notifiedAt: input.notifiedAt ?? null,
          updatedAt: new Date(),
        })
        .where(eq(intelligemsAutomationAttempts.id, input.attemptId))
        .returning();

      return requireRow(rows, "automation attempt notification update");
    },
  };
}

function toResolutionObservationRow(
  input: AppendIntelligemsResolutionObservationInput,
): typeof intelligemsMemberResolutionObservations.$inferInsert {
  return {
    experienceId: input.experienceId,
    variationId: input.variationId,
    redirectId: input.redirectId,
    ingestRunId: input.ingestRunId,
    effectiveUrl: input.effectiveUrl,
    captureStatus: input.captureStatus,
    urlGeniusUrl: input.urlGeniusUrl ?? null,
    finalAllowedUrl: input.finalAllowedUrl ?? null,
    attributionTag: input.attributionTag ?? null,
    amazonAttributionCampaignName: input.amazonAttributionCampaignName ?? null,
    amazonAttributionAdGroupName: input.amazonAttributionAdGroupName ?? null,
    amazonAttributionKey: input.amazonAttributionKey ?? null,
    canonicalAdGroupKey: input.canonicalAdGroupKey ?? null,
    resolutionMethod: input.resolutionMethod ?? null,
    sanitizedEvidence: input.sanitizedEvidence ?? {},
    observedAt: input.observedAt,
    liveCapture: input.liveCapture,
    errorCode: input.errorCode ?? null,
  };
}

function toExperienceDispositionRow(
  input: AppendIntelligemsExperienceDispositionInput,
): typeof intelligemsExperienceDispositions.$inferInsert {
  return {
    experienceId: input.experienceId,
    disposition: input.disposition,
    reason: input.reason,
    actorKind: input.actorKind,
    actorClerkUserId: input.actorClerkUserId ?? null,
    actorEmail: input.actorEmail ?? null,
    createdAt: input.createdAt,
  };
}

function requireRow<Row>(rows: Row[], description: string): Row {
  const row = rows[0];
  if (row === undefined) {
    throw new Error(`Expected ${description} write to return a row.`);
  }
  return row;
}
