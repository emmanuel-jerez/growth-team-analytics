import { eq, inArray, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../db";
import {
  ingestRuns,
  intelligemsExperienceSnapshots,
  intelligemsMemberResolutionObservations,
  intelligemsSplitUrlMembers,
} from "../db/schema";
import {
  fetchCachedAdGroupAnnotationInput,
  invalidateAdGroupAnnotationInputCache,
} from "../intelligems-url-testing/ad-group-annotation-input-cache.server";
import type { IntelligemsUrlMappingComparisonDataset } from "../intelligems-url-testing/comparison.server";
import { createIntelligemsResolutionStateDao } from "../intelligems-url-testing/resolution-state.server";
import { createIntelligemsIngestDao } from "./intelligems-dao.server";
import {
  INTELLIGEMS_SOURCE,
  type IntelligemsSnapshotRow,
  type IntelligemsSplitUrlMemberRow,
} from "./intelligems-ingest.types";

const EXPERIENCE_ID = "123e4567-e89b-12d3-a456-426614174000";
const REUSED_EXPERIENCE_ID = "523e4567-e89b-12d3-a456-426614174000";
const DISAPPEARED_EXPERIENCE_ID = "423e4567-e89b-12d3-a456-426614174000";
const VARIATION_ID = "223e4567-e89b-12d3-a456-426614174000";
const REDIRECT_ID = "323e4567-e89b-12d3-a456-426614174000";

let runIds: string[] = [];

// Runs before each test as well: snapshot and observation cleanup is keyed
// by fixed experience ids, so a previous aborted run's leftover rows cannot
// poison the next run's seeds. Leftover ingest_runs rows from an aborted run
// are unreachable (the in-memory runIds are lost) but inert: every run-level
// assertion in this file is fenced by run id.
async function cleanupSeededRows(): Promise<void> {
  invalidateAdGroupAnnotationInputCache();
  await db
    .delete(intelligemsMemberResolutionObservations)
    .where(
      inArray(intelligemsMemberResolutionObservations.experienceId, [
        EXPERIENCE_ID,
        REUSED_EXPERIENCE_ID,
        DISAPPEARED_EXPERIENCE_ID,
      ]),
    );
  await db
    .delete(intelligemsExperienceSnapshots)
    .where(
      inArray(intelligemsExperienceSnapshots.experienceId, [
        EXPERIENCE_ID,
        REUSED_EXPERIENCE_ID,
        DISAPPEARED_EXPERIENCE_ID,
      ]),
    );
  if (runIds.length === 0) return;
  await db.delete(ingestRuns).where(inArray(ingestRuns.id, runIds));
  runIds = [];
}

beforeEach(async () => {
  await cleanupSeededRows();
});

afterEach(async () => {
  await cleanupSeededRows();
});

describe("Intelligems ingest DAO", () => {
  it("upserts snapshots, replaces scoped split URL members, and finalizes the run", async () => {
    const annotationInputLoader = vi.fn(async () => EMPTY_ANNOTATION_DATASET);
    await fetchCachedAdGroupAnnotationInput(db, annotationInputLoader);
    const dao = createIntelligemsIngestDao(db);
    const run = await dao.startRun({
      source: INTELLIGEMS_SOURCE,
      windowStart: "2026-07-07",
      windowEnd: "2026-07-07",
    });
    runIds.push(run.id);
    const fetchedAt = new Date("2026-07-07T19:00:00.000Z");

    const firstPersist = await dao.commitSuccess({
      runId: run.id,
      snapshots: [makeSnapshot(run.id, fetchedAt, "paused")],
      splitUrlMembers: [makeSplitUrlMember(run.id, fetchedAt)],
      sourceAsOf: fetchedAt,
    });
    expect(firstPersist).toEqual({
      experienceRowsWritten: 1,
      splitUrlMemberRowsWritten: 1,
      resolutionObservationRowsWritten: 0,
    });
    await fetchCachedAdGroupAnnotationInput(db, annotationInputLoader);
    expect(annotationInputLoader).toHaveBeenCalledTimes(2);

    const snapshots = await db
      .select({
        status: intelligemsExperienceSnapshots.status,
        lastIngestRunId: intelligemsExperienceSnapshots.lastIngestRunId,
      })
      .from(intelligemsExperienceSnapshots)
      .where(eq(intelligemsExperienceSnapshots.experienceId, EXPERIENCE_ID));
    expect(snapshots).toEqual([{ status: "paused", lastIngestRunId: run.id }]);

    const memberCount = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(intelligemsSplitUrlMembers)
      .where(eq(intelligemsSplitUrlMembers.experienceId, EXPERIENCE_ID));
    expect(memberCount[0]?.count).toBe(1);

    const runs = await db
      .select({
        status: ingestRuns.status,
        rowsWritten: ingestRuns.rowsWritten,
      })
      .from(ingestRuns)
      .where(eq(ingestRuns.id, run.id));
    expect(runs).toEqual([{ status: "succeeded", rowsWritten: 2 }]);
  });

  it("commits capture observations with the run and preserves the last live success across member refreshes", async () => {
    const dao = createIntelligemsIngestDao(db);
    const resolutionDao = createIntelligemsResolutionStateDao(db);
    const firstRun = await dao.startRun({
      source: INTELLIGEMS_SOURCE,
      windowStart: "2026-07-07",
      windowEnd: "2026-07-07",
    });
    runIds.push(firstRun.id);
    const firstFetchedAt = new Date("2026-07-07T19:00:00.000Z");

    const firstPersist = await dao.commitSuccess({
      runId: firstRun.id,
      snapshots: [makeSnapshot(firstRun.id, firstFetchedAt, "started")],
      splitUrlMembers: [makeSplitUrlMember(firstRun.id, firstFetchedAt)],
      resolutionObservations: [
        {
          experienceId: EXPERIENCE_ID,
          variationId: VARIATION_ID,
          redirectId: REDIRECT_ID,
          ingestRunId: firstRun.id,
          effectiveUrl: "https://amazon.beautyco.example/nc10-v2",
          captureStatus: "captured_tag",
          urlGeniusUrl: "https://geni.us/nc10-v2",
          finalAllowedUrl:
            "https://www.amazon.com/dp/TEST?maas=maas_adg_nc10_v2",
          attributionTag: "maas_adg_nc10_v2",
          resolutionMethod: "live_http",
          sanitizedEvidence: { supportedLinkCount: 1 },
          observedAt: firstFetchedAt,
          liveCapture: true,
        },
      ],
      sourceAsOf: firstFetchedAt,
    });
    expect(firstPersist.resolutionObservationRowsWritten).toBe(1);

    const secondRun = await dao.startRun({
      source: INTELLIGEMS_SOURCE,
      windowStart: "2026-07-08",
      windowEnd: "2026-07-08",
    });
    runIds.push(secondRun.id);
    const secondFetchedAt = new Date("2026-07-08T19:00:00.000Z");
    await dao.commitSuccess({
      runId: secondRun.id,
      snapshots: [makeSnapshot(secondRun.id, secondFetchedAt, "started")],
      splitUrlMembers: [makeSplitUrlMember(secondRun.id, secondFetchedAt)],
      resolutionObservations: [
        {
          experienceId: EXPERIENCE_ID,
          variationId: VARIATION_ID,
          redirectId: REDIRECT_ID,
          ingestRunId: secondRun.id,
          effectiveUrl: "https://amazon.beautyco.example/nc10-v2",
          captureStatus: "failed",
          resolutionMethod: "live_http",
          sanitizedEvidence: { landingStatus: 404 },
          observedAt: secondFetchedAt,
          liveCapture: true,
          errorCode: "http_error",
        },
      ],
      sourceAsOf: secondFetchedAt,
    });

    const observations = await db
      .select({
        ingestRunId: intelligemsMemberResolutionObservations.ingestRunId,
        captureStatus: intelligemsMemberResolutionObservations.captureStatus,
      })
      .from(intelligemsMemberResolutionObservations)
      .where(
        eq(intelligemsMemberResolutionObservations.experienceId, EXPERIENCE_ID),
      );
    expect(observations).toEqual(
      expect.arrayContaining([
        { ingestRunId: firstRun.id, captureStatus: "captured_tag" },
        { ingestRunId: secondRun.id, captureStatus: "failed" },
      ]),
    );

    const lastSuccess = await resolutionDao.loadLastSuccessfulLiveCapture({
      experienceId: EXPERIENCE_ID,
      variationId: VARIATION_ID,
      redirectId: REDIRECT_ID,
    });
    expect(lastSuccess?.ingestRunId).toBe(firstRun.id);
    expect(lastSuccess?.attributionTag).toBe("maas_adg_nc10_v2");
  });

  it("keeps latest rows on the previous succeeded run when a replacement member write fails", async () => {
    const dao = createIntelligemsIngestDao(db);
    const succeededRun = await dao.startRun({
      source: INTELLIGEMS_SOURCE,
      windowStart: "2026-07-07",
      windowEnd: "2026-07-07",
    });
    runIds.push(succeededRun.id);
    const fetchedAt = new Date("2026-07-07T19:00:00.000Z");

    await dao.commitSuccess({
      runId: succeededRun.id,
      snapshots: [makeSnapshot(succeededRun.id, fetchedAt, "started")],
      splitUrlMembers: [makeSplitUrlMember(succeededRun.id, fetchedAt)],
      sourceAsOf: fetchedAt,
    });

    const failedRun = await dao.startRun({
      source: INTELLIGEMS_SOURCE,
      windowStart: "2026-07-07",
      windowEnd: "2026-07-07",
    });
    runIds.push(failedRun.id);

    await expect(
      dao.commitSuccess({
        runId: failedRun.id,
        snapshots: [makeSnapshot(failedRun.id, fetchedAt, "paused")],
        splitUrlMembers: [
          {
            ...makeSplitUrlMember(failedRun.id, fetchedAt),
            splitPercentage: "150.00",
          },
        ],
        sourceAsOf: fetchedAt,
      }),
    ).rejects.toThrow();
    await dao.commitFailure({
      runId: failedRun.id,
      errorMessage: "replacement member write failed",
    });

    const snapshots = await db
      .select({
        status: intelligemsExperienceSnapshots.status,
        lastIngestRunId: intelligemsExperienceSnapshots.lastIngestRunId,
      })
      .from(intelligemsExperienceSnapshots)
      .where(eq(intelligemsExperienceSnapshots.experienceId, EXPERIENCE_ID));
    expect(snapshots).toEqual([
      { status: "started", lastIngestRunId: succeededRun.id },
    ]);

    const memberCount = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(intelligemsSplitUrlMembers)
      .where(eq(intelligemsSplitUrlMembers.experienceId, EXPERIENCE_ID));
    expect(memberCount[0]?.count).toBe(1);

    const runs = await db
      .select({
        id: ingestRuns.id,
        status: ingestRuns.status,
        rowsWritten: ingestRuns.rowsWritten,
        errorMessage: ingestRuns.errorMessage,
      })
      .from(ingestRuns)
      .where(inArray(ingestRuns.id, [succeededRun.id, failedRun.id]));
    expect(runs).toEqual(
      expect.arrayContaining([
        {
          id: succeededRun.id,
          status: "succeeded",
          rowsWritten: 2,
          errorMessage: null,
        },
        {
          id: failedRun.id,
          status: "failed",
          rowsWritten: 0,
          errorMessage: "replacement member write failed",
        },
      ]),
    );
  });

  it("removes snapshots and members omitted from the latest successful full sync", async () => {
    const dao = createIntelligemsIngestDao(db);
    const firstRun = await dao.startRun({
      source: INTELLIGEMS_SOURCE,
      windowStart: "2026-07-07",
      windowEnd: "2026-07-07",
    });
    runIds.push(firstRun.id);
    const fetchedAt = new Date("2026-07-07T19:00:00.000Z");

    await dao.commitSuccess({
      runId: firstRun.id,
      snapshots: [
        makeSnapshot(firstRun.id, fetchedAt, "started", EXPERIENCE_ID),
        makeSnapshot(
          firstRun.id,
          fetchedAt,
          "started",
          DISAPPEARED_EXPERIENCE_ID,
        ),
      ],
      splitUrlMembers: [
        makeSplitUrlMember(firstRun.id, fetchedAt, EXPERIENCE_ID),
        makeSplitUrlMember(firstRun.id, fetchedAt, DISAPPEARED_EXPERIENCE_ID),
      ],
      sourceAsOf: fetchedAt,
    });

    const secondRun = await dao.startRun({
      source: INTELLIGEMS_SOURCE,
      windowStart: "2026-07-07",
      windowEnd: "2026-07-07",
    });
    runIds.push(secondRun.id);

    await dao.commitSuccess({
      runId: secondRun.id,
      snapshots: [makeSnapshot(secondRun.id, fetchedAt, "paused")],
      splitUrlMembers: [],
      sourceAsOf: fetchedAt,
    });

    const snapshots = await db
      .select({
        experienceId: intelligemsExperienceSnapshots.experienceId,
        status: intelligemsExperienceSnapshots.status,
        lastIngestRunId: intelligemsExperienceSnapshots.lastIngestRunId,
      })
      .from(intelligemsExperienceSnapshots)
      .where(
        inArray(intelligemsExperienceSnapshots.experienceId, [
          EXPERIENCE_ID,
          DISAPPEARED_EXPERIENCE_ID,
        ]),
      );
    expect(snapshots).toEqual([
      {
        experienceId: EXPERIENCE_ID,
        status: "paused",
        lastIngestRunId: secondRun.id,
      },
    ]);

    const memberCount = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(intelligemsSplitUrlMembers)
      .where(
        inArray(intelligemsSplitUrlMembers.experienceId, [
          EXPERIENCE_ID,
          DISAPPEARED_EXPERIENCE_ID,
        ]),
      );
    expect(memberCount[0]?.count).toBe(0);
  });

  it("refreshes changed rows, retains seen reused rows, and deletes omitted rows", async () => {
    const dao = createIntelligemsIngestDao(db);
    const firstRun = await dao.startRun({
      source: INTELLIGEMS_SOURCE,
      windowStart: "2026-07-07",
      windowEnd: "2026-07-07",
    });
    runIds.push(firstRun.id);
    const firstFetchedAt = new Date("2026-07-07T19:00:00.000Z");

    await dao.commitSuccess({
      runId: firstRun.id,
      snapshots: [
        makeSnapshot(firstRun.id, firstFetchedAt, "started", EXPERIENCE_ID),
        makeSnapshot(
          firstRun.id,
          firstFetchedAt,
          "started",
          REUSED_EXPERIENCE_ID,
        ),
        makeSnapshot(
          firstRun.id,
          firstFetchedAt,
          "started",
          DISAPPEARED_EXPERIENCE_ID,
        ),
      ],
      splitUrlMembers: [
        makeSplitUrlMember(firstRun.id, firstFetchedAt, EXPERIENCE_ID),
        makeSplitUrlMember(firstRun.id, firstFetchedAt, REUSED_EXPERIENCE_ID),
        makeSplitUrlMember(
          firstRun.id,
          firstFetchedAt,
          DISAPPEARED_EXPERIENCE_ID,
        ),
      ],
      sourceAsOf: firstFetchedAt,
    });

    const secondRun = await dao.startRun({
      source: INTELLIGEMS_SOURCE,
      windowStart: "2026-07-08",
      windowEnd: "2026-07-08",
    });
    runIds.push(secondRun.id);
    const secondFetchedAt = new Date("2026-07-08T19:00:00.000Z");

    await dao.commitSuccess({
      runId: secondRun.id,
      snapshots: [
        makeSnapshot(secondRun.id, secondFetchedAt, "paused", EXPERIENCE_ID),
      ],
      splitUrlMembers: [
        makeSplitUrlMember(secondRun.id, secondFetchedAt, EXPERIENCE_ID),
      ],
      seenExperienceIds: [EXPERIENCE_ID, REUSED_EXPERIENCE_ID],
      sourceAsOf: secondFetchedAt,
    });

    const snapshots = await db
      .select({
        experienceId: intelligemsExperienceSnapshots.experienceId,
        status: intelligemsExperienceSnapshots.status,
        lastIngestRunId: intelligemsExperienceSnapshots.lastIngestRunId,
      })
      .from(intelligemsExperienceSnapshots)
      .where(
        inArray(intelligemsExperienceSnapshots.experienceId, [
          EXPERIENCE_ID,
          REUSED_EXPERIENCE_ID,
          DISAPPEARED_EXPERIENCE_ID,
        ]),
      );
    expect(snapshots).toEqual(
      expect.arrayContaining([
        {
          experienceId: EXPERIENCE_ID,
          status: "paused",
          lastIngestRunId: secondRun.id,
        },
        {
          experienceId: REUSED_EXPERIENCE_ID,
          status: "started",
          lastIngestRunId: firstRun.id,
        },
      ]),
    );
    expect(snapshots).toHaveLength(2);

    const members = await db
      .select({
        experienceId: intelligemsSplitUrlMembers.experienceId,
        ingestRunId: intelligemsSplitUrlMembers.ingestRunId,
      })
      .from(intelligemsSplitUrlMembers)
      .where(
        inArray(intelligemsSplitUrlMembers.experienceId, [
          EXPERIENCE_ID,
          REUSED_EXPERIENCE_ID,
          DISAPPEARED_EXPERIENCE_ID,
        ]),
      );
    expect(members).toEqual(
      expect.arrayContaining([
        { experienceId: EXPERIENCE_ID, ingestRunId: secondRun.id },
        { experienceId: REUSED_EXPERIENCE_ID, ingestRunId: firstRun.id },
      ]),
    );
    expect(members).toHaveLength(2);
  });

  it("clears current-state tables when a successful full sync returns no experiences", async () => {
    const dao = createIntelligemsIngestDao(db);
    const firstRun = await dao.startRun({
      source: INTELLIGEMS_SOURCE,
      windowStart: "2026-07-07",
      windowEnd: "2026-07-07",
    });
    runIds.push(firstRun.id);
    const fetchedAt = new Date("2026-07-07T19:00:00.000Z");

    await dao.commitSuccess({
      runId: firstRun.id,
      snapshots: [makeSnapshot(firstRun.id, fetchedAt, "started")],
      splitUrlMembers: [makeSplitUrlMember(firstRun.id, fetchedAt)],
      sourceAsOf: fetchedAt,
    });

    const secondRun = await dao.startRun({
      source: INTELLIGEMS_SOURCE,
      windowStart: "2026-07-07",
      windowEnd: "2026-07-07",
    });
    runIds.push(secondRun.id);

    await dao.commitSuccess({
      runId: secondRun.id,
      snapshots: [],
      splitUrlMembers: [],
      sourceAsOf: null,
    });

    const snapshotCount = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(intelligemsExperienceSnapshots);
    expect(snapshotCount[0]?.count).toBe(0);

    const memberCount = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(intelligemsSplitUrlMembers);
    expect(memberCount[0]?.count).toBe(0);

    const runs = await db
      .select({
        status: ingestRuns.status,
        rowsWritten: ingestRuns.rowsWritten,
      })
      .from(ingestRuns)
      .where(eq(ingestRuns.id, secondRun.id));
    expect(runs).toEqual([{ status: "succeeded", rowsWritten: 0 }]);
  });
});

const EMPTY_ANNOTATION_DATASET: IntelligemsUrlMappingComparisonDataset = {
  comparison: {
    experiences: [],
    rows: [],
    totals: {
      experienceCount: 0,
      rowCount: 0,
      mismatchedRowCount: 0,
      suggestedActionCount: 0,
    },
  },
  metaAdGroupUrlMappings: [],
};

function makeSnapshot(
  runId: string,
  fetchedAt: Date,
  status: "started" | "paused",
  experienceId = EXPERIENCE_ID,
): IntelligemsSnapshotRow {
  return {
    experienceId,
    name: "NC URL Test",
    type: "content/url",
    category: "experiment",
    status,
    startedAt: fetchedAt,
    pausedAt: status === "paused" ? fetchedAt : null,
    endedAt: null,
    lastUpdatedAt: fetchedAt,
    fetchedAt,
    rawPayload: { id: experienceId, status },
    syncStatus: "synced",
    syncErrorMessage: null,
    lastIngestRunId: runId,
  };
}

function makeSplitUrlMember(
  runId: string,
  fetchedAt: Date,
  experienceId = EXPERIENCE_ID,
): IntelligemsSplitUrlMemberRow {
  return {
    experienceId,
    variationId: VARIATION_ID,
    redirectId: REDIRECT_ID,
    variationName: "Variant",
    isControl: false,
    splitPercentage: "50.00",
    displayOrder: 2,
    redirectGroup: 1,
    originUrl: "https://amazon.beautyco.example/nc10",
    destinationUrl: "https://amazon.beautyco.example/nc10-v2",
    queryParams: [{ key: "utm_source", value: "meta" }],
    redirectType: "fullReplacement",
    filterType: "matchesExactly",
    redirectOnce: true,
    skip: false,
    normalizedOriginUrl: "https://amazon.beautyco.example/nc10",
    normalizedDestinationUrl: "https://amazon.beautyco.example/nc10-v2",
    fetchedAt,
    ingestRunId: runId,
  };
}
