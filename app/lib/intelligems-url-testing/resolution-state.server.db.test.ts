import { eq, inArray, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { db } from "../db";
import {
  channels,
  croSplitTestMembers,
  croSplitTests,
  ingestRuns,
  intelligemsAutomationAttempts,
  intelligemsExperienceDispositions,
  intelligemsExperienceSnapshots,
  intelligemsMemberResolutionObservations,
  intelligemsSplitUrlMembers,
  products,
} from "../db/schema";
import { createCroSplitTestAdminDao } from "../cro-split-tests/admin.server";
import { createIntelligemsResolutionStateDao } from "./resolution-state.server";

const TEST_PREFIX = "db-intelligems-resolution-state";
const EXPERIENCE_ID = `${TEST_PREFIX}-experience`;
const SECOND_EXPERIENCE_ID = `${TEST_PREFIX}-second-experience`;
const VARIATION_ID = `${TEST_PREFIX}-variation`;
const REDIRECT_ID = `${TEST_PREFIX}-redirect`;
const PRODUCT_SLUG = "db_test_intelligems_resolution_state";
const CONTROL_URL = "https://example.com/intelligems-resolution-control";
const VARIANT_URL = "https://example.com/intelligems-resolution-variant";

let runIds: string[] = [];
let croTestIds: string[] = [];

beforeEach(async () => {
  await db
    .insert(channels)
    .values({ slug: "meta", displayName: "Meta" })
    .onConflictDoNothing();
  await db
    .insert(products)
    .values({
      slug: PRODUCT_SLUG,
      displayName: "DB test Intelligems resolution state",
    })
    .onConflictDoNothing();
});

afterEach(async () => {
  await db
    .delete(intelligemsMemberResolutionObservations)
    .where(
      inArray(intelligemsMemberResolutionObservations.experienceId, [
        EXPERIENCE_ID,
        SECOND_EXPERIENCE_ID,
      ]),
    );
  await db
    .delete(intelligemsAutomationAttempts)
    .where(
      inArray(intelligemsAutomationAttempts.experienceId, [
        EXPERIENCE_ID,
        SECOND_EXPERIENCE_ID,
      ]),
    );
  await db
    .delete(intelligemsExperienceDispositions)
    .where(
      inArray(intelligemsExperienceDispositions.experienceId, [
        EXPERIENCE_ID,
        SECOND_EXPERIENCE_ID,
      ]),
    );
  await db
    .delete(intelligemsExperienceSnapshots)
    .where(
      inArray(intelligemsExperienceSnapshots.experienceId, [
        EXPERIENCE_ID,
        SECOND_EXPERIENCE_ID,
      ]),
    );
  if (croTestIds.length > 0) {
    await db.delete(croSplitTests).where(inArray(croSplitTests.id, croTestIds));
  }
  if (runIds.length > 0) {
    await db.delete(ingestRuns).where(inArray(ingestRuns.id, runIds));
  }
  await db.delete(products).where(eq(products.slug, PRODUCT_SLUG));
  runIds = [];
  croTestIds = [];
});

describe("Intelligems resolution state DAO", () => {
  it("keeps append-only live evidence after latest snapshot replacement", async () => {
    const dao = createIntelligemsResolutionStateDao(db);
    const succeededRunId = await insertIngestRun("2026-07-07");
    const failedRunId = await insertIngestRun("2026-07-08");
    const fetchedAt = new Date("2026-07-07T19:00:00.000Z");

    await db.insert(intelligemsExperienceSnapshots).values({
      experienceId: EXPERIENCE_ID,
      name: "Resolution state DB test",
      type: "content/url",
      category: "experiment",
      status: "started",
      fetchedAt,
      rawPayload: { id: EXPERIENCE_ID },
      lastIngestRunId: succeededRunId,
    });
    await db.insert(intelligemsSplitUrlMembers).values({
      experienceId: EXPERIENCE_ID,
      variationId: VARIATION_ID,
      redirectId: REDIRECT_ID,
      variationName: "Variant",
      isControl: false,
      normalizedOriginUrl: CONTROL_URL,
      normalizedDestinationUrl: VARIANT_URL,
      fetchedAt,
      ingestRunId: succeededRunId,
    });

    const successful = await dao.appendObservation({
      experienceId: EXPERIENCE_ID,
      variationId: VARIATION_ID,
      redirectId: REDIRECT_ID,
      ingestRunId: succeededRunId,
      effectiveUrl: VARIANT_URL,
      captureStatus: "captured_tag",
      urlGeniusUrl: "https://geni.us/resolution-state",
      finalAllowedUrl: "https://www.amazon.com/dp/TEST",
      attributionTag: "maas_adg_test",
      resolutionMethod: "live_http",
      sanitizedEvidence: { linkCount: 1 },
      observedAt: new Date("2026-07-07T19:01:00.000Z"),
      liveCapture: true,
    });
    await dao.appendObservation({
      experienceId: EXPERIENCE_ID,
      variationId: VARIATION_ID,
      redirectId: REDIRECT_ID,
      ingestRunId: failedRunId,
      effectiveUrl: VARIANT_URL,
      captureStatus: "failed",
      resolutionMethod: "live_http",
      observedAt: new Date("2026-07-08T19:01:00.000Z"),
      liveCapture: true,
      errorCode: "http_error",
    });

    await expect(
      dao.appendObservation({
        experienceId: EXPERIENCE_ID,
        variationId: VARIATION_ID,
        redirectId: REDIRECT_ID,
        ingestRunId: succeededRunId,
        effectiveUrl: VARIANT_URL,
        captureStatus: "captured_tag",
        attributionTag: "maas_adg_duplicate",
        resolutionMethod: "live_http",
        liveCapture: true,
      }),
    ).rejects.toThrow();

    await db
      .delete(intelligemsExperienceSnapshots)
      .where(eq(intelligemsExperienceSnapshots.experienceId, EXPERIENCE_ID));

    const latestSuccessful = await dao.loadLastSuccessfulLiveCapture({
      experienceId: EXPERIENCE_ID,
      variationId: VARIATION_ID,
      redirectId: REDIRECT_ID,
    });
    expect(latestSuccessful?.id).toBe(successful.id);
    expect(latestSuccessful?.attributionTag).toBe("maas_adg_test");

    const observationCount = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(intelligemsMemberResolutionObservations)
      .where(
        eq(intelligemsMemberResolutionObservations.experienceId, EXPERIENCE_ID),
      );
    expect(observationCount[0]?.count).toBe(2);
  });

  it("retains disposition history and treats a later default as the override", async () => {
    const dao = createIntelligemsResolutionStateDao(db);

    await dao.appendDisposition({
      experienceId: EXPERIENCE_ID,
      disposition: "ignored",
      reason: "Development installation",
      actorKind: "user",
      actorClerkUserId: "user_resolution_state",
      actorEmail: "operator@example.com",
      createdAt: new Date("2026-07-07T19:00:00.000Z"),
    });
    const defaultOverride = await dao.appendDisposition({
      experienceId: EXPERIENCE_ID,
      disposition: "default",
      reason: "Approved for reevaluation",
      actorKind: "user",
      actorClerkUserId: "user_resolution_state",
      actorEmail: "operator@example.com",
      createdAt: new Date("2026-07-08T19:00:00.000Z"),
    });

    const current = await dao.loadCurrentDisposition(EXPERIENCE_ID);
    expect(current?.id).toBe(defaultOverride.id);
    expect(current?.disposition).toBe("default");

    const dispositionCount = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(intelligemsExperienceDispositions)
      .where(eq(intelligemsExperienceDispositions.experienceId, EXPERIENCE_ID));
    expect(dispositionCount[0]?.count).toBe(2);
  });

  it("enforces stable Intelligems source links without blocking URL reuse", async () => {
    const firstTestId = await insertCroSplitTest(EXPERIENCE_ID, CONTROL_URL);
    await insertCroMember(firstTestId, VARIANT_URL);

    await expect(
      insertCroSplitTest(EXPERIENCE_ID, "https://example.com/other-control"),
    ).rejects.toThrow();
    await expect(
      insertCroMember(firstTestId, "https://example.com/other-variant"),
    ).rejects.toThrow();

    const secondTestId = await insertCroSplitTest(
      SECOND_EXPERIENCE_ID,
      CONTROL_URL,
    );
    await expect(insertCroMember(secondTestId, VARIANT_URL)).resolves.toBe(
      undefined,
    );
  });

  it("preserves stable Intelligems links through the CRO application update DAO", async () => {
    const testId = await insertCroSplitTest(EXPERIENCE_ID, CONTROL_URL);
    await insertCroMember(testId, VARIANT_URL);
    const adminDao = createCroSplitTestAdminDao(db);

    const updated = await adminDao.updateTest(
      testId,
      1,
      {
        name: "Updated resolution state test",
        productSlug: PRODUCT_SLUG,
        channelSlug: "meta",
        controlUrl: CONTROL_URL,
        startsOn: "2026-07-01",
        endsOn: null,
        splitNotes: null,
        notes: "Keep source identity while updating notes.",
        status: "draft",
        members: [
          {
            role: "variant",
            destinationUrl: VARIANT_URL,
            amazonAttributionCampaignName: "Resolution State Campaign",
            amazonAttributionAdGroupName: "Resolution State Ad Group",
            amazonAttributionKey:
              "resolution state campaign::resolution state ad group",
            canonicalAdGroupKey: null,
            splitPercentage: null,
            notes: "Updated member note.",
          },
        ],
      },
      {
        clerkUserId: "user_resolution_state",
        email: "operator@example.com",
      },
    );

    expect(updated?.test.intelligemsExperienceId).toBe(EXPERIENCE_ID);
    expect(updated?.members).toHaveLength(1);
    expect(updated?.members[0]).toMatchObject({
      destinationUrl: VARIANT_URL,
      intelligemsVariationId: VARIATION_ID,
      intelligemsRedirectId: REDIRECT_ID,
      notes: "Updated member note.",
    });
  });

  it("de-duplicates unchanged attempts without resetting notification state", async () => {
    const dao = createIntelligemsResolutionStateDao(db);
    const firstRunId = await insertIngestRun("2026-07-07");
    const secondRunId = await insertIngestRun("2026-07-08");

    const first = await dao.recordAttempt({
      experienceId: EXPERIENCE_ID,
      result: "blocked",
      reasonCode: "missing_live_evidence",
      fingerprint: "missing-live-evidence:v1",
      observedAt: new Date("2026-07-07T19:00:00.000Z"),
      lastIngestRunId: firstRunId,
    });
    expect(first.notificationStatus).toBe("pending");

    await dao.updateAttemptNotification({
      attemptId: first.id,
      notificationStatus: "sent",
      notifiedAt: new Date("2026-07-07T19:05:00.000Z"),
    });

    const repeated = await dao.recordAttempt({
      experienceId: EXPERIENCE_ID,
      result: "blocked",
      reasonCode: "missing_live_evidence",
      fingerprint: "missing-live-evidence:v1",
      observedAt: new Date("2026-07-08T19:00:00.000Z"),
      lastIngestRunId: secondRunId,
    });
    expect(repeated.id).toBe(first.id);
    expect(repeated.firstObservedAt).toEqual(
      new Date("2026-07-07T19:00:00.000Z"),
    );
    expect(repeated.lastObservedAt).toEqual(
      new Date("2026-07-08T19:00:00.000Z"),
    );
    expect(repeated.occurrenceCount).toBe(2);
    expect(repeated.notificationStatus).toBe("sent");

    const changed = await dao.recordAttempt({
      experienceId: EXPERIENCE_ID,
      result: "blocked",
      reasonCode: "missing_reporting_identity",
      fingerprint: "missing-reporting-identity:v1",
      observedAt: new Date("2026-07-08T19:10:00.000Z"),
      lastIngestRunId: secondRunId,
    });
    expect(changed.id).not.toBe(first.id);
    expect(changed.notificationStatus).toBe("pending");
  });
});

async function insertIngestRun(windowDate: string): Promise<string> {
  const rows = await db
    .insert(ingestRuns)
    .values({
      source: "intelligems",
      windowStart: windowDate,
      windowEnd: windowDate,
      status: "succeeded",
    })
    .returning({ id: ingestRuns.id });
  const row = rows[0];
  if (row === undefined) {
    throw new Error("Expected ingest run insert to return an id.");
  }
  runIds.push(row.id);
  return row.id;
}

async function insertCroSplitTest(
  intelligemsExperienceId: string,
  controlUrl: string,
): Promise<string> {
  const rows = await db
    .insert(croSplitTests)
    .values({
      name: `Resolution state ${intelligemsExperienceId}`,
      productSlug: PRODUCT_SLUG,
      channelSlug: "meta",
      controlUrl,
      startsOn: "2026-07-01",
      intelligemsExperienceId,
    })
    .returning({ id: croSplitTests.id });
  const row = rows[0];
  if (row === undefined) {
    throw new Error("Expected CRO split test insert to return an id.");
  }
  croTestIds.push(row.id);
  return row.id;
}

async function insertCroMember(
  testId: string,
  destinationUrl: string,
): Promise<void> {
  await db.insert(croSplitTestMembers).values({
    testId,
    role: "variant",
    destinationUrl,
    amazonAttributionCampaignName: "Resolution State Campaign",
    amazonAttributionAdGroupName: "Resolution State Ad Group",
    amazonAttributionKey:
      "resolution state campaign::resolution state ad group",
    intelligemsVariationId: VARIATION_ID,
    intelligemsRedirectId: REDIRECT_ID,
  });
}
