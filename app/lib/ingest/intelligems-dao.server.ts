import { and, eq, inArray, notInArray, sql } from "drizzle-orm";
import type { Database, NewIntelligemsSplitUrlMember } from "../db";
import {
  ingestRuns,
  intelligemsExperienceSnapshots,
  intelligemsMemberResolutionObservations,
  intelligemsSplitUrlMembers,
} from "../db/schema";
import { SUCCESSFUL_INTELLIGEMS_RESOLUTION_CAPTURE_STATUSES } from "../intelligems-url-testing/resolution-state";
import type { AppendIntelligemsResolutionObservationInput } from "../intelligems-url-testing/resolution-state.types";
import type {
  IntelligemsIngestDao,
  IntelligemsSnapshotRow,
  IntelligemsSplitUrlMemberRow,
} from "./intelligems-ingest.types";
import { invalidateAdGroupAnnotationInputCache } from "../intelligems-url-testing/ad-group-annotation-input-cache.server";

const SPLIT_MEMBER_INSERT_BATCH_SIZE = 250;
const RESOLUTION_OBSERVATION_INSERT_BATCH_SIZE = 250;

export function createIntelligemsIngestDao(db: Database): IntelligemsIngestDao {
  return {
    async loadExperienceVersions() {
      const rows = await db
        .select({
          experienceId: intelligemsExperienceSnapshots.experienceId,
          status: intelligemsExperienceSnapshots.status,
          lastUpdatedAt: intelligemsExperienceSnapshots.lastUpdatedAt,
          fetchedAt: intelligemsExperienceSnapshots.fetchedAt,
        })
        .from(intelligemsExperienceSnapshots);
      return rows.flatMap((row) =>
        row.status === "pending" ||
        row.status === "started" ||
        row.status === "ended" ||
        row.status === "paused"
          ? [{ ...row, status: row.status }]
          : [],
      );
    },

    async loadResolutionCandidates(experienceIds) {
      if (experienceIds.length === 0) return [];
      const rows = await db
        .select({
          experienceId: intelligemsExperienceSnapshots.experienceId,
          status: intelligemsExperienceSnapshots.status,
          variationId: intelligemsSplitUrlMembers.variationId,
          redirectId: intelligemsSplitUrlMembers.redirectId,
          isControl: intelligemsSplitUrlMembers.isControl,
          skip: intelligemsSplitUrlMembers.skip,
          normalizedOriginUrl: intelligemsSplitUrlMembers.normalizedOriginUrl,
          normalizedDestinationUrl:
            intelligemsSplitUrlMembers.normalizedDestinationUrl,
        })
        .from(intelligemsExperienceSnapshots)
        .innerJoin(
          intelligemsSplitUrlMembers,
          eq(
            intelligemsSplitUrlMembers.experienceId,
            intelligemsExperienceSnapshots.experienceId,
          ),
        )
        .where(
          and(
            inArray(intelligemsExperienceSnapshots.experienceId, [
              ...experienceIds,
            ]),
            eq(intelligemsExperienceSnapshots.type, "content/url"),
            inArray(intelligemsExperienceSnapshots.status, [
              "started",
              "ended",
            ]),
          ),
        );
      return rows.flatMap((row) =>
        row.status === "started" || row.status === "ended"
          ? [{ ...row, status: row.status }]
          : [],
      );
    },

    async loadSuccessfulLiveCaptureKeys(experienceIds) {
      if (experienceIds.length === 0) return [];
      return db
        .selectDistinct({
          experienceId: intelligemsMemberResolutionObservations.experienceId,
          variationId: intelligemsMemberResolutionObservations.variationId,
          redirectId: intelligemsMemberResolutionObservations.redirectId,
        })
        .from(intelligemsMemberResolutionObservations)
        .where(
          and(
            inArray(intelligemsMemberResolutionObservations.experienceId, [
              ...experienceIds,
            ]),
            eq(intelligemsMemberResolutionObservations.liveCapture, true),
            inArray(
              intelligemsMemberResolutionObservations.captureStatus,
              SUCCESSFUL_INTELLIGEMS_RESOLUTION_CAPTURE_STATUSES,
            ),
          ),
        );
    },

    async startRun({ source, windowStart, windowEnd }) {
      const inserted = await db
        .insert(ingestRuns)
        .values({
          source,
          windowStart,
          windowEnd,
          status: "running",
        })
        .returning({ id: ingestRuns.id });
      const row = inserted[0];
      if (row === undefined) {
        throw new Error(
          "ingest_runs insert returned no rows; cannot proceed without a run id.",
        );
      }
      return { id: row.id };
    },

    async commitSuccess({
      runId,
      snapshots,
      splitUrlMembers,
      seenExperienceIds: providedSeenExperienceIds,
      resolutionObservations = [],
      sourceAsOf,
    }) {
      const seenExperienceIds =
        providedSeenExperienceIds ??
        snapshots.map(
          (snapshot: IntelligemsSnapshotRow): string => snapshot.experienceId,
        );
      if (seenExperienceIds.length === 0) {
        const deleteStaleSnapshots = db.delete(intelligemsExperienceSnapshots);
        const insertResolutionObservations = chunkRows(
          resolutionObservations,
          RESOLUTION_OBSERVATION_INSERT_BATCH_SIZE,
        ).map((chunk) =>
          db
            .insert(intelligemsMemberResolutionObservations)
            .values(chunk.map(toNewResolutionObservation)),
        );
        const finalizeRun = db
          .update(ingestRuns)
          .set({
            status: "succeeded",
            rowsWritten: resolutionObservations.length,
            finishedAt: new Date(),
            sourceAsOf,
            errorMessage: null,
          })
          .where(eq(ingestRuns.id, runId));
        await db.batch([
          deleteStaleSnapshots,
          ...insertResolutionObservations,
          finalizeRun,
        ]);
        invalidateAdGroupAnnotationInputCache();
        return {
          experienceRowsWritten: 0,
          splitUrlMemberRowsWritten: 0,
          resolutionObservationRowsWritten: resolutionObservations.length,
        };
      }

      const refreshedExperienceIds = snapshots.map(
        (snapshot: IntelligemsSnapshotRow): string => snapshot.experienceId,
      );

      const deleteScopedMembers =
        refreshedExperienceIds.length === 0
          ? null
          : db
              .delete(intelligemsSplitUrlMembers)
              .where(
                inArray(
                  intelligemsSplitUrlMembers.experienceId,
                  refreshedExperienceIds,
                ),
              );

      const deleteStaleSnapshots = db
        .delete(intelligemsExperienceSnapshots)
        .where(
          notInArray(
            intelligemsExperienceSnapshots.experienceId,
            seenExperienceIds,
          ),
        );

      const upsertSnapshots =
        snapshots.length === 0
          ? null
          : db
              .insert(intelligemsExperienceSnapshots)
              .values(
                snapshots.map((snapshot: IntelligemsSnapshotRow) => ({
                  experienceId: snapshot.experienceId,
                  name: snapshot.name,
                  type: snapshot.type,
                  category: snapshot.category,
                  status: snapshot.status,
                  startedAt: snapshot.startedAt,
                  pausedAt: snapshot.pausedAt,
                  endedAt: snapshot.endedAt,
                  lastUpdatedAt: snapshot.lastUpdatedAt,
                  fetchedAt: snapshot.fetchedAt,
                  rawPayload: snapshot.rawPayload,
                  syncStatus: snapshot.syncStatus,
                  syncErrorMessage: snapshot.syncErrorMessage,
                  lastIngestRunId: snapshot.lastIngestRunId,
                })),
              )
              .onConflictDoUpdate({
                target: intelligemsExperienceSnapshots.experienceId,
                set: {
                  name: sql`excluded.name`,
                  type: sql`excluded.type`,
                  category: sql`excluded.category`,
                  status: sql`excluded.status`,
                  startedAt: sql`excluded.started_at`,
                  pausedAt: sql`excluded.paused_at`,
                  endedAt: sql`excluded.ended_at`,
                  lastUpdatedAt: sql`excluded.last_updated_at`,
                  fetchedAt: sql`excluded.fetched_at`,
                  rawPayload: sql`excluded.raw_payload`,
                  syncStatus: sql`excluded.sync_status`,
                  syncErrorMessage: sql`excluded.sync_error_message`,
                  lastIngestRunId: sql`excluded.last_ingest_run_id`,
                },
              });

      const insertMembers = chunkRows(
        splitUrlMembers,
        SPLIT_MEMBER_INSERT_BATCH_SIZE,
      ).map((chunk: IntelligemsSplitUrlMemberRow[]) =>
        db
          .insert(intelligemsSplitUrlMembers)
          .values(chunk.map(toNewSplitUrlMember))
          .onConflictDoUpdate({
            target: [
              intelligemsSplitUrlMembers.experienceId,
              intelligemsSplitUrlMembers.variationId,
              intelligemsSplitUrlMembers.redirectId,
            ],
            set: {
              variationName: sql`excluded.variation_name`,
              isControl: sql`excluded.is_control`,
              splitPercentage: sql`excluded.split_percentage`,
              displayOrder: sql`excluded.display_order`,
              redirectGroup: sql`excluded.redirect_group`,
              originUrl: sql`excluded.origin_url`,
              destinationUrl: sql`excluded.destination_url`,
              queryParams: sql`excluded.query_params`,
              redirectType: sql`excluded.redirect_type`,
              filterType: sql`excluded.filter_type`,
              redirectOnce: sql`excluded.redirect_once`,
              skip: sql`excluded.skip`,
              normalizedOriginUrl: sql`excluded.normalized_origin_url`,
              normalizedDestinationUrl: sql`excluded.normalized_destination_url`,
              fetchedAt: sql`excluded.fetched_at`,
              ingestRunId: sql`excluded.ingest_run_id`,
            },
          }),
      );
      const insertResolutionObservations = chunkRows(
        resolutionObservations,
        RESOLUTION_OBSERVATION_INSERT_BATCH_SIZE,
      ).map((chunk) =>
        db
          .insert(intelligemsMemberResolutionObservations)
          .values(chunk.map(toNewResolutionObservation)),
      );

      const finalizeRun = db
        .update(ingestRuns)
        .set({
          status: "succeeded",
          rowsWritten:
            snapshots.length +
            splitUrlMembers.length +
            resolutionObservations.length,
          finishedAt: new Date(),
          sourceAsOf,
          errorMessage: null,
        })
        .where(eq(ingestRuns.id, runId));

      await db.batch([
        deleteStaleSnapshots,
        ...(deleteScopedMembers === null ? [] : [deleteScopedMembers]),
        ...(upsertSnapshots === null ? [] : [upsertSnapshots]),
        ...insertMembers,
        ...insertResolutionObservations,
        finalizeRun,
      ]);
      invalidateAdGroupAnnotationInputCache();

      return {
        experienceRowsWritten: snapshots.length,
        splitUrlMemberRowsWritten: splitUrlMembers.length,
        resolutionObservationRowsWritten: resolutionObservations.length,
      };
    },

    async commitFailure({ runId, errorMessage }) {
      await db
        .update(ingestRuns)
        .set({
          status: "failed",
          finishedAt: new Date(),
          errorMessage,
        })
        .where(eq(ingestRuns.id, runId));
    },
  };
}

function toNewResolutionObservation(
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
    ...(input.observedAt === undefined ? {} : { observedAt: input.observedAt }),
    liveCapture: input.liveCapture,
    errorCode: input.errorCode ?? null,
  };
}

function toNewSplitUrlMember(
  row: IntelligemsSplitUrlMemberRow,
): NewIntelligemsSplitUrlMember {
  return {
    experienceId: row.experienceId,
    variationId: row.variationId,
    redirectId: row.redirectId,
    variationName: row.variationName,
    isControl: row.isControl,
    splitPercentage: row.splitPercentage,
    displayOrder: row.displayOrder,
    redirectGroup: row.redirectGroup,
    originUrl: row.originUrl,
    destinationUrl: row.destinationUrl,
    queryParams: row.queryParams,
    redirectType: row.redirectType,
    filterType: row.filterType,
    redirectOnce: row.redirectOnce,
    skip: row.skip,
    normalizedOriginUrl: row.normalizedOriginUrl,
    normalizedDestinationUrl: row.normalizedDestinationUrl,
    fetchedAt: row.fetchedAt,
    ingestRunId: row.ingestRunId,
  };
}

function chunkRows<T>(rows: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < rows.length; i += size) {
    chunks.push(rows.slice(i, i + size));
  }
  return chunks;
}
