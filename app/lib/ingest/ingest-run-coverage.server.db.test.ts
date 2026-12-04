/**
 * Runs against the shared BWS dev database. Every row this suite writes carries
 * a `db_test`-prefixed `ingest_runs.source`, which is both the fence for its
 * assertions and how `scripts/db-test-sweep.ts` clears leftovers from an
 * aborted run. Windows stay inside the reserved 2100 range so a stray row is
 * recognisable as test data on sight.
 *
 * No month of that range is claimed: `ingest_runs` has a test-owned
 * discriminator, so the suite does not need one.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { like } from "drizzle-orm";

import { db } from "../db";
import { ingestRuns } from "../db/schema";
import {
  getIngestRunWindow,
  getLatestCoveredIngestDate,
} from "./ingest-run-coverage.server";

const SOURCE = "db_test_coverage_meta";
const OTHER_SOURCE = "db_test_coverage_amazon";
const UNKNOWN_RUN_ID = "00000000-0000-0000-0000-0000000000ff";

async function insertRun(input: {
  source: string;
  since: string;
  until: string;
  status: "running" | "succeeded" | "failed";
}): Promise<string> {
  const inserted = await db
    .insert(ingestRuns)
    .values({
      source: input.source,
      windowStart: input.since,
      windowEnd: input.until,
      status: input.status,
    })
    .returning({ id: ingestRuns.id });
  const row = inserted[0];
  if (row === undefined) throw new Error("failed to seed an ingest run");
  return row.id;
}

async function clearFixtures(): Promise<void> {
  await db.delete(ingestRuns).where(like(ingestRuns.source, "db\\_test%"));
}

describe("getIngestRunWindow", () => {
  beforeEach(clearFixtures);
  afterEach(clearFixtures);

  it("reads back the window the run was told to cover", async () => {
    const runId = await insertRun({
      source: SOURCE,
      since: "2100-04-01",
      until: "2100-04-07",
      status: "failed",
    });

    await expect(getIngestRunWindow(runId)).resolves.toEqual({
      since: "2100-04-01",
      until: "2100-04-07",
    });
  });

  it("returns null for a run id that does not exist", async () => {
    await expect(getIngestRunWindow(UNKNOWN_RUN_ID)).resolves.toBeNull();
  });
});

describe("getLatestCoveredIngestDate", () => {
  beforeEach(clearFixtures);
  afterEach(clearFixtures);

  it("returns null when the source has never completed a run", async () => {
    await insertRun({
      source: SOURCE,
      since: "2100-04-01",
      until: "2100-04-07",
      status: "failed",
    });
    await insertRun({
      source: SOURCE,
      since: "2100-04-02",
      until: "2100-04-08",
      status: "running",
    });

    await expect(getLatestCoveredIngestDate(SOURCE)).resolves.toBeNull();
  });

  it("reports the newest date a successful run reached", async () => {
    await insertRun({
      source: SOURCE,
      since: "2100-04-01",
      until: "2100-04-07",
      status: "succeeded",
    });
    await insertRun({
      source: SOURCE,
      since: "2100-04-02",
      until: "2100-04-08",
      status: "succeeded",
    });

    await expect(getLatestCoveredIngestDate(SOURCE)).resolves.toBe(
      "2100-04-08",
    );
  });

  it("is not fooled by a later backfill that reached further back", async () => {
    // Ordered by coverage, not by time: a backfill run started afterwards but
    // covering older dates must not shrink what the source is known to hold.
    await insertRun({
      source: SOURCE,
      since: "2100-04-02",
      until: "2100-04-08",
      status: "succeeded",
    });
    await insertRun({
      source: SOURCE,
      since: "2100-01-01",
      until: "2100-01-31",
      status: "succeeded",
    });

    await expect(getLatestCoveredIngestDate(SOURCE)).resolves.toBe(
      "2100-04-08",
    );
  });

  it("does not read another source's coverage", async () => {
    await insertRun({
      source: OTHER_SOURCE,
      since: "2100-04-02",
      until: "2100-04-08",
      status: "succeeded",
    });

    await expect(getLatestCoveredIngestDate(SOURCE)).resolves.toBeNull();
  });
});
