import { and, eq, inArray } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { db } from "../db";
import { dailyNorthbeamAdPerformance, ingestRuns } from "../db/schema";
import { createNorthbeamIngestDao } from "./northbeam-dao.server";
import {
  NORTHBEAM_SOURCE,
  type NorthbeamPerformanceRow,
} from "./northbeam-ingest.types";
import type { NorthbeamAttributionOptions } from "./northbeam-client.types";

/**
 * Fenced by the `db_test` platform value plus the reserved `2100-*` date
 * range, so this suite is safe on dirty shared state and never asserts a
 * global count.
 */
const PLATFORM = "db_test_northbeam";
const FETCHED_AT = new Date("2100-03-03T12:00:00Z");
/** Deliberately not `FETCHED_AT`: the two answer different questions. */
const SOURCE_AS_OF = new Date("2100-03-02T23:59:59.999Z");
const ATTRIBUTION: NorthbeamAttributionOptions = {
  model: "northbeam_custom",
  windowDays: 7,
  accountingMode: "accrual",
};
let runIds: string[] = [];

afterEach(async () => {
  await db
    .delete(dailyNorthbeamAdPerformance)
    .where(eq(dailyNorthbeamAdPerformance.platform, PLATFORM));
  if (runIds.length > 0) {
    await db.delete(ingestRuns).where(inArray(ingestRuns.id, runIds));
    runIds = [];
  }
});

function makeRow(
  date: string,
  adId: string,
  overrides: Partial<NorthbeamPerformanceRow> = {},
): NorthbeamPerformanceRow {
  return {
    date,
    platform: PLATFORM,
    campaignId: "db_test_campaign",
    campaignName: "DB Test Campaign",
    adSetId: "db_test_adset",
    adSetName: "DB Test Ad Set",
    adId,
    adName: `DB Test Ad ${adId}`,
    kind: "",
    status: "Active",
    attributionModel: ATTRIBUTION.model,
    attributionWindowDays: ATTRIBUTION.windowDays,
    accountingMode: ATTRIBUTION.accountingMode,
    spend: "10.500000",
    attributedRevenue: "20.250000",
    transactions: "0.111111",
    visits: "4.000000",
    impressions: "100.000000",
    ...overrides,
  };
}

async function startRun(since: string, until: string): Promise<string> {
  const dao = createNorthbeamIngestDao(db);
  const run = await dao.startRun({
    source: NORTHBEAM_SOURCE,
    windowStart: since,
    windowEnd: until,
  });
  runIds.push(run.id);
  return run.id;
}

/** Opens a run and commits `rows` for the given window in one step. */
async function ingest(
  since: string,
  until: string,
  rows: NorthbeamPerformanceRow[],
  attribution: NorthbeamAttributionOptions = ATTRIBUTION,
): Promise<{ runId: string; rowsWritten: number }> {
  const dao = createNorthbeamIngestDao(db);
  const runId = await startRun(since, until);
  const { rowsWritten } = await dao.commitSuccess({
    runId,
    window: { since, until },
    attribution,
    rows,
    fetchedAt: FETCHED_AT,
    sourceAsOf: SOURCE_AS_OF,
  });
  return { runId, rowsWritten };
}

async function readRows(): Promise<
  Array<{
    date: string;
    adId: string;
    spend: string | null;
    transactions: string | null;
    impressions: string | null;
  }>
> {
  return db
    .select({
      date: dailyNorthbeamAdPerformance.date,
      adId: dailyNorthbeamAdPerformance.adId,
      spend: dailyNorthbeamAdPerformance.spend,
      transactions: dailyNorthbeamAdPerformance.transactions,
      impressions: dailyNorthbeamAdPerformance.impressions,
    })
    .from(dailyNorthbeamAdPerformance)
    .where(eq(dailyNorthbeamAdPerformance.platform, PLATFORM))
    .orderBy(
      dailyNorthbeamAdPerformance.date,
      dailyNorthbeamAdPerformance.adId,
    );
}

describe("Northbeam ingest DAO", () => {
  it("writes rows and marks the run succeeded with a row count", async () => {
    const { runId, rowsWritten } = await ingest("2100-03-01", "2100-03-02", [
      makeRow("2100-03-01", "ad-1"),
      makeRow("2100-03-02", "ad-2"),
    ]);

    expect(rowsWritten).toBe(2);
    expect(await readRows()).toHaveLength(2);

    const run = await db
      .select({
        status: ingestRuns.status,
        rowsWritten: ingestRuns.rowsWritten,
        sourceAsOf: ingestRuns.sourceAsOf,
      })
      .from(ingestRuns)
      .where(eq(ingestRuns.id, runId));
    expect(run[0]?.status).toBe("succeeded");
    expect(run[0]?.rowsWritten).toBe(2);
    // The data's horizon, not the moment the run happened to execute — a
    // freshness reader that saw the clock here would call the data a day
    // fresher than it is.
    expect(run[0]?.sourceAsOf?.toISOString()).toBe(SOURCE_AS_OF.toISOString());
  });

  it("preserves fractional transactions and impressions rather than rounding", async () => {
    await ingest("2100-03-01", "2100-03-01", [
      makeRow("2100-03-01", "ad-1", {
        transactions: "0.111111",
        impressions: "156922.708333",
      }),
    ]);

    // Multi-touch attribution splits events across touchpoints, so counts
    // arrive fractional too. Integer columns here would erase low-volume ads'
    // conversions and quietly shave attributed impressions.
    const stored = await readRows();
    expect(stored[0]?.transactions).toBe("0.111111");
    expect(stored[0]?.impressions).toBe("156922.708333");
  });

  it("is idempotent: the same window ingested twice leaves one row per key", async () => {
    await ingest("2100-03-01", "2100-03-01", [makeRow("2100-03-01", "ad-1")]);
    await ingest("2100-03-01", "2100-03-01", [makeRow("2100-03-01", "ad-1")]);

    expect(await readRows()).toHaveLength(1);
  });

  it("applies a restatement, including dropping rows the restatement removed", async () => {
    await ingest("2100-03-01", "2100-03-01", [
      makeRow("2100-03-01", "ad-1", { spend: "10.000000" }),
      makeRow("2100-03-01", "ad-vanishes"),
    ]);
    await ingest("2100-03-01", "2100-03-01", [
      makeRow("2100-03-01", "ad-1", { spend: "99.000000" }),
    ]);

    const rows = await readRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.adId).toBe("ad-1");
    expect(rows[0]?.spend).toBe("99.000000");
  });

  it("clears a day the source now reports as empty", async () => {
    await ingest("2100-03-01", "2100-03-02", [
      makeRow("2100-03-01", "ad-1"),
      makeRow("2100-03-02", "ad-2"),
    ]);

    // Re-fetching the same window with nothing for 03-02 must not leave the
    // old numbers behind: the replace is driven by the requested window, not
    // by whatever rows came back.
    await ingest("2100-03-01", "2100-03-02", [makeRow("2100-03-01", "ad-1")]);

    const rows = await readRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.date).toBe("2100-03-01");
  });

  it("clears the whole window when the source returns nothing at all", async () => {
    await ingest("2100-03-01", "2100-03-02", [
      makeRow("2100-03-01", "ad-1"),
      makeRow("2100-03-02", "ad-2"),
    ]);
    const { rowsWritten } = await ingest("2100-03-01", "2100-03-02", []);

    expect(rowsWritten).toBe(0);
    expect(await readRows()).toHaveLength(0);
  });

  it("leaves dates outside the fetched window untouched", async () => {
    await ingest("2100-03-01", "2100-03-05", [
      makeRow("2100-03-01", "ad-1"),
      makeRow("2100-03-05", "ad-5"),
    ]);
    await ingest("2100-03-05", "2100-03-05", [
      makeRow("2100-03-05", "ad-5", { spend: "77.000000" }),
    ]);

    const rows = await readRows();
    expect(rows.map((row) => row.date)).toEqual(["2100-03-01", "2100-03-05"]);
    expect(rows[1]?.spend).toBe("77.000000");
  });

  it("does not disturb another attribution tuple over the same dates", async () => {
    const thirtyDay: NorthbeamAttributionOptions = {
      ...ATTRIBUTION,
      windowDays: 30,
    };
    await ingest(
      "2100-03-01",
      "2100-03-01",
      [makeRow("2100-03-01", "ad-1", { attributionWindowDays: 30 })],
      thirtyDay,
    );
    await ingest("2100-03-01", "2100-03-01", [makeRow("2100-03-01", "ad-1")]);

    // The 30-day row is a different series, not a stale version of the 7-day
    // one, so replacing the window must not delete it.
    const both = await db
      .select({ window: dailyNorthbeamAdPerformance.attributionWindowDays })
      .from(dailyNorthbeamAdPerformance)
      .where(eq(dailyNorthbeamAdPerformance.platform, PLATFORM))
      .orderBy(dailyNorthbeamAdPerformance.attributionWindowDays);
    expect(both.map((row) => row.window)).toEqual([7, 30]);
  });

  it("keeps non-ad rows with an empty ad id distinct by campaign and ad set", async () => {
    await ingest("2100-03-01", "2100-03-01", [
      makeRow("2100-03-01", "", { campaignId: "db_test_flow_a" }),
      makeRow("2100-03-01", "", { campaignId: "db_test_flow_b" }),
    ]);

    expect(await readRows()).toHaveLength(2);
  });

  it("writes a window larger than one insert batch", async () => {
    // Guards the Neon 64 MB request ceiling that a single batched backfill hit:
    // inserts must span several round trips rather than one giant request.
    const rows = Array.from({ length: 600 }, (_unused, index) =>
      makeRow("2100-03-01", `ad-${index}`),
    );

    const { rowsWritten } = await ingest("2100-03-01", "2100-03-01", rows);

    expect(rowsWritten).toBe(600);
    expect(await readRows()).toHaveLength(600);
  });

  it("marks the run failed without writing rows", async () => {
    const dao = createNorthbeamIngestDao(db);
    const runId = await startRun("2100-03-01", "2100-03-01");

    await dao.commitFailure({ runId, errorMessage: "db_test failure" });

    const run = await db
      .select({
        status: ingestRuns.status,
        errorMessage: ingestRuns.errorMessage,
      })
      .from(ingestRuns)
      .where(eq(ingestRuns.id, runId));
    expect(run[0]?.status).toBe("failed");
    expect(run[0]?.errorMessage).toBe("db_test failure");
    expect(await readRows()).toHaveLength(0);
  });

  it("refuses to delete an ingest run that still owns fact rows", async () => {
    const { runId } = await ingest("2100-03-01", "2100-03-01", [
      makeRow("2100-03-01", "ad-1"),
    ]);

    // ON DELETE restrict keeps provenance intact: the facts must be cleared
    // before the run row can go, which is why the db-test sweep lists this
    // table ahead of ingest_runs.
    await expect(
      db.delete(ingestRuns).where(eq(ingestRuns.id, runId)),
    ).rejects.toThrow();

    await db
      .delete(dailyNorthbeamAdPerformance)
      .where(
        and(
          eq(dailyNorthbeamAdPerformance.platform, PLATFORM),
          eq(dailyNorthbeamAdPerformance.ingestRunId, runId),
        ),
      );
  });
});
