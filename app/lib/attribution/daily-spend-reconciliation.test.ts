import { describe, expect, it } from "vitest";
import {
  describeSpendScope,
  enumerateDates,
  matchResolvedSpendToDates,
  reconcileDailySpend,
  resolveDailySpend,
  spendScopePlatforms,
  sumResolvedDailyAdSpend,
  SPEND_RECONCILIATION_SCOPE,
  SPEND_RECONCILIATION_SCOPE_LABEL,
  SPEND_RECONCILIATION_SCOPE_PAIRS_LABEL,
} from "./daily-spend-reconciliation";
import type {
  ChannelCountryScope,
  DailySpendReconciliationSummaryRow,
  ScopeSpendFact,
} from "./daily-spend-reconciliation.types";

const META_USA: ChannelCountryScope = {
  channelSlug: "meta",
  countryCode: "USA",
};

function summaryRow(
  date: string,
  overrides: Partial<DailySpendReconciliationSummaryRow> = {},
): DailySpendReconciliationSummaryRow {
  return {
    date,
    totalAdSpend: null,
    totalAmazonRevenue: null,
    mer: null,
    ...overrides,
  };
}

function metaUsaFact(overrides: Partial<ScopeSpendFact> = {}): ScopeSpendFact {
  return {
    channelSlug: "meta",
    countryCode: "USA",
    spend: 0,
    spendFactCount: 1,
    ...overrides,
  };
}

describe("enumerateDates", () => {
  it("returns inclusive UTC dates and handles month boundaries", () => {
    expect(enumerateDates("2026-01-30", "2026-02-02")).toEqual([
      "2026-01-30",
      "2026-01-31",
      "2026-02-01",
      "2026-02-02",
    ]);
  });

  it("returns a single date when since equals until and empty when reversed", () => {
    expect(enumerateDates("2026-03-01", "2026-03-01")).toEqual(["2026-03-01"]);
    expect(enumerateDates("2026-03-02", "2026-03-01")).toEqual([]);
  });
});

describe("reconcileDailySpend", () => {
  it("returns a recorded spend/MER unchanged even when facts differ (invariant 6)", () => {
    const result = reconcileDailySpend({
      scope: [META_USA],
      window: { since: "2026-04-01", until: "2026-04-01" },
      summaryRows: [
        summaryRow("2026-04-01", {
          totalAdSpend: 900,
          totalAmazonRevenue: 4500,
          mer: 4.2,
        }),
      ],
      coverageFactsByDate: new Map([
        ["2026-04-01", [metaUsaFact({ spend: 100, spendFactCount: 3 })]],
      ]),
    });

    const day = result.dailyByDate.get("2026-04-01");
    expect(day).toEqual({
      date: "2026-04-01",
      totalAdSpend: 900,
      totalAdSpendAvailability: "reported",
      mer: 4.2,
      merAvailability: "reported",
    });
  });

  it("resolves a null spend from complete facts and derives MER at read time", () => {
    const result = reconcileDailySpend({
      scope: [META_USA],
      window: { since: "2026-04-01", until: "2026-04-01" },
      summaryRows: [summaryRow("2026-04-01", { totalAmazonRevenue: 500 })],
      coverageFactsByDate: new Map([
        ["2026-04-01", [metaUsaFact({ spend: 100, spendFactCount: 4 })]],
      ]),
    });

    expect(result.dailyByDate.get("2026-04-01")).toEqual({
      date: "2026-04-01",
      totalAdSpend: 100,
      totalAdSpendAvailability: "resolved",
      mer: 5,
      merAvailability: "resolved",
    });
    expect(result.windowSpendComplete).toBe(true);
  });

  it("renders a covered zero-spend day as 0, not a gap (G4)", () => {
    const result = reconcileDailySpend({
      scope: [META_USA],
      window: { since: "2026-04-01", until: "2026-04-01" },
      summaryRows: [summaryRow("2026-04-01", { totalAmazonRevenue: 200 })],
      coverageFactsByDate: new Map([
        ["2026-04-01", [metaUsaFact({ spend: 0, spendFactCount: 2 })]],
      ]),
    });

    const day = result.dailyByDate.get("2026-04-01");
    expect(day?.totalAdSpend).toBe(0);
    expect(day?.totalAdSpendAvailability).toBe("resolved");
    // MER is undefined when spend is 0 (division guard), never fabricated.
    expect(day?.mer).toBeNull();
    expect(day?.merAvailability).toBe("unknown");
  });

  it("leaves spend null (unknown → hidden) when a day has no facts", () => {
    const result = reconcileDailySpend({
      scope: [META_USA],
      window: { since: "2026-04-01", until: "2026-04-01" },
      summaryRows: [summaryRow("2026-04-01", { totalAmazonRevenue: 200 })],
      coverageFactsByDate: new Map(),
    });

    const day = result.dailyByDate.get("2026-04-01");
    expect(day?.totalAdSpend).toBeNull();
    expect(day?.totalAdSpendAvailability).toBe("unknown");
    expect(result.windowSpendComplete).toBe(false);
  });

  it("treats a row with only null ad_spend (spendFactCount 0) as uncovered", () => {
    const result = reconcileDailySpend({
      scope: [META_USA],
      window: { since: "2026-04-01", until: "2026-04-01" },
      summaryRows: [summaryRow("2026-04-01")],
      coverageFactsByDate: new Map([
        ["2026-04-01", [metaUsaFact({ spend: null, spendFactCount: 0 })]],
      ]),
    });

    expect(result.dailyByDate.get("2026-04-01")?.totalAdSpendAvailability).toBe(
      "unknown",
    );
    expect(result.coverage).toEqual([
      {
        date: "2026-04-01",
        channelSlug: "meta",
        countryCode: "USA",
        covered: false,
        spend: null,
        spendFactCount: 0,
      },
    ]);
  });

  it("requires every in-scope pair to be covered before resolving a day", () => {
    const scope: ChannelCountryScope[] = [
      META_USA,
      { channelSlug: "tiktok", countryCode: "USA" },
    ];
    const result = reconcileDailySpend({
      scope,
      window: { since: "2026-04-01", until: "2026-04-01" },
      summaryRows: [summaryRow("2026-04-01", { totalAmazonRevenue: 500 })],
      coverageFactsByDate: new Map([
        ["2026-04-01", [metaUsaFact({ spend: 100, spendFactCount: 2 })]],
      ]),
    });

    // TikTok/USA has no facts → the whole day stays unknown.
    expect(result.dailyByDate.get("2026-04-01")?.totalAdSpend).toBeNull();
    expect(result.dailyByDate.get("2026-04-01")?.totalAdSpendAvailability).toBe(
      "unknown",
    );
  });

  it("sums spend across all covered in-scope pairs", () => {
    const scope: ChannelCountryScope[] = [
      META_USA,
      { channelSlug: "tiktok", countryCode: "USA" },
    ];
    const result = reconcileDailySpend({
      scope,
      window: { since: "2026-04-01", until: "2026-04-01" },
      summaryRows: [summaryRow("2026-04-01", { totalAmazonRevenue: 1200 })],
      coverageFactsByDate: new Map([
        [
          "2026-04-01",
          [
            metaUsaFact({ spend: 100, spendFactCount: 2 }),
            {
              channelSlug: "tiktok",
              countryCode: "USA",
              spend: 50,
              spendFactCount: 1,
            },
          ],
        ],
      ]),
    });

    expect(result.dailyByDate.get("2026-04-01")?.totalAdSpend).toBe(150);
    expect(result.dailyByDate.get("2026-04-01")?.mer).toBe(8);
  });

  it("writes one coverage record per in-window date × pair, marking missing dates", () => {
    const result = reconcileDailySpend({
      scope: [META_USA],
      window: { since: "2026-04-01", until: "2026-04-03" },
      summaryRows: [
        summaryRow("2026-04-01"),
        summaryRow("2026-04-02"),
        summaryRow("2026-04-03"),
      ],
      coverageFactsByDate: new Map([
        ["2026-04-01", [metaUsaFact({ spend: 100, spendFactCount: 2 })]],
        ["2026-04-03", [metaUsaFact({ spend: 40, spendFactCount: 1 })]],
      ]),
    });

    expect(result.coverage).toEqual([
      {
        date: "2026-04-01",
        channelSlug: "meta",
        countryCode: "USA",
        covered: true,
        spend: 100,
        spendFactCount: 2,
      },
      {
        date: "2026-04-02",
        channelSlug: "meta",
        countryCode: "USA",
        covered: false,
        spend: null,
        spendFactCount: 0,
      },
      {
        date: "2026-04-03",
        channelSlug: "meta",
        countryCode: "USA",
        covered: true,
        spend: 40,
        spendFactCount: 1,
      },
    ]);
    expect(result.windowSpendComplete).toBe(false);
  });

  it("throws when handed a fact for a pair outside the declared scope", () => {
    expect(() =>
      reconcileDailySpend({
        scope: [META_USA],
        window: { since: "2026-04-01", until: "2026-04-01" },
        summaryRows: [summaryRow("2026-04-01")],
        coverageFactsByDate: new Map([
          [
            "2026-04-01",
            [
              {
                channelSlug: "meta",
                countryCode: "CAN",
                spend: 5,
                spendFactCount: 1,
              },
            ],
          ],
        ]),
      }),
    ).toThrow(/out-of-scope pair/);
  });

  it("ships a Meta/USA-only default scope", () => {
    expect(SPEND_RECONCILIATION_SCOPE).toEqual([
      { channelSlug: "meta", countryCode: "USA" },
    ]);
  });

  it("refuses a non-USA pair, whose spend has no matching revenue numerator", () => {
    expect(() =>
      reconcileDailySpend({
        scope: [META_USA, { channelSlug: "meta", countryCode: "CAN" }],
        window: { since: "2026-04-01", until: "2026-04-01" },
        summaryRows: [summaryRow("2026-04-01", { totalAmazonRevenue: 500 })],
        coverageFactsByDate: new Map(),
      }),
    ).toThrow(/USA-only revenue/);
  });
});

describe("spendScopePlatforms", () => {
  it("maps the default scope to Meta only, so ROAS never spans TikTok", () => {
    expect(spendScopePlatforms(SPEND_RECONCILIATION_SCOPE)).toEqual(["META"]);
  });

  it("de-duplicates a channel spanning several countries", () => {
    expect(
      spendScopePlatforms([
        META_USA,
        { channelSlug: "meta", countryCode: "CAN" },
        { channelSlug: "tiktok", countryCode: "USA" },
      ]),
    ).toEqual(["META", "TIKTOK"]);
  });

  it("returns no platforms for an empty scope", () => {
    expect(spendScopePlatforms([])).toEqual([]);
  });
});

describe("sumResolvedDailyAdSpend", () => {
  it("sums resolved daily spend across the window", () => {
    const complete = reconcileDailySpend({
      scope: [META_USA],
      window: { since: "2026-04-01", until: "2026-04-02" },
      summaryRows: [summaryRow("2026-04-01"), summaryRow("2026-04-02")],
      coverageFactsByDate: new Map([
        ["2026-04-01", [metaUsaFact({ spend: 100, spendFactCount: 2 })]],
        ["2026-04-02", [metaUsaFact({ spend: 25, spendFactCount: 1 })]],
      ]),
    });
    expect(
      sumResolvedDailyAdSpend(
        complete.daily,
        new Set(["2026-04-01", "2026-04-02"]),
      ),
    ).toBe(125);
  });

  it("skips unknown days (null-aware) rather than treating them as 0", () => {
    const partial = reconcileDailySpend({
      scope: [META_USA],
      window: { since: "2026-04-01", until: "2026-04-02" },
      summaryRows: [summaryRow("2026-04-01"), summaryRow("2026-04-02")],
      coverageFactsByDate: new Map([
        ["2026-04-01", [metaUsaFact({ spend: 100, spendFactCount: 2 })]],
      ]),
    });
    expect(
      sumResolvedDailyAdSpend(
        partial.daily,
        new Set(["2026-04-01", "2026-04-02"]),
      ),
    ).toBe(100);
  });

  it("returns null when no day resolves to a spend value", () => {
    const unknown = reconcileDailySpend({
      scope: [META_USA],
      window: { since: "2026-04-01", until: "2026-04-01" },
      summaryRows: [summaryRow("2026-04-01")],
      coverageFactsByDate: new Map(),
    });
    expect(
      sumResolvedDailyAdSpend(unknown.daily, new Set(["2026-04-01"])),
    ).toBeNull();
  });

  it("excludes a date whose spend landed before its daily_summary row", () => {
    // 04-02 has spend facts but no summary row: counting it would divide range
    // revenue for one day by spend for two.
    const spendAheadOfRevenue = reconcileDailySpend({
      scope: [META_USA],
      window: { since: "2026-04-01", until: "2026-04-02" },
      summaryRows: [summaryRow("2026-04-01", { totalAmazonRevenue: 300 })],
      coverageFactsByDate: new Map([
        ["2026-04-01", [metaUsaFact({ spend: 100, spendFactCount: 2 })]],
        ["2026-04-02", [metaUsaFact({ spend: 25, spendFactCount: 1 })]],
      ]),
    });

    expect(
      sumResolvedDailyAdSpend(
        spendAheadOfRevenue.daily,
        new Set(["2026-04-01"]),
      ),
    ).toBe(100);
    // The date still carries resolved spend for the daily trend.
    expect(
      spendAheadOfRevenue.dailyByDate.get("2026-04-02")?.totalAdSpend,
    ).toBe(25);
  });
});

describe("describeSpendScope", () => {
  it("labels the live reconciliation scope as mapped Meta/USA ad spend", () => {
    expect(SPEND_RECONCILIATION_SCOPE_LABEL).toBe("mapped Meta/USA ad spend");
    expect(SPEND_RECONCILIATION_SCOPE_PAIRS_LABEL).toBe("Meta/USA");
    expect(describeSpendScope(SPEND_RECONCILIATION_SCOPE)).toBe(
      SPEND_RECONCILIATION_SCOPE_LABEL,
    );
  });

  it("widens the label with the scope so a surface cannot keep quoting Meta only", () => {
    expect(
      describeSpendScope([
        { channelSlug: "meta", countryCode: "USA" },
        { channelSlug: "tiktok", countryCode: "USA" },
      ]),
    ).toBe("mapped Meta/USA + TikTok/USA ad spend");
    expect(describeSpendScope([])).toBe("no in-scope ad spend");
  });

  it("falls back to the raw slug for a channel with no display name", () => {
    expect(
      describeSpendScope([{ channelSlug: "snapchat", countryCode: "USA" }]),
    ).toBe("mapped snapchat/USA ad spend");
  });
});

describe("matchResolvedSpendToDates", () => {
  /**
   * The dashboard range KPI and the agent daily-summary window both call this
   * to decide which dates an efficiency ratio may span. They publish figures
   * humans compare side by side, so "covered" has to mean one thing.
   */
  const resolution = resolveDailySpend({
    scope: [META_USA],
    summaryRows: [
      summaryRow("2026-04-01", { totalAmazonRevenue: 400 }),
      summaryRow("2026-04-02", { totalAmazonRevenue: 600 }),
    ],
    coverageFactsByDate: new Map([
      ["2026-04-01", [metaUsaFact({ spend: 100, spendFactCount: 2 })]],
    ]),
  });

  it("keeps only dates whose spend resolved, and sums those", () => {
    const matched = matchResolvedSpendToDates(resolution, [
      "2026-04-01",
      "2026-04-02",
    ]);

    expect([...matched.coveredDates]).toEqual(["2026-04-01"]);
    expect(matched.totalAdSpend).toBe(100);
  });

  it("ignores a date absent from the resolution rather than counting it", () => {
    const matched = matchResolvedSpendToDates(resolution, ["2026-04-09"]);

    expect(matched.coveredDates.size).toBe(0);
    expect(matched.totalAdSpend).toBeNull();
  });
});
