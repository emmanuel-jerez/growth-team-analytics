import { and, eq, inArray } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { db } from "~/lib/db";
import {
  dailyAdPerformance,
  dailySpendCoverage,
  ingestRuns,
  products,
} from "~/lib/db/schema";
import {
  recordDailySpendCoverage,
  SPEND_RECONCILIATION_SOURCE,
} from "./daily-spend-reconciliation.server";

// Far-future dates keep the fixtures clear of real ingested facts.
const D1 = "2100-01-01";
const D2 = "2100-01-02";
const D3 = "2100-01-03";
const TEST_DATES = [D1, D2, D3];
const SCOPE = [{ channelSlug: "meta", countryCode: "USA" }];

const silentLogger = { log: () => {} };

let productSlug = "";
const runIds: string[] = [];

async function seedFact(date: string, spend: string): Promise<void> {
  await db
    .insert(dailyAdPerformance)
    .values({
      date,
      channelSlug: "meta",
      countryCode: "USA",
      productSlug,
      adSpend: spend,
      impressions: 100,
      clicks: 5,
    })
    .onConflictDoUpdate({
      target: [
        dailyAdPerformance.date,
        dailyAdPerformance.channelSlug,
        dailyAdPerformance.countryCode,
        dailyAdPerformance.productSlug,
      ],
      set: { adSpend: spend },
    });
}

beforeAll(async () => {
  const rows = await db.select({ slug: products.slug }).from(products).limit(1);
  const slug = rows[0]?.slug;
  if (slug === undefined) {
    throw new Error(
      "daily-spend-reconciliation DB test requires at least one seeded product.",
    );
  }
  productSlug = slug;
});

afterEach(async () => {
  if (runIds.length > 0) {
    // Cascade drops the FK'd daily_spend_coverage rows.
    await db.delete(ingestRuns).where(inArray(ingestRuns.id, runIds));
    runIds.length = 0;
  }
  await db
    .delete(dailyAdPerformance)
    .where(
      and(
        inArray(dailyAdPerformance.date, TEST_DATES),
        eq(dailyAdPerformance.channelSlug, "meta"),
        eq(dailyAdPerformance.countryCode, "USA"),
      ),
    );
});

async function coverageForRun(
  runId: string,
): Promise<
  Array<{ date: string; covered: boolean; spend: string | null; count: number }>
> {
  const rows = await db
    .select({
      date: dailySpendCoverage.date,
      covered: dailySpendCoverage.covered,
      spend: dailySpendCoverage.spend,
      count: dailySpendCoverage.spendFactCount,
    })
    .from(dailySpendCoverage)
    .where(eq(dailySpendCoverage.reconciliationRunId, runId))
    .orderBy(dailySpendCoverage.date);
  return rows;
}

describe("recordDailySpendCoverage", () => {
  it("persists per-day coverage and marks a window with a missing day partial", async () => {
    await seedFact(D1, "100.00");
    await seedFact(D3, "40.00");

    const result = await recordDailySpendCoverage({
      window: { since: D1, until: D3 },
      scope: SCOPE,
      logger: silentLogger,
    });
    runIds.push(result.runId);

    expect(result.status).toBe("partial");
    expect(result.windowSpendComplete).toBe(false);
    expect(result.coverageRowsWritten).toBe(3);

    const runRows = await db
      .select({
        source: ingestRuns.source,
        status: ingestRuns.status,
        rowsWritten: ingestRuns.rowsWritten,
      })
      .from(ingestRuns)
      .where(eq(ingestRuns.id, result.runId));
    expect(runRows[0]?.source).toBe(SPEND_RECONCILIATION_SOURCE);
    expect(runRows[0]?.status).toBe("partial");
    expect(runRows[0]?.rowsWritten).toBe(3);

    const coverage = await coverageForRun(result.runId);
    expect(coverage).toEqual([
      { date: D1, covered: true, spend: "100.00", count: 1 },
      { date: D2, covered: false, spend: null, count: 0 },
      { date: D3, covered: true, spend: "40.00", count: 1 },
    ]);
  });

  it("marks a fully-covered window succeeded", async () => {
    await seedFact(D1, "100.00");
    await seedFact(D2, "0.00");
    await seedFact(D3, "40.00");

    const result = await recordDailySpendCoverage({
      window: { since: D1, until: D3 },
      scope: SCOPE,
      logger: silentLogger,
    });
    runIds.push(result.runId);

    expect(result.status).toBe("succeeded");
    expect(result.windowSpendComplete).toBe(true);
    const coverage = await coverageForRun(result.runId);
    expect(coverage.map((row) => row.covered)).toEqual([true, true, true]);
    expect(coverage[1]).toEqual({
      date: D2,
      covered: true,
      spend: "0.00",
      count: 1,
    });
  });

  it("is idempotent by conclusion: a rerun creates a fresh run with the same coverage", async () => {
    await seedFact(D1, "100.00");
    await seedFact(D3, "40.00");

    const first = await recordDailySpendCoverage({
      window: { since: D1, until: D3 },
      scope: SCOPE,
      logger: silentLogger,
    });
    runIds.push(first.runId);
    const second = await recordDailySpendCoverage({
      window: { since: D1, until: D3 },
      scope: SCOPE,
      logger: silentLogger,
    });
    runIds.push(second.runId);

    expect(second.runId).not.toBe(first.runId);
    const firstCoverage = await coverageForRun(first.runId);
    const secondCoverage = await coverageForRun(second.runId);
    expect(secondCoverage).toEqual(firstCoverage);
    expect(second.status).toBe(first.status);
  });
});
