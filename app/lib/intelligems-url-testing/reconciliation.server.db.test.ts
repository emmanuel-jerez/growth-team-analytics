import { asc, eq, inArray } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { db } from "../db";
import {
  channels,
  countries,
  croSplitTestMembers,
  croSplitTestSnapshots,
  croSplitTests,
  destinationUrlMappings,
  ingestRuns,
  intelligemsExperienceSnapshots,
  intelligemsSplitUrlMembers,
  metaAdGroupUrlMappings,
  products,
} from "../db/schema";
import {
  confirmIntelligemsExperienceUrlTest,
  previewIntelligemsExperienceUrlTest,
  reconcileIntelligemsExperienceUrlTest,
} from "./reconciliation.server";

const TEST_PREFIX = "db-intelligems-reconciliation";
const PRODUCT_SLUG = "db_test_intelligems_reconciliation_product";
const COUNTRY_CODE = "ZZR";
const EXPERIENCE_ID = `${TEST_PREFIX}-experience`;
const CONTROL_URL = `https://amazon.beautyco.example/${TEST_PREFIX}-control`;
const VARIANT_URL = `https://amazon.beautyco.example/${TEST_PREFIX}-variant`;
const ACTOR = {
  clerkUserId: "db-reconcile-user",
  email: "db-reconcile@example.com",
};

let runIds: string[] = [];
let croTestIds: string[] = [];

beforeEach(async () => {
  await cleanupSeededRows();
});

afterEach(async () => {
  await cleanupSeededRows();
});

describe("reconcileIntelligemsExperienceUrlTest database integration", () => {
  it("creates a persisted CRO split test from synced Intelligems and Meta rows", async () => {
    await seedLookups();
    const runId = await seedIntelligemsSnapshot();
    runIds.push(runId);
    await seedLocalMappings();

    const previewResult = await previewIntelligemsExperienceUrlTest(db, {
      experienceId: EXPERIENCE_ID,
      today: "2026-07-07",
    });
    expect(previewResult).toMatchObject({
      status: "preview",
      preview: {
        operation: "create",
        memberCount: 2,
        finalActionLabel: "Create CRO test",
      },
    });
    if (previewResult.status !== "preview") {
      throw new Error("Expected successful reconciliation preview.");
    }

    const rowsBeforeConfirmation = await db
      .select({ id: croSplitTests.id })
      .from(croSplitTests)
      .where(eq(croSplitTests.controlUrl, CONTROL_URL));
    expect(rowsBeforeConfirmation).toHaveLength(0);

    const result = await confirmIntelligemsExperienceUrlTest(db, {
      experienceId: EXPERIENCE_ID,
      previewFingerprint: previewResult.preview.fingerprint,
      actor: ACTOR,
      today: "2026-07-07",
    });

    expect(result).toMatchObject({
      status: "success",
      operation: "create",
      message: "CRO split test inferred from synced Intelligems data.",
    });
    if (result.status !== "success") {
      throw new Error("Expected successful reconciliation.");
    }
    croTestIds.push(result.testId);

    const tests = await db
      .select()
      .from(croSplitTests)
      .where(eq(croSplitTests.id, result.testId));
    const test = tests[0];
    if (test === undefined) {
      throw new Error("Expected reconciled CRO split test row.");
    }
    expect(test).toMatchObject({
      name: "DB Intelligems Reconciliation Test",
      productSlug: PRODUCT_SLUG,
      channelSlug: "meta",
      controlUrl: CONTROL_URL,
      startsOn: "2026-07-01",
      endsOn: "2026-07-14",
      status: "active",
      createdByClerkUserId: ACTOR.clerkUserId,
      updatedByClerkUserId: ACTOR.clerkUserId,
    });

    const members = await db
      .select()
      .from(croSplitTestMembers)
      .where(eq(croSplitTestMembers.testId, result.testId))
      .orderBy(asc(croSplitTestMembers.role));
    expect(
      members.map((member) => ({
        role: member.role,
        destinationUrl: member.destinationUrl,
        campaignName: member.amazonAttributionCampaignName,
        adGroupName: member.amazonAttributionAdGroupName,
        canonicalAdGroupKey: member.canonicalAdGroupKey,
        splitPercentage: member.splitPercentage,
      })),
    ).toEqual([
      {
        role: "control",
        destinationUrl: CONTROL_URL,
        campaignName: "DB Reconcile Control Campaign",
        adGroupName: "Control _DBR1001",
        canonicalAdGroupKey: `${TEST_PREFIX}|CONTROL`,
        splitPercentage: "50.00",
      },
      {
        role: "variant",
        destinationUrl: VARIANT_URL,
        campaignName: "DB Reconcile Variant Campaign",
        adGroupName: "Variant _DBR1002",
        canonicalAdGroupKey: `${TEST_PREFIX}|VARIANT`,
        splitPercentage: "50.00",
      },
    ]);

    const snapshots = await db
      .select()
      .from(croSplitTestSnapshots)
      .where(eq(croSplitTestSnapshots.testId, result.testId));
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]?.operation).toBe("create");
    expect(snapshots[0]?.reason).toBe(
      `Merged from Intelligems experience ${EXPERIENCE_ID}.`,
    );
  });

  it("creates a new CRO split test instead of updating a historical URL reuse", async () => {
    await seedLookups();
    const runId = await seedIntelligemsSnapshot();
    runIds.push(runId);
    await seedLocalMappings();
    const historicalTestId = await seedHistoricalCroSplitTest();
    croTestIds.push(historicalTestId);

    const result = await reconcileIntelligemsExperienceUrlTest(db, {
      experienceId: EXPERIENCE_ID,
      actor: ACTOR,
      today: "2026-07-07",
    });

    expect(result).toMatchObject({
      status: "success",
      operation: "create",
    });
    if (result.status !== "success") {
      throw new Error("Expected successful reconciliation.");
    }
    croTestIds.push(result.testId);
    expect(result.testId).not.toBe(historicalTestId);

    const tests = await db
      .select({
        id: croSplitTests.id,
        startsOn: croSplitTests.startsOn,
        endsOn: croSplitTests.endsOn,
        status: croSplitTests.status,
        version: croSplitTests.version,
      })
      .from(croSplitTests)
      .where(eq(croSplitTests.controlUrl, CONTROL_URL))
      .orderBy(asc(croSplitTests.startsOn));

    expect(tests).toEqual([
      {
        id: historicalTestId,
        startsOn: "2026-05-01",
        endsOn: "2026-05-31",
        status: "completed",
        version: 1,
      },
      {
        id: result.testId,
        startsOn: "2026-07-01",
        endsOn: "2026-07-14",
        status: "active",
        version: 1,
      },
    ]);
  });
});

async function cleanupSeededRows(): Promise<void> {
  if (croTestIds.length > 0) {
    await db.delete(croSplitTests).where(inArray(croSplitTests.id, croTestIds));
  }
  await db
    .delete(croSplitTests)
    .where(eq(croSplitTests.controlUrl, CONTROL_URL));
  await db
    .delete(destinationUrlMappings)
    .where(eq(destinationUrlMappings.destinationUrl, VARIANT_URL));
  await db
    .delete(metaAdGroupUrlMappings)
    .where(
      inArray(metaAdGroupUrlMappings.destinationUrl, [
        CONTROL_URL,
        VARIANT_URL,
      ]),
    );
  await db
    .delete(intelligemsExperienceSnapshots)
    .where(eq(intelligemsExperienceSnapshots.experienceId, EXPERIENCE_ID));
  if (runIds.length > 0) {
    await db.delete(ingestRuns).where(inArray(ingestRuns.id, runIds));
  }
  await db.delete(products).where(eq(products.slug, PRODUCT_SLUG));
  await db.delete(countries).where(eq(countries.code, COUNTRY_CODE));
  runIds = [];
  croTestIds = [];
}

async function seedLookups(): Promise<void> {
  await db
    .insert(channels)
    .values({ slug: "meta", displayName: "Meta" })
    .onConflictDoNothing();
  await db
    .insert(products)
    .values({
      slug: PRODUCT_SLUG,
      displayName: "DB test Intelligems reconciliation product",
    })
    .onConflictDoNothing();
  await db
    .insert(countries)
    .values({
      code: COUNTRY_CODE,
      displayName: "DB test Intelligems reconciliation country",
    })
    .onConflictDoNothing();
}

async function seedIntelligemsSnapshot(): Promise<string> {
  const runRows = await db
    .insert(ingestRuns)
    .values({
      source: "intelligems",
      windowStart: "2026-07-07",
      windowEnd: "2026-07-07",
      status: "succeeded",
    })
    .returning({ id: ingestRuns.id });
  const run = runRows[0];
  if (run === undefined) {
    throw new Error("Expected ingest run insert to return an id.");
  }

  const fetchedAt = new Date("2026-07-07T19:00:00.000Z");
  await db.insert(intelligemsExperienceSnapshots).values({
    experienceId: EXPERIENCE_ID,
    name: "DB Intelligems Reconciliation Test",
    type: "content/url",
    category: "experiment",
    status: "started",
    startedAt: new Date("2026-07-01T12:00:00.000Z"),
    pausedAt: null,
    endedAt: new Date("2026-07-14T12:00:00.000Z"),
    lastUpdatedAt: fetchedAt,
    fetchedAt,
    rawPayload: { id: EXPERIENCE_ID },
    syncStatus: "synced",
    syncErrorMessage: null,
    lastIngestRunId: run.id,
  });
  await db.insert(intelligemsSplitUrlMembers).values([
    {
      experienceId: EXPERIENCE_ID,
      variationId: `${TEST_PREFIX}-control-variation`,
      redirectId: `${TEST_PREFIX}-control-redirect`,
      variationName: "Control",
      isControl: true,
      splitPercentage: "50.00",
      displayOrder: 0,
      redirectGroup: 1,
      originUrl: CONTROL_URL,
      destinationUrl: CONTROL_URL,
      queryParams: [],
      redirectType: "fullReplacement",
      filterType: "matchesExactly",
      redirectOnce: true,
      skip: false,
      normalizedOriginUrl: CONTROL_URL,
      normalizedDestinationUrl: CONTROL_URL,
      fetchedAt,
      ingestRunId: run.id,
    },
    {
      experienceId: EXPERIENCE_ID,
      variationId: `${TEST_PREFIX}-variant-variation`,
      redirectId: `${TEST_PREFIX}-variant-redirect`,
      variationName: "Variant",
      isControl: false,
      splitPercentage: "50.00",
      displayOrder: 1,
      redirectGroup: 1,
      originUrl: CONTROL_URL,
      destinationUrl: VARIANT_URL,
      queryParams: [],
      redirectType: "fullReplacement",
      filterType: "matchesExactly",
      redirectOnce: true,
      skip: false,
      normalizedOriginUrl: CONTROL_URL,
      normalizedDestinationUrl: VARIANT_URL,
      fetchedAt,
      ingestRunId: run.id,
    },
  ]);

  return run.id;
}

async function seedLocalMappings(): Promise<void> {
  await db.insert(destinationUrlMappings).values({
    destinationUrl: VARIANT_URL,
    channelSlug: "meta",
    countryCode: COUNTRY_CODE,
    productSlug: PRODUCT_SLUG,
    label: "DB Intelligems reconciliation variant",
    notes: null,
    status: "active",
  });
  await db.insert(metaAdGroupUrlMappings).values([
    {
      channelSlug: "meta",
      destinationUrl: CONTROL_URL,
      effectiveFrom: "2026-06-01",
      campaignName: "DB Reconcile Control Campaign",
      adGroupName: "Control _DBR1001",
      canonicalAdGroupKey: `${TEST_PREFIX}|CONTROL`,
      productSlug: PRODUCT_SLUG,
      countryCode: COUNTRY_CODE,
      label: "DB Intelligems reconciliation control",
      uniqueUrlId: null,
    },
    {
      channelSlug: "meta",
      destinationUrl: VARIANT_URL,
      effectiveFrom: "2026-06-01",
      campaignName: "DB Reconcile Variant Campaign",
      adGroupName: "Variant _DBR1002",
      canonicalAdGroupKey: `${TEST_PREFIX}|VARIANT`,
      productSlug: PRODUCT_SLUG,
      countryCode: COUNTRY_CODE,
      label: "DB Intelligems reconciliation variant",
      uniqueUrlId: null,
    },
  ]);
}

async function seedHistoricalCroSplitTest(): Promise<string> {
  const testRows = await db
    .insert(croSplitTests)
    .values({
      name: "Historical DB Intelligems Reconciliation Test",
      productSlug: PRODUCT_SLUG,
      channelSlug: "meta",
      controlUrl: CONTROL_URL,
      startsOn: "2026-05-01",
      endsOn: "2026-05-31",
      splitNotes: "Historical URL reuse fixture",
      notes: null,
      status: "completed",
    })
    .returning({ id: croSplitTests.id });
  const test = testRows[0];
  if (test === undefined) {
    throw new Error("Expected historical CRO split test insert to return id.");
  }

  await db.insert(croSplitTestMembers).values([
    {
      testId: test.id,
      role: "control",
      destinationUrl: CONTROL_URL,
      amazonAttributionCampaignName: "DB Reconcile Control Campaign",
      amazonAttributionAdGroupName: "Control _DBR1001",
      amazonAttributionKey: JSON.stringify([
        "DB Reconcile Control Campaign",
        "Control _DBR1001",
      ]),
      canonicalAdGroupKey: `${TEST_PREFIX}|CONTROL`,
      splitPercentage: "50.00",
      notes: null,
    },
    {
      testId: test.id,
      role: "variant",
      destinationUrl: VARIANT_URL,
      amazonAttributionCampaignName: "DB Reconcile Variant Campaign",
      amazonAttributionAdGroupName: "Variant _DBR1002",
      amazonAttributionKey: JSON.stringify([
        "DB Reconcile Variant Campaign",
        "Variant _DBR1002",
      ]),
      canonicalAdGroupKey: `${TEST_PREFIX}|VARIANT`,
      splitPercentage: "50.00",
      notes: null,
    },
  ]);

  return test.id;
}
