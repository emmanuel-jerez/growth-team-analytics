import { eq, inArray, sql } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { db } from "../db";
import {
  channels,
  dailyAdGroupPerformance,
  ingestRuns,
  metaAdCreativeUrlCache,
  metaUrlSpendCoverageDiagnostics,
} from "../db/schema";
import {
  META_ADS_SOURCE,
  type MetaUrlCoverageDiagnosticRow,
} from "./meta-url-matched-spend.types";
import {
  createMetaUrlMatchedSpendIngestDao,
  META_CREATIVE_CACHE_BATCH_SIZE,
  pruneMetaUrlCoverageDiagnostics,
} from "./meta-url-matched-spend-dao.server";

const TEST_ROW_COUNT = 2800;
const TEST_PREFIX = "DB_TEST_META_URL_COVERAGE";
const STALE_KEY = `${TEST_PREFIX}_OLD|TOF`;
const CURRENT_KEY = `${TEST_PREFIX}_CURRENT|TOF`;
const UNRELATED_KEY = `${TEST_PREFIX}_UNRELATED|TOF`;
const CACHE_AD_ID = `${TEST_PREFIX}_CACHE_AD`;
const CACHE_BATCH_PREFIX = `${TEST_PREFIX}_CACHE_BATCH_`;

let runIds: string[] = [];

afterEach(async () => {
  await db
    .delete(metaAdCreativeUrlCache)
    .where(
      sql`${metaAdCreativeUrlCache.adId} = ${CACHE_AD_ID} or ${metaAdCreativeUrlCache.adId} like ${`${CACHE_BATCH_PREFIX}%`}`,
    );
  await db
    .delete(dailyAdGroupPerformance)
    .where(
      inArray(dailyAdGroupPerformance.canonicalAdGroupKey, [
        STALE_KEY,
        CURRENT_KEY,
        UNRELATED_KEY,
      ]),
    );
  if (runIds.length === 0) return;
  await db.delete(ingestRuns).where(inArray(ingestRuns.id, runIds));
  runIds = [];
});

describe("Meta URL matched spend DAO", () => {
  it("batches creative cache reads and writes above the statement limit", async () => {
    const dao = createMetaUrlMatchedSpendIngestDao(db);
    const fetchedAt = new Date("2026-07-01T00:00:00Z");
    const entries = Array.from(
      { length: META_CREATIVE_CACHE_BATCH_SIZE + 1 },
      (_value: unknown, index: number) => ({
        adId: `${CACHE_BATCH_PREFIX}${index}`,
        creatives: [{ id: `creative-${index}` }],
        fetchedAt,
      }),
    );

    await dao.upsertCreativeCache(entries, new Date("2026-01-01T00:00:00Z"));
    const cached = await dao.listFreshCreativeCache(
      entries.map((entry) => entry.adId),
      new Date("2026-06-30T00:00:00Z"),
    );

    expect(cached).toHaveLength(META_CREATIVE_CACHE_BATCH_SIZE + 1);
    expect(new Set(cached.map((entry) => entry.adId))).toEqual(
      new Set(entries.map((entry) => entry.adId)),
    );
  });

  it("round-trips fresh creative JSON and replaces stale cache payloads", async () => {
    const dao = createMetaUrlMatchedSpendIngestDao(db);
    const firstFetchedAt = new Date("2026-07-01T00:00:00Z");
    await dao.upsertCreativeCache(
      [
        {
          adId: CACHE_AD_ID,
          creatives: [{ id: "creative-old", object_url: "https://old.test" }],
          fetchedAt: firstFetchedAt,
        },
      ],
      new Date("2026-01-01T00:00:00Z"),
    );

    expect(
      await dao.listFreshCreativeCache(
        [CACHE_AD_ID],
        new Date("2026-06-30T23:59:59Z"),
      ),
    ).toEqual([
      {
        adId: CACHE_AD_ID,
        creatives: [{ id: "creative-old", object_url: "https://old.test" }],
        fetchedAt: firstFetchedAt,
      },
    ]);
    expect(
      await dao.listFreshCreativeCache(
        [CACHE_AD_ID],
        new Date("2026-07-01T00:00:00Z"),
      ),
    ).toEqual([]);

    const refreshedAt = new Date("2026-07-02T00:00:00Z");
    await dao.upsertCreativeCache(
      [{ adId: CACHE_AD_ID, creatives: [], fetchedAt: refreshedAt }],
      new Date("2026-01-01T00:00:00Z"),
    );
    expect(
      await dao.listFreshCreativeCache(
        [CACHE_AD_ID],
        new Date("2026-07-01T23:59:59Z"),
      ),
    ).toEqual([{ adId: CACHE_AD_ID, creatives: [], fetchedAt: refreshedAt }]);

    await dao.upsertCreativeCache([], new Date("2026-07-03T00:00:00Z"));
    expect(
      await dao.listFreshCreativeCache(
        [CACHE_AD_ID],
        new Date("2026-01-01T00:00:00Z"),
      ),
    ).toEqual([]);
  });

  it("prunes expired and superseded detail without deleting ingest summaries", async () => {
    const startedAtValues = [
      "2100-01-01T00:00:00Z",
      "2100-01-01T01:00:00Z",
      "2100-01-01T02:00:00Z",
    ];
    const ids: string[] = [];
    for (const startedAt of startedAtValues) {
      const inserted = await db
        .insert(ingestRuns)
        .values({
          source: META_ADS_SOURCE,
          windowStart: "2100-01-01",
          windowEnd: "2100-01-01",
          status: "succeeded",
          startedAt: new Date(startedAt),
        })
        .returning({ id: ingestRuns.id });
      const id = inserted[0]?.id;
      if (id === undefined) throw new Error("Expected an ingest run id.");
      ids.push(id);
      runIds.push(id);
    }
    const currentRun = await db
      .insert(ingestRuns)
      .values({
        source: META_ADS_SOURCE,
        windowStart: "2100-01-01",
        windowEnd: "2100-01-01",
        status: "running",
        startedAt: new Date("2100-01-01T03:00:00Z"),
      })
      .returning({ id: ingestRuns.id });
    const currentRunId = currentRun[0]?.id;
    if (currentRunId === undefined) throw new Error("Expected current run id.");
    const newestSucceededRunId = ids[2];
    const previousSucceededRunId = ids[1];
    if (
      newestSucceededRunId === undefined ||
      previousSucceededRunId === undefined
    ) {
      throw new Error("Expected the retained succeeded run ids.");
    }
    runIds.push(currentRunId);

    await db.insert(metaUrlSpendCoverageDiagnostics).values([
      ...ids.map((ingestRunId, index) => ({
        ingestRunId,
        ...makeCoverageDiagnosticRow(index),
        date: "2100-01-01",
      })),
      {
        ingestRunId: currentRunId,
        ...makeCoverageDiagnosticRow(10),
        date: "2100-01-01",
      },
      {
        ingestRunId: newestSucceededRunId,
        ...makeCoverageDiagnosticRow(11),
        date: "2100-01-02",
        createdAt: new Date("2000-01-01T00:00:00Z"),
      },
    ]);

    await pruneMetaUrlCoverageDiagnostics(
      db,
      currentRunId,
      new Date("2026-07-10T20:00:00Z"),
    );

    const details = await db
      .select({ ingestRunId: metaUrlSpendCoverageDiagnostics.ingestRunId })
      .from(metaUrlSpendCoverageDiagnostics)
      .where(inArray(metaUrlSpendCoverageDiagnostics.ingestRunId, runIds));
    expect(new Set(details.map((row) => row.ingestRunId))).toEqual(
      new Set([currentRunId, newestSucceededRunId, previousSucceededRunId]),
    );
    const summaries = await db
      .select({ id: ingestRuns.id })
      .from(ingestRuns)
      .where(inArray(ingestRuns.id, runIds));
    expect(summaries).toHaveLength(4);
  });

  it("inserts chunked coverage diagnostics and finalizes the ingest run", async () => {
    const dao = createMetaUrlMatchedSpendIngestDao(db);
    const run = await dao.startRun({
      source: META_ADS_SOURCE,
      windowStart: "2026-06-01",
      windowEnd: "2026-06-10",
    });
    runIds.push(run.id);

    const coverageDiagnostics = Array.from(
      { length: TEST_ROW_COUNT },
      (_value: unknown, index: number): MetaUrlCoverageDiagnosticRow =>
        makeCoverageDiagnosticRow(index),
    );

    const result = await dao.commitSuccess({
      runId: run.id,
      rows: [],
      adGroupRows: [],
      staleAdGroupCleanupRows: [],
      coverageDiagnostics,
      sourceAsOf: undefined,
    });

    expect(result).toEqual({
      rowsWritten: 0,
      adGroupRowsWritten: 0,
      staleAdGroupCleanupTargets: 0,
      coverageDiagnosticsWritten: TEST_ROW_COUNT,
    });

    const runRows = await db
      .select({
        status: ingestRuns.status,
        rowsWritten: ingestRuns.rowsWritten,
      })
      .from(ingestRuns)
      .where(eq(ingestRuns.id, run.id));
    const runRow = runRows[0];
    if (runRow === undefined) {
      throw new Error("Expected the test ingest run to exist.");
    }
    expect(runRow).toEqual({ status: "succeeded", rowsWritten: 0 });

    const countRows = await db
      .select({
        count: sql<number>`count(*)::int`,
      })
      .from(metaUrlSpendCoverageDiagnostics)
      .where(eq(metaUrlSpendCoverageDiagnostics.ingestRunId, run.id));
    expect(countRows[0]?.count).toBe(TEST_ROW_COUNT);
  });

  it("deletes only scoped stale ad-group rows before writing corrected rows", async () => {
    await db
      .insert(channels)
      .values({ slug: "meta", displayName: "Meta" })
      .onConflictDoNothing();
    await db.insert(dailyAdGroupPerformance).values([
      {
        date: "2026-06-01",
        channelSlug: "meta",
        canonicalAdGroupKey: STALE_KEY,
        adSpend: "9.00",
        impressions: 90,
        clicks: 9,
      },
      {
        date: "2026-06-02",
        channelSlug: "meta",
        canonicalAdGroupKey: STALE_KEY,
        adSpend: "8.00",
        impressions: 80,
        clicks: 8,
      },
      {
        date: "2026-06-01",
        channelSlug: "meta",
        canonicalAdGroupKey: UNRELATED_KEY,
        adSpend: "7.00",
        impressions: 70,
        clicks: 7,
      },
    ]);

    const dao = createMetaUrlMatchedSpendIngestDao(db);
    const run = await dao.startRun({
      source: META_ADS_SOURCE,
      windowStart: "2026-06-01",
      windowEnd: "2026-06-01",
    });
    runIds.push(run.id);

    const result = await dao.commitSuccess({
      runId: run.id,
      rows: [],
      adGroupRows: [
        {
          date: "2026-06-01",
          channelSlug: "meta",
          canonicalAdGroupKey: CURRENT_KEY,
          adSpend: "10.00",
          impressions: 100,
          clicks: 10,
        },
      ],
      staleAdGroupCleanupRows: [
        {
          date: "2026-06-01",
          channelSlug: "meta",
          canonicalAdGroupKey: STALE_KEY,
        },
      ],
      coverageDiagnostics: [],
      sourceAsOf: undefined,
    });

    expect(result).toEqual({
      rowsWritten: 0,
      adGroupRowsWritten: 1,
      staleAdGroupCleanupTargets: 1,
      coverageDiagnosticsWritten: 0,
    });

    const rows = await db
      .select({
        date: dailyAdGroupPerformance.date,
        canonicalAdGroupKey: dailyAdGroupPerformance.canonicalAdGroupKey,
        adSpend: dailyAdGroupPerformance.adSpend,
        impressions: dailyAdGroupPerformance.impressions,
        clicks: dailyAdGroupPerformance.clicks,
      })
      .from(dailyAdGroupPerformance)
      .where(
        inArray(dailyAdGroupPerformance.canonicalAdGroupKey, [
          STALE_KEY,
          CURRENT_KEY,
          UNRELATED_KEY,
        ]),
      );

    expect(
      rows.sort((left, right): number =>
        `${left.date}|${left.canonicalAdGroupKey}`.localeCompare(
          `${right.date}|${right.canonicalAdGroupKey}`,
        ),
      ),
    ).toEqual([
      {
        date: "2026-06-01",
        canonicalAdGroupKey: CURRENT_KEY,
        adSpend: "10.00",
        impressions: 100,
        clicks: 10,
      },
      {
        date: "2026-06-01",
        canonicalAdGroupKey: UNRELATED_KEY,
        adSpend: "7.00",
        impressions: 70,
        clicks: 7,
      },
      {
        date: "2026-06-02",
        canonicalAdGroupKey: STALE_KEY,
        adSpend: "8.00",
        impressions: 80,
        clicks: 8,
      },
    ]);
  });

  it("restores a remaining current aggregate after deleting a superseded old key", async () => {
    await db
      .insert(channels)
      .values({ slug: "meta", displayName: "Meta" })
      .onConflictDoNothing();
    await db.insert(dailyAdGroupPerformance).values([
      {
        date: "2026-06-01",
        channelSlug: "meta",
        canonicalAdGroupKey: STALE_KEY,
        adSpend: "9.00",
        impressions: 90,
        clicks: 9,
      },
      {
        date: "2026-06-01",
        channelSlug: "meta",
        canonicalAdGroupKey: UNRELATED_KEY,
        adSpend: "7.00",
        impressions: 70,
        clicks: 7,
      },
    ]);

    const dao = createMetaUrlMatchedSpendIngestDao(db);
    const run = await dao.startRun({
      source: META_ADS_SOURCE,
      windowStart: "2026-06-01",
      windowEnd: "2026-06-01",
    });
    runIds.push(run.id);

    const result = await dao.commitSuccess({
      runId: run.id,
      rows: [],
      adGroupRows: [
        {
          date: "2026-06-01",
          channelSlug: "meta",
          canonicalAdGroupKey: STALE_KEY,
          adSpend: "3.00",
          impressions: 30,
          clicks: 3,
        },
        {
          date: "2026-06-01",
          channelSlug: "meta",
          canonicalAdGroupKey: CURRENT_KEY,
          adSpend: "10.00",
          impressions: 100,
          clicks: 10,
        },
      ],
      staleAdGroupCleanupRows: [
        {
          date: "2026-06-01",
          channelSlug: "meta",
          canonicalAdGroupKey: STALE_KEY,
        },
      ],
      coverageDiagnostics: [],
      sourceAsOf: undefined,
    });

    expect(result).toEqual({
      rowsWritten: 0,
      adGroupRowsWritten: 2,
      staleAdGroupCleanupTargets: 1,
      coverageDiagnosticsWritten: 0,
    });

    const rows = await db
      .select({
        date: dailyAdGroupPerformance.date,
        canonicalAdGroupKey: dailyAdGroupPerformance.canonicalAdGroupKey,
        adSpend: dailyAdGroupPerformance.adSpend,
        impressions: dailyAdGroupPerformance.impressions,
        clicks: dailyAdGroupPerformance.clicks,
      })
      .from(dailyAdGroupPerformance)
      .where(
        inArray(dailyAdGroupPerformance.canonicalAdGroupKey, [
          STALE_KEY,
          CURRENT_KEY,
          UNRELATED_KEY,
        ]),
      );

    expect(
      rows.sort((left, right): number =>
        `${left.date}|${left.canonicalAdGroupKey}`.localeCompare(
          `${right.date}|${right.canonicalAdGroupKey}`,
        ),
      ),
    ).toEqual([
      {
        date: "2026-06-01",
        canonicalAdGroupKey: CURRENT_KEY,
        adSpend: "10.00",
        impressions: 100,
        clicks: 10,
      },
      {
        date: "2026-06-01",
        canonicalAdGroupKey: STALE_KEY,
        adSpend: "3.00",
        impressions: 30,
        clicks: 3,
      },
      {
        date: "2026-06-01",
        canonicalAdGroupKey: UNRELATED_KEY,
        adSpend: "7.00",
        impressions: 70,
        clicks: 7,
      },
    ]);
  });

  it("deletes partial coverage diagnostics when a run fails", async () => {
    const dao = createMetaUrlMatchedSpendIngestDao(db);
    const run = await dao.startRun({
      source: META_ADS_SOURCE,
      windowStart: "2026-06-01",
      windowEnd: "2026-06-10",
    });
    runIds.push(run.id);

    await db
      .insert(metaUrlSpendCoverageDiagnostics)
      .values({ ingestRunId: run.id, ...makeCoverageDiagnosticRow(0) });

    await dao.commitFailure({
      runId: run.id,
      errorMessage: "Synthetic test failure",
    });

    const countRows = await db
      .select({
        count: sql<number>`count(*)::int`,
      })
      .from(metaUrlSpendCoverageDiagnostics)
      .where(eq(metaUrlSpendCoverageDiagnostics.ingestRunId, run.id));
    expect(countRows[0]?.count).toBe(0);

    const runRows = await db
      .select({
        status: ingestRuns.status,
        errorMessage: ingestRuns.errorMessage,
      })
      .from(ingestRuns)
      .where(eq(ingestRuns.id, run.id));
    expect(runRows[0]).toEqual({
      status: "failed",
      errorMessage: "Synthetic test failure",
    });
  });
});

function makeCoverageDiagnosticRow(
  index: number,
): MetaUrlCoverageDiagnosticRow {
  return {
    date: "2026-06-01",
    normalizedDestinationUrl: `https://amazon.beautyco.example/${TEST_PREFIX.toLowerCase()}-${index}`,
    rawDestinationUrlSample: `https://amazon.beautyco.example/${TEST_PREFIX.toLowerCase()}-${index}?utm_source=meta`,
    destinationUrlIndex: 0,
    destinationUrlCount: 1,
    campaignId: `${TEST_PREFIX}-campaign`,
    campaignName: `${TEST_PREFIX} Campaign`,
    adSetId: `${TEST_PREFIX}-adset`,
    adSetName: `${TEST_PREFIX} Ad Set`,
    adId: `${TEST_PREFIX}-ad-${index}`,
    adName: `${TEST_PREFIX} Ad ${index}`,
    adSpend: "1.00",
    impressions: 10,
    clicks: 1,
    outboundClicks: null,
    landingPageViews: null,
    matchStatus: "unmapped",
    matchedChannelSlug: null,
    matchedCountryCode: null,
    matchedProductSlug: null,
    matchedCanonicalAdGroupKey: null,
    productMatchCandidates: [],
    adGroupMatchCandidates: [],
    reviewReason: "Destination URL has spend but no active product mapping.",
  };
}
