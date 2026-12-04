import { asc, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { db } from "../db";
import {
  croSplitTestMembers,
  croSplitTestSnapshots,
  croSplitTests,
  dailyAttributionPerformance,
  ingestRuns,
  intelligemsAttributionCrosswalk,
  intelligemsAutomationAttempts,
  intelligemsExperienceSnapshots,
  intelligemsMemberResolutionObservations,
  intelligemsSplitUrlMembers,
  metaAdGroupUrlMappings,
} from "../db/schema";
import {
  createIntelligemsAutomaticReconciliationDao,
  runIntelligemsAutomaticReconciliation,
  type IntelligemsAutomationCandidate,
} from "./automatic-reconciliation.server";
import {
  createAttributionCrosswalkDao,
  validateAttributionCrosswalkSourceRecord,
} from "./attribution-crosswalk.server";
import type { AttributionCrosswalkSourceRecordInput } from "./attribution-crosswalk.types";

const EXPERIENCE_ID = "db-intelligems-auto-reconciliation";
const CONTROL_URL = "https://amazon.beautyco.example/db-intelligems-auto-control";
const VARIANT_URL = "https://amazon.beautyco.example/db-intelligems-auto-variant";
const CAMPAIGN = "EYEGEL_META_USA_20260720";
const CONTROL_AD_GROUP = "DB AUTO CONTROL_EGTE9801";
const VARIANT_AD_GROUP = "DB AUTO VARIANT_EGTE9802";
const TAG = "maas_adg_db_intelligems_auto_variant";
const INGEST_DATE = "2026-07-28";
const OBSERVED_AT = new Date("2026-07-28T18:00:00.000Z");
const NOW = new Date("2026-07-28T20:00:00.000Z");

let runId: string | null = null;
let auxiliaryRunIds: string[] = [];

beforeEach(async () => {
  await cleanup();
  await seedFixture();
});

afterEach(async () => {
  await cleanup();
});

describe("automatic Intelligems reconciliation database integration", () => {
  it("creates, source-links, snapshots, updates, and no-ops idempotently", async () => {
    if (runId === null) throw new Error("Expected ingest run fixture.");
    const defaultDao = createIntelligemsAutomaticReconciliationDao(db);
    const candidate: IntelligemsAutomationCandidate = {
      experienceId: EXPERIENCE_ID,
      name: "DB automatic Intelligems reconciliation",
      type: "content/url",
      status: "started",
      startedAt: new Date("2026-07-20T06:30:00.000Z"),
      endedAt: null,
    };
    const dao = {
      ...defaultDao,
      refreshCrosswalk: async (): Promise<{ recordsImported: number }> => ({
        recordsImported: 0,
      }),
      loadCandidates: async (): Promise<IntelligemsAutomationCandidate[]> => [
        candidate,
      ],
    };
    const notifier = { notify: async (): Promise<void> => undefined };

    const created = await runIntelligemsAutomaticReconciliation({
      dao,
      notifier,
      reviewUrl: "https://analytics.example.com/admin/intelligems-url-tests",
      ingestRunId: runId,
      now: NOW,
    });

    expect(created).toMatchObject({
      reconciled: 1,
      created: 1,
      updated: 0,
      unchanged: 0,
      blocked: 0,
    });
    const tests = await db
      .select()
      .from(croSplitTests)
      .where(eq(croSplitTests.intelligemsExperienceId, EXPERIENCE_ID));
    expect(tests).toHaveLength(1);
    const test = tests[0];
    if (test === undefined) throw new Error("Expected CRO test.");
    expect(test).toMatchObject({
      createdByClerkUserId: "system:intelligems-automatic-reconciliation",
      intelligemsExperienceId: EXPERIENCE_ID,
      notes: null,
      startsOn: "2026-07-19",
    });
    const members = await db
      .select()
      .from(croSplitTestMembers)
      .where(eq(croSplitTestMembers.testId, test.id))
      .orderBy(asc(croSplitTestMembers.role));
    expect(
      members.map((member) => ({
        role: member.role,
        variationId: member.intelligemsVariationId,
        redirectId: member.intelligemsRedirectId,
      })),
    ).toEqual([
      {
        role: "control",
        variationId: "control-variation",
        redirectId: "control-redirect",
      },
      {
        role: "variant",
        variationId: "variant-variation",
        redirectId: "variant-redirect",
      },
    ]);

    await db
      .update(croSplitTests)
      .set({ notes: "Preserve operator test note." })
      .where(eq(croSplitTests.id, test.id));
    const variant = members.find((member) => member.role === "variant");
    if (variant === undefined) throw new Error("Expected variant.");
    await db
      .update(croSplitTestMembers)
      .set({ notes: "Preserve operator variant note." })
      .where(eq(croSplitTestMembers.id, variant.id));
    await db
      .update(intelligemsSplitUrlMembers)
      .set({ splitPercentage: "60.00" })
      .where(eq(intelligemsSplitUrlMembers.variationId, "variant-variation"));

    const updated = await runIntelligemsAutomaticReconciliation({
      dao,
      notifier,
      reviewUrl: "https://analytics.example.com/admin/intelligems-url-tests",
      ingestRunId: runId,
      now: NOW,
    });
    const unchanged = await runIntelligemsAutomaticReconciliation({
      dao,
      notifier,
      reviewUrl: "https://analytics.example.com/admin/intelligems-url-tests",
      ingestRunId: runId,
      now: NOW,
    });

    expect(updated).toMatchObject({ reconciled: 1, created: 0, updated: 1 });
    expect(unchanged.unchanged).toBe(1);
    const finalTestRows = await db
      .select()
      .from(croSplitTests)
      .where(eq(croSplitTests.id, test.id));
    expect(finalTestRows[0]).toMatchObject({
      version: 2,
      notes: "Preserve operator test note.",
    });
    const finalMembers = await db
      .select()
      .from(croSplitTestMembers)
      .where(eq(croSplitTestMembers.testId, test.id));
    expect(
      finalMembers.find((member) => member.role === "variant"),
    ).toMatchObject({
      splitPercentage: "60.00",
      notes: "Preserve operator variant note.",
      intelligemsVariationId: "variant-variation",
      intelligemsRedirectId: "variant-redirect",
    });
    const snapshots = await db
      .select()
      .from(croSplitTestSnapshots)
      .where(eq(croSplitTestSnapshots.testId, test.id));
    expect(snapshots).toHaveLength(2);
    expect(snapshots.map((snapshot) => snapshot.operation).sort()).toEqual([
      "create",
      "update",
    ]);
    expect(
      snapshots.every((snapshot) =>
        snapshot.reason?.includes(
          `experience ${EXPERIENCE_ID} after ingest run ${runId}`,
        ),
      ),
    ).toBe(true);

    await db
      .update(croSplitTests)
      .set({ status: "archived" })
      .where(eq(croSplitTests.id, test.id));
    const archived = await runIntelligemsAutomaticReconciliation({
      dao,
      notifier,
      reviewUrl: "https://analytics.example.com/admin/intelligems-url-tests",
      ingestRunId: runId,
      now: NOW,
    });
    expect(archived).toMatchObject({
      created: 0,
      updated: 0,
      blocked: 1,
    });
    expect(
      await db
        .select()
        .from(croSplitTests)
        .where(eq(croSplitTests.intelligemsExperienceId, EXPERIENCE_ID)),
    ).toHaveLength(1);
    expect(
      (
        await db
          .select()
          .from(intelligemsAutomationAttempts)
          .where(eq(intelligemsAutomationAttempts.experienceId, EXPERIENCE_ID))
      ).find((attempt) => attempt.reasonCode === "archived_local_test"),
    ).toMatchObject({ result: "blocked" });

    await db
      .update(croSplitTests)
      .set({ status: "active" })
      .where(eq(croSplitTests.id, test.id));
    const laterFailureRunId = await createAuxiliaryIngestRun();
    await db.insert(intelligemsMemberResolutionObservations).values({
      experienceId: EXPERIENCE_ID,
      variationId: "variant-variation",
      redirectId: "variant-redirect",
      ingestRunId: laterFailureRunId,
      effectiveUrl: VARIANT_URL,
      captureStatus: "failed",
      errorCode: "http_error",
      sanitizedEvidence: { outcome: "later fetch failed" },
      observedAt: new Date("2026-07-28T18:30:00.000Z"),
      liveCapture: true,
    });
    const retainedSuccess = await runIntelligemsAutomaticReconciliation({
      dao,
      notifier,
      reviewUrl: "https://analytics.example.com/admin/intelligems-url-tests",
      ingestRunId: laterFailureRunId,
      now: NOW,
    });
    expect(retainedSuccess).toMatchObject({
      unchanged: 1,
      blocked: 0,
    });

    const ambiguityRunId = await createAuxiliaryIngestRun();
    await db.insert(intelligemsMemberResolutionObservations).values({
      experienceId: EXPERIENCE_ID,
      variationId: "variant-variation",
      redirectId: "variant-redirect",
      ingestRunId: ambiguityRunId,
      effectiveUrl: VARIANT_URL,
      captureStatus: "failed",
      errorCode: "ambiguous_attribution_tags",
      sanitizedEvidence: { attributionLinkCount: 2 },
      observedAt: new Date("2026-07-28T19:00:00.000Z"),
      liveCapture: true,
    });
    const ambiguous = await runIntelligemsAutomaticReconciliation({
      dao,
      notifier,
      reviewUrl: "https://analytics.example.com/admin/intelligems-url-tests",
      ingestRunId: ambiguityRunId,
      now: NOW,
    });
    expect(ambiguous).toMatchObject({
      created: 0,
      updated: 0,
      blocked: 1,
    });
    expect(
      (
        await db
          .select()
          .from(intelligemsAutomationAttempts)
          .where(eq(intelligemsAutomationAttempts.experienceId, EXPERIENCE_ID))
      ).find((attempt) => attempt.reasonCode === "ambiguous_attribution_tags"),
    ).toMatchObject({ result: "blocked" });

    const postAmbiguityFailureRunId = await createAuxiliaryIngestRun();
    await db.insert(intelligemsMemberResolutionObservations).values({
      experienceId: EXPERIENCE_ID,
      variationId: "variant-variation",
      redirectId: "variant-redirect",
      ingestRunId: postAmbiguityFailureRunId,
      effectiveUrl: VARIANT_URL,
      captureStatus: "failed",
      errorCode: "http_error",
      sanitizedEvidence: { outcome: "failure after unresolved ambiguity" },
      observedAt: new Date("2026-07-28T19:30:00.000Z"),
      liveCapture: true,
    });
    const stillAmbiguous = await runIntelligemsAutomaticReconciliation({
      dao,
      notifier,
      reviewUrl: "https://analytics.example.com/admin/intelligems-url-tests",
      ingestRunId: postAmbiguityFailureRunId,
      now: NOW,
    });
    expect(stillAmbiguous).toMatchObject({
      created: 0,
      updated: 0,
      blocked: 1,
    });
    expect(
      (
        await db
          .select()
          .from(intelligemsAutomationAttempts)
          .where(eq(intelligemsAutomationAttempts.experienceId, EXPERIENCE_ID))
      )
        .filter(
          (attempt) => attempt.reasonCode === "ambiguous_attribution_tags",
        )
        .reduce(
          (occurrences, attempt) => occurrences + attempt.occurrenceCount,
          0,
        ),
    ).toBe(2);
  });
});

async function createAuxiliaryIngestRun(): Promise<string> {
  const rows = await db
    .insert(ingestRuns)
    .values({
      source: "intelligems",
      windowStart: INGEST_DATE,
      windowEnd: INGEST_DATE,
      status: "succeeded",
    })
    .returning({ id: ingestRuns.id });
  const id = rows[0]?.id;
  if (id === undefined) throw new Error("Expected auxiliary ingest run.");
  auxiliaryRunIds.push(id);
  return id;
}

async function seedFixture(): Promise<void> {
  const runRows = await db
    .insert(ingestRuns)
    .values({
      source: "intelligems",
      windowStart: INGEST_DATE,
      windowEnd: INGEST_DATE,
      status: "succeeded",
    })
    .returning({ id: ingestRuns.id });
  runId = runRows[0]?.id ?? null;
  if (runId === null) throw new Error("Expected ingest run insert.");

  await db.insert(intelligemsExperienceSnapshots).values({
    experienceId: EXPERIENCE_ID,
    name: "DB automatic Intelligems reconciliation",
    type: "content/url",
    category: "experiment",
    status: "started",
    startedAt: new Date("2026-07-20T06:30:00.000Z"),
    endedAt: null,
    fetchedAt: OBSERVED_AT,
    rawPayload: { id: EXPERIENCE_ID },
    syncStatus: "synced",
    lastIngestRunId: runId,
  });
  await db.insert(intelligemsSplitUrlMembers).values([
    {
      experienceId: EXPERIENCE_ID,
      variationId: "control-variation",
      redirectId: "control-redirect",
      variationName: "Control",
      isControl: true,
      splitPercentage: "50.00",
      displayOrder: 0,
      originUrl: CONTROL_URL,
      destinationUrl: null,
      queryParams: [],
      skip: true,
      normalizedOriginUrl: CONTROL_URL,
      normalizedDestinationUrl: null,
      fetchedAt: OBSERVED_AT,
      ingestRunId: runId,
    },
    {
      experienceId: EXPERIENCE_ID,
      variationId: "variant-variation",
      redirectId: "variant-redirect",
      variationName: "Variant",
      isControl: false,
      splitPercentage: "50.00",
      displayOrder: 1,
      originUrl: CONTROL_URL,
      destinationUrl: VARIANT_URL,
      queryParams: [],
      skip: false,
      normalizedOriginUrl: CONTROL_URL,
      normalizedDestinationUrl: VARIANT_URL,
      fetchedAt: OBSERVED_AT,
      ingestRunId: runId,
    },
  ]);
  await db.insert(intelligemsMemberResolutionObservations).values({
    experienceId: EXPERIENCE_ID,
    variationId: "variant-variation",
    redirectId: "variant-redirect",
    ingestRunId: runId,
    effectiveUrl: VARIANT_URL,
    captureStatus: "captured_tag",
    attributionTag: TAG,
    resolutionMethod: "live_http",
    sanitizedEvidence: { attributionLinkCount: 1 },
    observedAt: OBSERVED_AT,
    liveCapture: true,
  });

  const controlIdentity = validateAttributionCrosswalkSourceRecord(
    sourceRecord({
      attributionTag: "maas_adg_db_intelligems_auto_control",
      adGroupName: CONTROL_AD_GROUP,
      sourceRecordId: "db-auto-control",
    }),
  );
  const variantIdentity =
    validateAttributionCrosswalkSourceRecord(sourceRecord());
  await db.insert(metaAdGroupUrlMappings).values([
    {
      channelSlug: "meta",
      destinationUrl: CONTROL_URL,
      effectiveFrom: "2026-07-19",
      campaignName: CAMPAIGN,
      adGroupName: CONTROL_AD_GROUP,
      canonicalAdGroupKey: controlIdentity.canonicalAdGroupKey,
      productSlug: "eye_gel",
      countryCode: "USA",
      label: "DB automatic Intelligems Pacific-date control",
    },
    {
      channelSlug: "meta",
      destinationUrl: CONTROL_URL,
      effectiveFrom: "2026-07-20",
      campaignName: "WRONG_UTC_DAY_MAPPING",
      adGroupName: "WRONG UTC DAY CONTROL",
      canonicalAdGroupKey: "wrong|utc-day|control",
      productSlug: "eye_gel",
      countryCode: "CAN",
      label: "Must not apply before Pacific midnight",
    },
  ]);
  await db.insert(dailyAttributionPerformance).values({
    date: INGEST_DATE,
    campaignId: CAMPAIGN,
    adGroupId: VARIANT_AD_GROUP,
    canonicalAdGroupKey: variantIdentity.canonicalAdGroupKey,
    publisher: "db-intelligems-auto",
    campaignName: CAMPAIGN,
    adGroupName: VARIANT_AD_GROUP,
    channelSlug: "meta",
    countryCode: "USA",
    productSlug: "eye_gel",
  });
  await createAttributionCrosswalkDao(db).importSourceRecords([sourceRecord()]);
}

function sourceRecord(
  overrides: Partial<AttributionCrosswalkSourceRecordInput> = {},
): AttributionCrosswalkSourceRecordInput {
  return {
    attributionTag: TAG,
    campaignName: CAMPAIGN,
    adGroupName: VARIANT_AD_GROUP,
    expectedProductSlug: "eye_gel",
    expectedChannelSlug: "meta",
    expectedCountryCode: "USA",
    sourceKind: "amazon_attribution_tag_registry",
    sourceRecordId: "db-intelligems-auto-variant",
    sourceStatus: "unknown",
    sourceUpdatedAt: null,
    verifiedAt: new Date("2026-07-20T00:00:00.000Z"),
    effectiveFrom: new Date("2026-07-20T00:00:00.000Z"),
    ...overrides,
  };
}

async function cleanup(): Promise<void> {
  await db
    .delete(croSplitTests)
    .where(eq(croSplitTests.intelligemsExperienceId, EXPERIENCE_ID));
  await db
    .delete(intelligemsAutomationAttempts)
    .where(eq(intelligemsAutomationAttempts.experienceId, EXPERIENCE_ID));
  await db
    .delete(intelligemsMemberResolutionObservations)
    .where(
      eq(intelligemsMemberResolutionObservations.experienceId, EXPERIENCE_ID),
    );
  await db
    .delete(intelligemsExperienceSnapshots)
    .where(eq(intelligemsExperienceSnapshots.experienceId, EXPERIENCE_ID));
  await db
    .delete(metaAdGroupUrlMappings)
    .where(eq(metaAdGroupUrlMappings.destinationUrl, CONTROL_URL));
  await db
    .delete(intelligemsAttributionCrosswalk)
    .where(eq(intelligemsAttributionCrosswalk.attributionTag, TAG));
  await db
    .delete(dailyAttributionPerformance)
    .where(eq(dailyAttributionPerformance.campaignName, CAMPAIGN));
  if (runId !== null) {
    await db.delete(ingestRuns).where(eq(ingestRuns.id, runId));
  }
  for (const auxiliaryRunId of auxiliaryRunIds) {
    await db.delete(ingestRuns).where(eq(ingestRuns.id, auxiliaryRunId));
  }
  runId = null;
  auxiliaryRunIds = [];
}
