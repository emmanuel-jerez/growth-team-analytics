import { asc, eq, inArray } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { db } from "../db";
import {
  channels,
  countries,
  croSplitTests,
  dailyAttributionPerformance,
  ingestRuns,
  intelligemsAttributionCrosswalk,
  intelligemsAutomationAttempts,
  intelligemsExperienceDispositions,
  intelligemsExperienceSnapshots,
  intelligemsMemberResolutionObservations,
  intelligemsSplitUrlMembers,
  products,
} from "../db/schema";
import {
  createAttributionCrosswalkDao,
  validateAttributionCrosswalkSourceRecord,
} from "./attribution-crosswalk.server";
import type { IntelligemsAutomationCandidate } from "./automatic-reconciliation.types";
import { createIntelligemsAutomaticReconciliationDao } from "./automatic-reconciliation-dao.server";
import {
  createIntelligemsRolloutDispositionDao,
  overrideIntelligemsDispositionToDefault,
} from "./rollout-dispositions.server";
import {
  createIntelligemsRolloutReadDao,
  runIntelligemsJulyRolloutDryRun,
} from "./rollout.server";

const PRE_JULY_ID = "db-rollout-pre-july";
const JULY_ID = "db-rollout-july";
const AUGUST_ID = "db-rollout-august";
const FAN_OUT_IDS = Array.from(
  { length: 6 },
  (_, index) => `db-rollout-july-fanout-${index}`,
);
const EXPERIENCE_IDS = [PRE_JULY_ID, JULY_ID, AUGUST_ID, ...FAN_OUT_IDS];
const INGEST_DATE = "2026-07-29";
const FAN_OUT_OBSERVED_AT = new Date("2026-07-20T12:00:00.000Z");
const FAN_OUT_TAG = "maas_adg_db_rollout_fanout";
const FAN_OUT_CAMPAIGN = "EYEGEL_META_USA_20990201";
const FAN_OUT_AD_GROUP = "DB ROLLOUT FANOUT_EGTE9911";

beforeEach(async () => {
  await cleanup();
  await db.insert(intelligemsExperienceSnapshots).values([
    experienceRow({
      experienceId: PRE_JULY_ID,
      startedAt: new Date("2026-06-01T12:00:00.000Z"),
      endedAt: new Date("2026-06-30T12:00:00.000Z"),
      status: "ended",
    }),
    experienceRow({
      experienceId: JULY_ID,
      startedAt: new Date("2026-07-10T12:00:00.000Z"),
      endedAt: new Date("2026-07-11T12:00:00.000Z"),
      status: "ended",
    }),
    experienceRow({
      experienceId: AUGUST_ID,
      startedAt: new Date("2026-08-01T07:00:00.000Z"),
      endedAt: null,
      status: "started",
    }),
  ]);
});

afterEach(async () => {
  await cleanup();
});

describe("Intelligems July rollout database integration", () => {
  it("shares the July selection with the mutation DAO and keeps dry-run read-only", async () => {
    const automaticDao = createIntelligemsAutomaticReconciliationDao(db);
    const selected = await automaticDao.loadCandidates();
    const fixtureIds = selected
      .map((candidate) => candidate.experienceId)
      .filter((experienceId) => EXPERIENCE_IDS.includes(experienceId));

    expect(fixtureIds).toEqual([JULY_ID]);

    const defaultReadDao = createIntelligemsRolloutReadDao(db);
    const dryRun = await runIntelligemsJulyRolloutDryRun({
      dao: {
        ...defaultReadDao,
        async loadCandidates() {
          return (await defaultReadDao.loadCandidates()).filter(
            (candidate) => candidate.experienceId === JULY_ID,
          );
        },
      },
      now: new Date("2026-07-29T20:00:00.000Z"),
    });

    expect(dryRun.totals).toEqual({
      candidates: 1,
      eligible: 0,
      excluded: 0,
      ignored: 0,
      blocked: 1,
    });
    expect(dryRun.experiences[0]).toMatchObject({
      experienceId: JULY_ID,
      reasonCode: "invalid_control_count",
    });
    expect(
      await db
        .select()
        .from(croSplitTests)
        .where(inArray(croSplitTests.intelligemsExperienceId, EXPERIENCE_IDS)),
    ).toHaveLength(0);
    expect(
      await db
        .select()
        .from(intelligemsAutomationAttempts)
        .where(
          inArray(intelligemsAutomationAttempts.experienceId, EXPERIENCE_IDS),
        ),
    ).toHaveLength(0);
    expect(
      await db
        .select()
        .from(intelligemsExperienceDispositions)
        .where(
          inArray(
            intelligemsExperienceDispositions.experienceId,
            EXPERIENCE_IDS,
          ),
        ),
    ).toHaveLength(0);
  });

  it("costs the same number of database round trips however many candidates it reviews", async () => {
    await seedFanOutCohort();
    const readDao = createIntelligemsRolloutReadDao(db);
    const dryRunOver = async (
      experienceIds: readonly string[],
    ): Promise<number> =>
      countRoundTrips(async () => {
        const dryRun = await runIntelligemsJulyRolloutDryRun({
          dao: {
            ...readDao,
            async loadCandidates(): Promise<IntelligemsAutomationCandidate[]> {
              return (await readDao.loadCandidates()).filter(
                (candidate: IntelligemsAutomationCandidate) =>
                  experienceIds.includes(candidate.experienceId),
              );
            },
          },
          now: new Date("2026-07-29T20:00:00.000Z"),
        });
        expect(dryRun.totals.candidates).toBe(experienceIds.length);
        expect(
          dryRun.experiences.every(
            (experience) => experience.members.length === 2,
          ),
        ).toBe(true);
        // Every variant resolves through the crosswalk, so this cohort
        // exercises both batched reads — the crosswalk intervals and the
        // reporting-identity facts behind them.
        expect(
          dryRun.experiences.every(
            (experience) =>
              experience.members[1]?.identityResolution.status === "resolved",
          ),
        ).toBe(true);
      });

    const one = await dryRunOver(FAN_OUT_IDS.slice(0, 1));
    const all = await dryRunOver(FAN_OUT_IDS);

    // One candidate with two members used to cost roughly a dozen serialized
    // round trips, and six candidates six times that. The batch reads every
    // table once, so the cost no longer tracks the cohort size.
    // Non-zero first: the counter filters on the database host, and a filter
    // that matches nothing would make every assertion below it vacuous.
    expect(all).toBeGreaterThan(0);
    expect(all).toBe(one);
    expect(all).toBeLessThanOrEqual(12);
  });

  it("keeps each experience's newest disposition and observation when read alongside the cohort", async () => {
    // Grouping in memory is what replaced the per-experience queries, so the
    // "first row wins" reads it feeds — current disposition, latest capture —
    // only hold if the batch's ordering survives grouping across experiences.
    await seedFanOutCohort();
    const subject = FAN_OUT_IDS[0];
    if (subject === undefined) throw new Error("Expected a fan-out subject.");
    await db.insert(intelligemsExperienceDispositions).values([
      {
        experienceId: subject,
        disposition: "excluded_non_attribution",
        reason: "Older decision.",
        actorKind: "system",
        createdAt: new Date("2026-07-21T10:00:00.000Z"),
      },
      {
        experienceId: subject,
        disposition: "ignored",
        reason: "Newer decision.",
        actorKind: "user",
        createdAt: new Date("2026-07-22T10:00:00.000Z"),
      },
    ]);
    // A later capture arrives on a later ingest run; the observation table is
    // unique on (experience, variation, redirect, ingest run).
    const laterRunId = await createFanOutIngestRun();
    await db.insert(intelligemsMemberResolutionObservations).values({
      experienceId: subject,
      variationId: `${subject}-variant`,
      redirectId: `${subject}-variant-redirect`,
      ingestRunId: laterRunId,
      effectiveUrl: `https://example.com/${subject}/variant`,
      captureStatus: "failed",
      errorCode: "http_error",
      sanitizedEvidence: {},
      observedAt: new Date("2026-07-23T10:00:00.000Z"),
      liveCapture: true,
    });

    const readDao = createIntelligemsRolloutReadDao(db);
    const dryRun = await runIntelligemsJulyRolloutDryRun({
      dao: {
        ...readDao,
        async loadCandidates(): Promise<IntelligemsAutomationCandidate[]> {
          return (await readDao.loadCandidates()).filter(
            (candidate: IntelligemsAutomationCandidate) =>
              FAN_OUT_IDS.includes(candidate.experienceId),
          );
        },
      },
      now: new Date("2026-07-29T20:00:00.000Z"),
    });

    const reviewed = dryRun.experiences.find(
      (experience) => experience.experienceId === subject,
    );
    expect(reviewed?.disposition).toMatchObject({
      value: "ignored",
      reason: "Newer decision.",
      actorKind: "user",
      historyCount: 2,
    });
    expect(reviewed?.members[1]).toMatchObject({
      latestCaptureStatus: "failed",
      latestCaptureErrorCode: "http_error",
    });
    // The other five keep their own rows rather than inheriting the subject's.
    for (const experience of dryRun.experiences) {
      if (experience.experienceId === subject) continue;
      expect(experience.disposition).toMatchObject({
        value: "default",
        historyCount: 0,
      });
      expect(experience.members[1]).toMatchObject({
        latestCaptureStatus: "captured_tag",
      });
    }
  });

  it("preserves disposition audit history when an operator resets to default", async () => {
    await db.insert(intelligemsExperienceDispositions).values({
      experienceId: JULY_ID,
      disposition: "excluded_non_attribution",
      reason: "Approved Shopify exclusion.",
      actorKind: "system",
      createdAt: new Date("2026-07-29T10:00:00.000Z"),
    });

    const result = await overrideIntelligemsDispositionToDefault(
      createIntelligemsRolloutDispositionDao(db),
      {
        experienceId: JULY_ID,
        reason: "Approved for Attribution after evidence review.",
        actor: {
          clerkUserId: "db-rollout-user",
          email: "db-rollout@example.com",
        },
      },
    );

    expect(result.status).toBe("success");
    expect(
      await db
        .select({
          disposition: intelligemsExperienceDispositions.disposition,
          reason: intelligemsExperienceDispositions.reason,
          actorKind: intelligemsExperienceDispositions.actorKind,
          actorClerkUserId: intelligemsExperienceDispositions.actorClerkUserId,
        })
        .from(intelligemsExperienceDispositions)
        .where(eq(intelligemsExperienceDispositions.experienceId, JULY_ID))
        .orderBy(asc(intelligemsExperienceDispositions.createdAt)),
    ).toEqual([
      {
        disposition: "excluded_non_attribution",
        reason: "Approved Shopify exclusion.",
        actorKind: "system",
        actorClerkUserId: null,
      },
      {
        disposition: "default",
        reason: "Approved for Attribution after evidence review.",
        actorKind: "user",
        actorClerkUserId: "db-rollout-user",
      },
    ]);
  });
});

/**
 * The Neon serverless driver issues one HTTP request per query, so counting
 * fetches to the database host counts round trips exactly. Anything else the
 * run happens to fetch is ignored, so an unrelated request cannot turn the
 * ratchet into a flake.
 */
async function countRoundTrips(run: () => Promise<void>): Promise<number> {
  const originalFetch = globalThis.fetch;
  // The Neon driver posts to its region API host rather than the endpoint host
  // in the connection string, so match on the suffix the two share instead of
  // the full hostname.
  const databaseHost = new URL(
    process.env["DATABASE_URL"] ?? "postgresql://localhost",
  ).hostname;
  const databaseHostSuffix = databaseHost.split(".").slice(1).join(".");
  const isDatabaseRequest = (target: string): boolean => {
    const hostname = URL.parse(target)?.hostname;
    if (hostname === undefined) return false;
    if (hostname === databaseHost) return true;
    return (
      databaseHostSuffix.length > 0 &&
      hostname.endsWith(`.${databaseHostSuffix}`)
    );
  };
  let roundTrips = 0;
  globalThis.fetch = async function countingFetch(
    ...args: Parameters<typeof originalFetch>
  ): Promise<Response> {
    const [input] = args;
    const target =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    if (isDatabaseRequest(target)) roundTrips += 1;
    return originalFetch(...args);
  };
  try {
    await run();
  } finally {
    globalThis.fetch = originalFetch;
  }
  return roundTrips;
}

async function createFanOutIngestRun(): Promise<string> {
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
  if (id === undefined) throw new Error("Expected a fan-out ingest run.");
  fanOutIngestRunIds.push(id);
  return id;
}

/**
 * A cohort wide enough that a per-candidate read pattern would show up as a
 * round-trip count that scales with it: several July experiences, each with a
 * control plus a variant, and a live capture carrying an attribution tag so
 * the crosswalk lookup is exercised too.
 */
async function seedFanOutCohort(): Promise<void> {
  await db.insert(intelligemsExperienceSnapshots).values(
    FAN_OUT_IDS.map((experienceId) =>
      experienceRow({
        experienceId,
        startedAt: new Date("2026-07-10T12:00:00.000Z"),
        endedAt: new Date("2026-07-11T12:00:00.000Z"),
        status: "ended",
      }),
    ),
  );
  const ingestRunId = await createFanOutIngestRun();

  await db.insert(intelligemsSplitUrlMembers).values(
    FAN_OUT_IDS.flatMap((experienceId) => [
      {
        experienceId,
        variationId: `${experienceId}-control`,
        redirectId: `${experienceId}-control-redirect`,
        variationName: "Control",
        isControl: true,
        splitPercentage: "50.00",
        displayOrder: 0,
        originUrl: `https://example.com/${experienceId}/control`,
        destinationUrl: null,
        queryParams: [],
        skip: true,
        normalizedOriginUrl: `https://example.com/${experienceId}/control`,
        normalizedDestinationUrl: null,
        fetchedAt: FAN_OUT_OBSERVED_AT,
        ingestRunId,
      },
      {
        experienceId,
        variationId: `${experienceId}-variant`,
        redirectId: `${experienceId}-variant-redirect`,
        variationName: "Variant",
        isControl: false,
        splitPercentage: "50.00",
        displayOrder: 1,
        originUrl: `https://example.com/${experienceId}/control`,
        destinationUrl: `https://example.com/${experienceId}/variant`,
        queryParams: [],
        skip: false,
        normalizedOriginUrl: `https://example.com/${experienceId}/control`,
        normalizedDestinationUrl: `https://example.com/${experienceId}/variant`,
        fetchedAt: FAN_OUT_OBSERVED_AT,
        ingestRunId,
      },
    ]),
  );

  await db.insert(intelligemsMemberResolutionObservations).values(
    FAN_OUT_IDS.map((experienceId) => ({
      experienceId,
      variationId: `${experienceId}-variant`,
      redirectId: `${experienceId}-variant-redirect`,
      ingestRunId,
      effectiveUrl: `https://example.com/${experienceId}/variant`,
      captureStatus: "captured_tag" as const,
      attributionTag: FAN_OUT_TAG,
      sanitizedEvidence: {},
      observedAt: FAN_OUT_OBSERVED_AT,
      liveCapture: true,
    })),
  );
  await seedResolvableCrosswalk();
}

/**
 * Makes the cohort's attribution tag actually resolve. Without this every
 * request short-circuits at `crosswalk_missing`, the reporting-identity read
 * never fires, and the round-trip ratchet would not notice that read
 * regressing to one query per candidate.
 */
async function seedResolvableCrosswalk(): Promise<void> {
  await db
    .insert(channels)
    .values({ slug: "meta", displayName: "Meta" })
    .onConflictDoNothing();
  await db
    .insert(countries)
    .values({ code: "USA", displayName: "United States" })
    .onConflictDoNothing();
  await db
    .insert(products)
    .values({ slug: "eye_gel", displayName: "Eye Gel" })
    .onConflictDoNothing();

  const sourceRecord = {
    attributionTag: FAN_OUT_TAG,
    campaignName: FAN_OUT_CAMPAIGN,
    adGroupName: FAN_OUT_AD_GROUP,
    expectedProductSlug: "eye_gel",
    expectedChannelSlug: "meta" as const,
    expectedCountryCode: "USA" as const,
    sourceKind: "amazon_attribution_tag_registry" as const,
    sourceRecordId: "db-rollout-fanout-source",
    sourceStatus: "active" as const,
    sourceUpdatedAt: null,
    verifiedAt: new Date("2026-07-01T00:00:00.000Z"),
    effectiveFrom: new Date("2026-07-01T00:00:00.000Z"),
  };
  await createAttributionCrosswalkDao(db).importSourceRecords([sourceRecord]);

  const identity = validateAttributionCrosswalkSourceRecord(sourceRecord);
  await db
    .insert(dailyAttributionPerformance)
    .values({
      date: "2026-07-20",
      campaignId: FAN_OUT_CAMPAIGN,
      adGroupId: FAN_OUT_AD_GROUP,
      canonicalAdGroupKey: identity.canonicalAdGroupKey,
      publisher: "db-rollout-fanout",
      campaignName: FAN_OUT_CAMPAIGN,
      adGroupName: FAN_OUT_AD_GROUP,
      channelSlug: "meta",
      countryCode: "USA",
      productSlug: "eye_gel",
    })
    .onConflictDoNothing();
}

function experienceRow(input: {
  experienceId: string;
  startedAt: Date;
  endedAt: Date | null;
  status: "started" | "ended";
}): typeof intelligemsExperienceSnapshots.$inferInsert {
  return {
    experienceId: input.experienceId,
    name: input.experienceId,
    type: "content/url",
    category: "experiment",
    status: input.status,
    startedAt: input.startedAt,
    endedAt: input.endedAt,
    fetchedAt: new Date("2026-07-29T20:00:00.000Z"),
    rawPayload: {},
    syncStatus: "synced",
  };
}

const fanOutIngestRunIds: string[] = [];

async function cleanup(): Promise<void> {
  await db
    .delete(intelligemsMemberResolutionObservations)
    .where(
      inArray(
        intelligemsMemberResolutionObservations.experienceId,
        EXPERIENCE_IDS,
      ),
    );
  await db
    .delete(intelligemsSplitUrlMembers)
    .where(inArray(intelligemsSplitUrlMembers.experienceId, EXPERIENCE_IDS));
  await db
    .delete(intelligemsAutomationAttempts)
    .where(inArray(intelligemsAutomationAttempts.experienceId, EXPERIENCE_IDS));
  await db
    .delete(intelligemsExperienceDispositions)
    .where(
      inArray(intelligemsExperienceDispositions.experienceId, EXPERIENCE_IDS),
    );
  await db
    .delete(intelligemsExperienceSnapshots)
    .where(
      inArray(intelligemsExperienceSnapshots.experienceId, EXPERIENCE_IDS),
    );
  await db
    .delete(intelligemsAttributionCrosswalk)
    .where(eq(intelligemsAttributionCrosswalk.attributionTag, FAN_OUT_TAG));
  await db
    .delete(dailyAttributionPerformance)
    .where(eq(dailyAttributionPerformance.campaignName, FAN_OUT_CAMPAIGN));
  if (fanOutIngestRunIds.length > 0) {
    await db
      .delete(ingestRuns)
      .where(inArray(ingestRuns.id, fanOutIngestRunIds));
    fanOutIngestRunIds.length = 0;
  }
}
