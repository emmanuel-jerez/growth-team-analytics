/**
 * Database parity check for the agent-tools daily-summary window: the
 * endpoint must resolve spend and MER from real `daily_ad_performance` facts
 * exactly as the dashboard does, label each value's availability, and pair its
 * window efficiency to the spend-covered dates only.
 *
 * This file owns **October 2100** inside the reserved db-test range. Its
 * `daily_summary` writes are keyed by date alone, so — like
 * `app/lib/ingest/amazon-ingest-dao.server.db.test.ts`, which owns September
 * 2100 — the suite reserves a month of its own rather than sharing one.
 */

import { and, eq, inArray } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { db } from "~/lib/db";
import { dailyAdPerformance, dailySummary, products } from "~/lib/db/schema";

import { fetchDailySummaryWindow } from "./daily-summary.server";

/** Reported spend, resolvable spend, and an uncovered trailing day. */
const REPORTED_DATE = "2100-10-01";
const RESOLVED_DATE = "2100-10-02";
const UNCOVERED_DATE = "2100-10-03";
const TEST_DATES = [REPORTED_DATE, RESOLVED_DATE, UNCOVERED_DATE];
const RANGE = { since: REPORTED_DATE, until: UNCOVERED_DATE, days: 3 };

let productSlug = "";

async function deleteTestRows(): Promise<void> {
  await db.delete(dailySummary).where(inArray(dailySummary.date, TEST_DATES));
  await db
    .delete(dailyAdPerformance)
    .where(
      and(
        inArray(dailyAdPerformance.date, TEST_DATES),
        eq(dailyAdPerformance.channelSlug, "meta"),
        eq(dailyAdPerformance.countryCode, "USA"),
      ),
    );
}

beforeAll(async () => {
  const rows = await db.select({ slug: products.slug }).from(products).limit(1);
  const slug = rows[0]?.slug;
  if (slug === undefined) {
    throw new Error(
      "daily-summary DB test requires at least one seeded product.",
    );
  }
  productSlug = slug;
});

beforeEach(async () => {
  await deleteTestRows();

  await db.insert(dailySummary).values([
    // Recorded spend and MER: `reported` must win untouched.
    {
      date: REPORTED_DATE,
      totalAdSpend: "250.00",
      totalAmazonRevenue: "1000.00",
      mer: "4.0000",
    },
    // Stored columns null (the live shape — no writer exists), facts present.
    { date: RESOLVED_DATE, totalAmazonRevenue: "900.00" },
    // Revenue landed, in-scope spend facts have not.
    { date: UNCOVERED_DATE, totalAmazonRevenue: "500.00" },
  ]);

  await db.insert(dailyAdPerformance).values([
    {
      date: RESOLVED_DATE,
      channelSlug: "meta",
      countryCode: "USA",
      productSlug,
      adSpend: "200.00",
    },
    // A contradicting fact on the reported date proves `reported` wins.
    {
      date: REPORTED_DATE,
      channelSlug: "meta",
      countryCode: "USA",
      productSlug,
      adSpend: "999.00",
    },
  ]);
});

afterEach(deleteTestRows);

describe("fetchDailySummaryWindow against the database", () => {
  it("resolves spend and MER per day and pairs window totals to covered dates", async () => {
    const window = await fetchDailySummaryWindow(RANGE);

    expect(window.spendScope.label).toBe("mapped Meta/USA ad spend");
    expect(window.days.map((day) => day.date)).toEqual(TEST_DATES);

    expect(window.days[0]).toMatchObject({
      date: REPORTED_DATE,
      totalAdSpend: 250,
      totalAdSpendAvailability: "reported",
      mer: 4,
      merAvailability: "reported",
    });
    expect(window.days[1]).toMatchObject({
      date: RESOLVED_DATE,
      totalAdSpend: 200,
      totalAdSpendAvailability: "resolved",
      mer: 4.5,
      merAvailability: "resolved",
    });
    expect(window.days[2]).toMatchObject({
      date: UNCOVERED_DATE,
      totalAdSpend: null,
      totalAdSpendAvailability: "unknown",
      mer: null,
      merAvailability: "unknown",
    });

    // Revenue spans all three days; efficiency spans only the covered two.
    expect(window.totals).toEqual({
      totalAdSpend: 450,
      totalAmazonRevenue: 2400,
      amazonRevenueWithResolvedSpend: 1900,
      contributionMargin: null,
      mer: 1900 / 450,
      spendCoveredDays: 2,
    });
  });

  it("keeps a date with spend facts but no summary row out of days", async () => {
    await db.insert(dailyAdPerformance).values({
      date: UNCOVERED_DATE,
      channelSlug: "meta",
      countryCode: "USA",
      productSlug,
      adSpend: "50.00",
    });
    await db.delete(dailySummary).where(eq(dailySummary.date, UNCOVERED_DATE));

    const window = await fetchDailySummaryWindow(RANGE);

    // The spend-only date belongs to attribution-grid, so it neither appears
    // as a day nor contributes to the window spend total.
    expect(window.days.map((day) => day.date)).toEqual([
      REPORTED_DATE,
      RESOLVED_DATE,
    ]);
    expect(window.totals.totalAdSpend).toBe(450);
    expect(window.totals.spendCoveredDays).toBe(2);
  });
});
