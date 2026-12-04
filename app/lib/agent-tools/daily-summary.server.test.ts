import { describe, expect, it } from "vitest";

import { SPEND_RECONCILIATION_SCOPE } from "~/lib/attribution/daily-spend-reconciliation";
import type { ScopeSpendFact } from "~/lib/attribution/daily-spend-reconciliation.types";

import {
  buildDailySummaryWindow,
  type DailySummaryQueryRow,
} from "./daily-summary.server";

const RANGE = { since: "2026-07-01", until: "2026-07-02", days: 2 };
/** Well past every fixture date, so nothing is inside the restatement window. */
const SETTLED_NOW = new Date("2026-08-01T00:00:00.000Z");

/** A covered in-scope pair for one date: `spendFactCount > 0` is coverage. */
function metaUsaFacts(spend: number): ReadonlyArray<ScopeSpendFact> {
  return [
    { channelSlug: "meta", countryCode: "USA", spend, spendFactCount: 3 },
  ];
}

function row(overrides: Partial<DailySummaryQueryRow>): DailySummaryQueryRow {
  return {
    date: "2026-07-01",
    totalAdSpend: null,
    totalAmazonRevenue: null,
    mer: null,
    contributionMargin: null,
    notes: null,
    ...overrides,
  };
}

describe("buildDailySummaryWindow", () => {
  it("keeps a recorded spend/MER reported and sums window totals", () => {
    const window = buildDailySummaryWindow(
      RANGE,
      [
        row({
          date: "2026-07-01",
          totalAdSpend: "100.00",
          totalAmazonRevenue: "400.00",
          mer: "4.0000",
          contributionMargin: "120.00",
        }),
        row({
          date: "2026-07-02",
          totalAdSpend: "300.00",
          totalAmazonRevenue: "800.00",
          mer: "2.6667",
          notes: "promo day",
        }),
      ],
      new Map(),
      SETTLED_NOW,
    );

    expect(window.since).toBe("2026-07-01");
    expect(window.until).toBe("2026-07-02");
    expect(window.currency).toBe("USD");
    expect(window.spendScope).toEqual({
      label: "mapped Meta/USA ad spend",
      pairs: SPEND_RECONCILIATION_SCOPE,
    });
    expect(window.days).toHaveLength(2);
    expect(window.days[0]).toEqual({
      date: "2026-07-01",
      totalAdSpend: 100,
      totalAdSpendAvailability: "reported",
      totalAmazonRevenue: 400,
      mer: 4,
      merAvailability: "reported",
      contributionMargin: 120,
      notes: null,
      isPending: false,
    });
    expect(window.totals).toEqual({
      totalAdSpend: 400,
      totalAmazonRevenue: 1200,
      amazonRevenueWithResolvedSpend: 1200,
      contributionMargin: 120,
      mer: 3,
      spendCoveredDays: 2,
    });
  });

  it("resolves a null stored spend and MER from in-scope coverage facts", () => {
    const window = buildDailySummaryWindow(
      RANGE,
      [
        row({ date: "2026-07-01", totalAmazonRevenue: "400.00" }),
        row({ date: "2026-07-02", totalAmazonRevenue: "800.00" }),
      ],
      new Map([
        ["2026-07-01", metaUsaFacts(100)],
        ["2026-07-02", metaUsaFacts(300)],
      ]),
      SETTLED_NOW,
    );

    expect(window.days[0]).toMatchObject({
      totalAdSpend: 100,
      totalAdSpendAvailability: "resolved",
      mer: 4,
      merAvailability: "resolved",
    });
    expect(window.totals).toEqual({
      totalAdSpend: 400,
      totalAmazonRevenue: 1200,
      amazonRevenueWithResolvedSpend: 1200,
      contributionMargin: null,
      mer: 3,
      spendCoveredDays: 2,
    });
  });

  it("pairs the window MER to spend-covered dates only, leaving raw revenue whole", () => {
    const window = buildDailySummaryWindow(
      { since: "2026-07-01", until: "2026-07-03", days: 3 },
      [
        row({ date: "2026-07-01", totalAmazonRevenue: "400.00" }),
        // Trailing day: revenue has landed, in-scope spend facts have not.
        row({ date: "2026-07-02", totalAmazonRevenue: "600.00" }),
      ],
      new Map([["2026-07-01", metaUsaFacts(100)]]),
      SETTLED_NOW,
    );

    expect(window.days[1]).toMatchObject({
      date: "2026-07-02",
      totalAdSpend: null,
      totalAdSpendAvailability: "unknown",
      mer: null,
      merAvailability: "unknown",
    });
    // 1000 / 100 would be the naive ratio; the matched-dates MER is 400 / 100.
    expect(window.totals).toEqual({
      totalAdSpend: 100,
      totalAmazonRevenue: 1000,
      amazonRevenueWithResolvedSpend: 400,
      contributionMargin: null,
      mer: 4,
      spendCoveredDays: 1,
    });
  });

  it("treats an in-scope pair with no spend rows as unknown, never zero", () => {
    const window = buildDailySummaryWindow(
      RANGE,
      [row({ date: "2026-07-01", totalAmazonRevenue: "400.00" })],
      new Map([
        [
          "2026-07-01",
          [
            {
              channelSlug: "meta",
              countryCode: "USA",
              spend: null,
              spendFactCount: 0,
            },
          ],
        ],
      ]),
      SETTLED_NOW,
    );

    expect(window.days[0]).toMatchObject({
      totalAdSpend: null,
      totalAdSpendAvailability: "unknown",
      mer: null,
      merAvailability: "unknown",
    });
    expect(window.totals.totalAdSpend).toBeNull();
    expect(window.totals.mer).toBeNull();
    expect(window.totals.spendCoveredDays).toBe(0);
  });

  it("keeps totals null when no day has data and never divides by zero", () => {
    const window = buildDailySummaryWindow(
      RANGE,
      [row({})],
      new Map(),
      SETTLED_NOW,
    );

    expect(window.totals).toEqual({
      totalAdSpend: null,
      totalAmazonRevenue: null,
      amazonRevenueWithResolvedSpend: null,
      contributionMargin: null,
      mer: null,
      spendCoveredDays: 0,
    });
  });

  it("keeps days sparse when a date inside the range has no row", () => {
    const window = buildDailySummaryWindow(
      { since: "2026-07-01", until: "2026-07-03", days: 3 },
      [
        row({
          date: "2026-07-01",
          totalAdSpend: "100.00",
          totalAmazonRevenue: "300.00",
          mer: "3.0000",
        }),
        // 2026-07-02 has no daily_summary row and must be absent, not
        // present-with-nulls; consumers detect gaps via days.length.
        row({
          date: "2026-07-03",
          totalAdSpend: "100.00",
          totalAmazonRevenue: "500.00",
          mer: "5.0000",
        }),
      ],
      // Spend facts on the missing date belong to attribution-grid: they must
      // not conjure a daily_summary day here.
      new Map([["2026-07-02", metaUsaFacts(50)]]),
      SETTLED_NOW,
    );

    expect(window.days.map((day) => day.date)).toEqual([
      "2026-07-01",
      "2026-07-03",
    ]);
    expect(window.totals).toEqual({
      totalAdSpend: 200,
      totalAmazonRevenue: 800,
      amazonRevenueWithResolvedSpend: 800,
      contributionMargin: null,
      mer: 4,
      spendCoveredDays: 2,
    });
  });

  it("flags days inside Amazon's restatement window as pending", () => {
    // Pacific "today" is 2026-07-03, so the window covers 07-01..07-03.
    const now = new Date("2026-07-03T18:00:00.000Z");
    const window = buildDailySummaryWindow(
      { since: "2026-06-29", until: "2026-07-03", days: 5 },
      [
        row({ date: "2026-06-29", totalAmazonRevenue: "100.00" }),
        row({ date: "2026-06-30", totalAmazonRevenue: "100.00" }),
        row({ date: "2026-07-01", totalAmazonRevenue: "100.00" }),
        row({ date: "2026-07-03", totalAmazonRevenue: "100.00" }),
      ],
      new Map(),
      now,
    );

    expect(window.days.map((day) => [day.date, day.isPending])).toEqual([
      ["2026-06-29", false],
      ["2026-06-30", false],
      ["2026-07-01", true],
      ["2026-07-03", true],
    ]);
  });

  it("returns an empty window for no rows", () => {
    const window = buildDailySummaryWindow(RANGE, [], new Map(), SETTLED_NOW);
    expect(window.days).toEqual([]);
    expect(window.totals.mer).toBeNull();
    expect(window.totals.spendCoveredDays).toBe(0);
  });
});
