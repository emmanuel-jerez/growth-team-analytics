import { afterEach, describe, expect, it, vi } from "vitest";

import { db } from "~/lib/db";
import { fetchAttributionProductsReport } from "./attribution-products-report.server";

const QUERY = {
  campaign: { advertiserName: "Beauty Co.", campaignId: "NECKCREAM_META_USA" },
  since: "2026-07-22",
  until: "2026-07-23",
};

// The isolation statement plus the ten reads the report destructures.
const EXPECTED_STATEMENT_COUNT = 11;

afterEach(() => {
  vi.restoreAllMocks();
});

describe("fetchAttributionProductsReport read shape", () => {
  it("reads every grain in one batch led by the isolation statement", async () => {
    // The report refuses to render when its daily and per-product totals
    // disagree, and the only thing stopping a concurrent PRODUCTS ingest commit
    // from causing that is the two grains sharing a snapshot. Nothing else in
    // the suite notices if these reads go back to `Promise.all`, or if the
    // leading `set transaction` is dropped: both leave a page that fails once a
    // day, mid-ingest, on data that is fine.
    const stubbed = new Error("batch stubbed");
    const batch = vi.spyOn(db, "batch").mockRejectedValue(stubbed);

    await expect(
      fetchAttributionProductsReport({
        query: QUERY,
        now: new Date("2026-07-23T18:00:00.000Z"),
      }),
    ).rejects.toBe(stubbed);

    expect(batch).toHaveBeenCalledTimes(1);
    const statements: unknown = batch.mock.calls[0]?.[0];
    if (!Array.isArray(statements)) {
      throw new Error("Expected db.batch to receive a list of statements.");
    }
    expect(statements).toHaveLength(EXPECTED_STATEMENT_COUNT);
    expect(sqlTextOf(statements[0])).toBe(
      "set transaction isolation level repeatable read, read only",
    );
  });
});

function sqlTextOf(statement: unknown): string {
  if (
    typeof statement !== "object" ||
    statement === null ||
    !("getQuery" in statement) ||
    typeof statement.getQuery !== "function"
  ) {
    throw new Error("Expected a drizzle statement exposing getQuery().");
  }
  const query: unknown = statement.getQuery();
  if (
    typeof query !== "object" ||
    query === null ||
    !("sql" in query) ||
    typeof query.sql !== "string"
  ) {
    throw new Error("Expected the drizzle query to expose sql text.");
  }
  return query.sql;
}
