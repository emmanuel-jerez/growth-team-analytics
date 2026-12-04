import { eq, inArray } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { db } from "../db";
import {
  channels,
  countries,
  croSplitTestMembers,
  croSplitTests,
  destinationUrlMappings,
  ingestRuns,
  intelligemsExperienceSnapshots,
  intelligemsSplitUrlMembers,
  metaAdGroupUrlMappings,
  products,
} from "../db/schema";
import { fetchIntelligemsUrlMappingComparison } from "./comparison.server";

const TEST_PREFIX = "db-intelligems-comparison";
const PRODUCT_SLUG = "db_test_intelligems_url_testing";
const COUNTRY_CODE = "ZZI";
const EXPERIENCE_ID = `${TEST_PREFIX}-experience`;
const ORIGIN_URL = `https://amazon.beautyco.example/${TEST_PREFIX}-control`;
const DESTINATION_URL = `https://amazon.beautyco.example/${TEST_PREFIX}-variant`;
const RAW_DESTINATION_URL = `${DESTINATION_URL}?utm_source=intelligems`;

let runIds: string[] = [];
let croTestIds: string[] = [];

// Runs before each test as well, deleting by the fixture's fixed keys (not
// only the in-memory id arrays, which an aborted run loses), so a previous
// aborted run's leftover rows cannot poison the next run's seeds.
async function cleanupSeededRows(): Promise<void> {
  if (croTestIds.length > 0) {
    await db.delete(croSplitTests).where(inArray(croSplitTests.id, croTestIds));
  }
  await db
    .delete(croSplitTests)
    .where(eq(croSplitTests.controlUrl, ORIGIN_URL));
  await db
    .delete(destinationUrlMappings)
    .where(eq(destinationUrlMappings.destinationUrl, DESTINATION_URL));
  await db
    .delete(metaAdGroupUrlMappings)
    .where(eq(metaAdGroupUrlMappings.destinationUrl, DESTINATION_URL));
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

beforeEach(async () => {
  await cleanupSeededRows();
});

afterEach(async () => {
  await cleanupSeededRows();
});

describe("fetchIntelligemsUrlMappingComparison", () => {
  it("reads Intelligems split URL members with local mapping and CRO context", async () => {
    await seedLookups();
    const runId = await seedIntelligemsSnapshot();
    runIds.push(runId);
    const croTestId = await seedLocalMappings();
    croTestIds.push(croTestId);

    const comparison = await fetchIntelligemsUrlMappingComparison(db, {
      evaluationDate: "2026-07-07",
    });

    const row = comparison.rows.find(
      (candidate): boolean =>
        candidate.kind === "intelligems_member" &&
        candidate.experienceId === EXPERIENCE_ID,
    );
    if (row === undefined || row.kind !== "intelligems_member") {
      throw new Error("Expected seeded Intelligems comparison row.");
    }

    expect(row.normalizedDestinationUrl).toBe(DESTINATION_URL);
    expect(row.matchedDestinationUrlMapping?.productSlug).toBe(PRODUCT_SLUG);
    expect(row.matchedMetaAdGroupUrlMapping?.canonicalAdGroupKey).toBe(
      `${TEST_PREFIX}|VARIANT`,
    );
    expect(row.matchedCroSplitTest?.id).toBe(croTestId);
    expect(row.matchedCroSplitTestMember?.destinationUrl).toBe(DESTINATION_URL);
    expect(row.mismatchReasons.map((reason) => reason.code)).toEqual([
      "raw_destination_url_differs",
      "destination_query_params_present",
    ]);
  });
});

async function seedLookups(): Promise<void> {
  await db
    .insert(channels)
    .values({ slug: "meta", displayName: "Meta" })
    .onConflictDoNothing();
  await db
    .insert(products)
    .values({ slug: PRODUCT_SLUG, displayName: "DB test Intelligems product" })
    .onConflictDoNothing();
  await db
    .insert(countries)
    .values({ code: COUNTRY_CODE, displayName: "DB test Intelligems country" })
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
    name: "DB Intelligems URL Test",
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
  await db.insert(intelligemsSplitUrlMembers).values({
    experienceId: EXPERIENCE_ID,
    variationId: `${TEST_PREFIX}-variation`,
    redirectId: `${TEST_PREFIX}-redirect`,
    variationName: "Variant",
    isControl: false,
    splitPercentage: "50.00",
    displayOrder: 1,
    redirectGroup: 1,
    originUrl: ORIGIN_URL,
    destinationUrl: RAW_DESTINATION_URL,
    queryParams: [{ key: "utm_source", value: "intelligems" }],
    redirectType: "fullReplacement",
    filterType: "matchesExactly",
    redirectOnce: true,
    skip: false,
    normalizedOriginUrl: ORIGIN_URL,
    normalizedDestinationUrl: DESTINATION_URL,
    fetchedAt,
    ingestRunId: run.id,
  });

  return run.id;
}

async function seedLocalMappings(): Promise<string> {
  await db.insert(destinationUrlMappings).values({
    destinationUrl: DESTINATION_URL,
    channelSlug: "meta",
    countryCode: COUNTRY_CODE,
    productSlug: PRODUCT_SLUG,
    label: "DB Intelligems variant",
    notes: null,
    status: "active",
  });
  await db.insert(metaAdGroupUrlMappings).values({
    channelSlug: "meta",
    destinationUrl: DESTINATION_URL,
    effectiveFrom: "2026-06-01",
    campaignName: `${TEST_PREFIX}_META_USA_20260701`,
    adGroupName: "Variant _DB1001",
    canonicalAdGroupKey: `${TEST_PREFIX}|VARIANT`,
    productSlug: PRODUCT_SLUG,
    countryCode: COUNTRY_CODE,
    label: "DB Intelligems variant",
    uniqueUrlId: null,
  });
  const testRows = await db
    .insert(croSplitTests)
    .values({
      name: "DB Intelligems URL Test",
      productSlug: PRODUCT_SLUG,
      channelSlug: "meta",
      controlUrl: ORIGIN_URL,
      startsOn: "2026-07-01",
      endsOn: "2026-07-14",
      splitNotes: null,
      notes: null,
      status: "active",
    })
    .returning({ id: croSplitTests.id });
  const test = testRows[0];
  if (test === undefined) {
    throw new Error("Expected CRO split test insert to return an id.");
  }
  await db.insert(croSplitTestMembers).values({
    testId: test.id,
    role: "variant",
    destinationUrl: DESTINATION_URL,
    amazonAttributionCampaignName: `${TEST_PREFIX}_META_USA_20260701`,
    amazonAttributionAdGroupName: "Variant _DB1001",
    amazonAttributionKey: JSON.stringify([
      `${TEST_PREFIX}_META_USA_20260701`,
      "Variant _DB1001",
    ]),
    canonicalAdGroupKey: `${TEST_PREFIX}|VARIANT`,
    splitPercentage: "50.00",
    notes: null,
  });

  return test.id;
}
