import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildAmazonAttributionMemberKey } from "~/lib/cro-split-tests/cro-split-test-validation";
import {
  buildCroSplitTestAdGroupAnnotations,
  buildCroSplitTestReports,
} from "./cro-split-test-reporting";
import type {
  CroSplitTestReportMemberRow,
  CroSplitTestReportRevenueRow,
  CroSplitTestReportSpendRow,
  CroSplitTestReportTestRow,
} from "./cro-split-test-reporting.types";

interface MockQueryBuilder {
  from(table: unknown): MockQueryBuilder;
  innerJoin(table: unknown, condition: unknown): MockQueryBuilder;
  where(condition: unknown): ReadonlyArray<unknown>;
}

const dbMockState = vi.hoisted(() => {
  const queuedRows: unknown[][] = [];

  function createQueryBuilder(rows: ReadonlyArray<unknown>): MockQueryBuilder {
    return {
      from(_table: unknown): MockQueryBuilder {
        return this;
      },
      innerJoin(_table: unknown, _condition: unknown): MockQueryBuilder {
        return this;
      },
      where(_condition: unknown): ReadonlyArray<unknown> {
        return rows;
      },
    };
  }

  return {
    queuedRows,
    select: vi.fn((_selection: unknown): MockQueryBuilder => {
      return createQueryBuilder(queuedRows.shift() ?? []);
    }),
  };
});

vi.mock("drizzle-orm", () => ({
  and: vi.fn((...conditions: unknown[]): object => ({ conditions, op: "and" })),
  between: vi.fn((field: unknown, since: unknown, until: unknown): object => ({
    field,
    since,
    until,
    op: "between",
  })),
  eq: vi.fn((left: unknown, right: unknown): object => ({
    left,
    op: "eq",
    right,
  })),
  gte: vi.fn((left: unknown, right: unknown): object => ({
    left,
    op: "gte",
    right,
  })),
  inArray: vi.fn((field: unknown, values: ReadonlyArray<unknown>): object => ({
    field,
    op: "inArray",
    values,
  })),
  isNull: vi.fn((field: unknown): object => ({ field, op: "isNull" })),
  lte: vi.fn((left: unknown, right: unknown): object => ({
    left,
    op: "lte",
    right,
  })),
  or: vi.fn((...conditions: unknown[]): object => ({ conditions, op: "or" })),
}));

vi.mock("~/lib/db", () => ({ db: { select: dbMockState.select } }));
vi.mock("~/lib/db/schema", () => ({
  croSplitTestMembers: {},
  croSplitTests: {},
  dailyAdGroupPerformance: {},
  dailyAttributionRevenue: {},
  metaAdGroupUrlMappings: {},
}));

const { invalidateCroSplitTestReportCache } =
  await import("./cro-split-test-report-cache.server");
const { fetchCroSplitTestAdGroupAnnotations, fetchCroSplitTestReports } =
  await import("./cro-split-test-reporting.server");

beforeEach(() => {
  dbMockState.queuedRows.length = 0;
  invalidateCroSplitTestReportCache();
  vi.clearAllMocks();
});

function queueDbRows(...rows: ReadonlyArray<ReadonlyArray<unknown>>): void {
  dbMockState.queuedRows.push(...rows.map((row) => [...row]));
}

function buildTest(
  overrides: Partial<CroSplitTestReportTestRow> = {},
): CroSplitTestReportTestRow {
  return {
    id: "test-1",
    name: "June neck CRO",
    productSlug: "neck_cream",
    channelSlug: "meta",
    controlUrl: "https://example.com/control",
    startsOn: "2026-06-03",
    endsOn: "2026-06-10",
    splitNotes: "50/50",
    notes: null,
    status: "active",
    winnerMemberId: null,
    winnerEffectiveDate: null,
    winnerChosenAt: null,
    winnerChosenByClerkUserId: null,
    winnerChosenByEmail: null,
    ...overrides,
  };
}

function buildMember(
  overrides: Partial<CroSplitTestReportMemberRow>,
): CroSplitTestReportMemberRow {
  const campaignName: string =
    overrides.amazonAttributionCampaignName ?? "NECKCREAM_META_USA_20260603";
  const adGroupName: string =
    overrides.amazonAttributionAdGroupName ?? "Control _NCBE1002";

  return {
    id: "member-1",
    testId: "test-1",
    role: "control",
    destinationUrl: "https://example.com/control",
    amazonAttributionCampaignName: campaignName,
    amazonAttributionAdGroupName: adGroupName,
    amazonAttributionKey: buildAmazonAttributionMemberKey({
      campaignName,
      adGroupName,
    }),
    canonicalAdGroupKey: "NECKCREAM_META_USA_20260603|CONTROL",
    splitPercentage: "50.00",
    notes: null,
    ...overrides,
  };
}

function buildSpendRow(
  overrides: Partial<CroSplitTestReportSpendRow> = {},
): CroSplitTestReportSpendRow {
  return {
    testId: "test-1",
    date: "2026-06-03",
    adSpend: "25.00",
    impressions: 1000,
    clicks: 20,
    ...overrides,
  };
}

function buildRevenueRow(
  overrides: Partial<CroSplitTestReportRevenueRow> = {},
): CroSplitTestReportRevenueRow {
  return {
    date: "2026-06-03",
    campaignName: "NECKCREAM_META_USA_20260603",
    adGroupName: "Control _NCBE1002",
    canonicalAdGroupKey: "NECKCREAM_META_USA_20260603|CONTROL",
    clickThroughs: 5,
    detailPageViews: 4,
    addToCarts: 3,
    purchases: 2,
    unitsSold: 2,
    revenueWithBrb: "100.00",
    ...overrides,
  };
}

describe("buildCroSplitTestReports", () => {
  it("combines control URL spend with control and variant revenue", () => {
    const reports = buildCroSplitTestReports({
      reportingWindow: { since: "2026-06-01", until: "2026-06-30" },
      tests: [buildTest()],
      members: [
        buildMember({ id: "member-control" }),
        buildMember({
          id: "member-variant",
          role: "variant",
          destinationUrl: "https://example.com/variant",
          amazonAttributionAdGroupName: "Variant _NCBE1003",
          amazonAttributionKey: buildAmazonAttributionMemberKey({
            campaignName: "NECKCREAM_META_USA_20260603",
            adGroupName: "Variant _NCBE1003",
          }),
          canonicalAdGroupKey: "NECKCREAM_META_USA_20260603|VARIANT",
        }),
      ],
      spendRows: [buildSpendRow({ adSpend: "40.00" })],
      revenueRows: [
        buildRevenueRow({ revenueWithBrb: "100.00" }),
        buildRevenueRow({
          adGroupName: "Variant _NCBE1003",
          canonicalAdGroupKey: "NECKCREAM_META_USA_20260603|VARIANT",
          revenueWithBrb: "60.00",
        }),
      ],
    });

    expect(reports).toHaveLength(1);
    const report = reports[0];
    expect(report).toBeDefined();
    if (report === undefined) return;

    expect(report.members.map((member) => member.role)).toEqual([
      "control",
      "variant",
    ]);
    expect(report.totals).toEqual({
      adSpend: 40,
      impressions: 1000,
      adClicks: 20,
      revenueWithBrb: 160,
      roas: 4,
    });
    expect(report.dailyRows).toEqual([
      {
        date: "2026-06-03",
        adSpend: 40,
        impressions: 1000,
        adClicks: 20,
        revenueWithBrb: 160,
        roas: 4,
      },
    ]);
  });

  it("keeps spend on the parent test and exposes member-level revenue", () => {
    const reports = buildCroSplitTestReports({
      reportingWindow: { since: "2026-06-01", until: "2026-06-30" },
      tests: [buildTest()],
      members: [
        buildMember({ id: "member-control" }),
        buildMember({
          id: "member-variant",
          role: "variant",
          destinationUrl: "https://example.com/variant",
          amazonAttributionAdGroupName: "Variant _NCBE1003",
          amazonAttributionKey: buildAmazonAttributionMemberKey({
            campaignName: "NECKCREAM_META_USA_20260603",
            adGroupName: "Variant _NCBE1003",
          }),
          canonicalAdGroupKey: "NECKCREAM_META_USA_20260603|VARIANT",
        }),
      ],
      spendRows: [buildSpendRow({ adSpend: "25.00" })],
      revenueRows: [
        buildRevenueRow({ revenueWithBrb: "80.00" }),
        buildRevenueRow({
          adGroupName: "Variant _NCBE1003",
          canonicalAdGroupKey: "NECKCREAM_META_USA_20260603|VARIANT",
          revenueWithBrb: "45.00",
        }),
      ],
    });

    const report = reports[0];
    expect(report).toBeDefined();
    if (report === undefined) return;

    expect(report.members).toMatchObject([
      {
        id: "member-control",
        revenueWithBrb: 80,
        dailyRows: [{ date: "2026-06-03", revenueWithBrb: 80 }],
      },
      {
        id: "member-variant",
        revenueWithBrb: 45,
        dailyRows: [{ date: "2026-06-03", revenueWithBrb: 45 }],
      },
    ]);
  });

  it("counts shared Attribution revenue once in parent totals", () => {
    const sharedMember = buildMember({
      id: "member-control",
      canonicalAdGroupKey: "NECKCREAM_META_USA_20260603|CONTROL",
    });
    const reports = buildCroSplitTestReports({
      reportingWindow: { since: "2026-06-01", until: "2026-06-30" },
      tests: [buildTest()],
      members: [
        sharedMember,
        buildMember({
          ...sharedMember,
          id: "member-variant",
          role: "variant",
          destinationUrl: "https://example.com/variant",
        }),
      ],
      spendRows: [buildSpendRow({ adSpend: "25.00" })],
      revenueRows: [buildRevenueRow({ revenueWithBrb: "80.00" })],
    });

    const report = reports[0];
    expect(report).toBeDefined();
    if (report === undefined) return;

    expect(report.members).toMatchObject([
      { id: "member-control", revenueWithBrb: 80 },
      { id: "member-variant", revenueWithBrb: 80 },
    ]);
    expect(report.totals.revenueWithBrb).toBe(80);
    expect(report.totals.roas).toBe(3.2);
    expect(report.dailyRows).toMatchObject([
      { date: "2026-06-03", revenueWithBrb: 80, roas: 3.2 },
    ]);
  });

  it("bounds spend and revenue by the CRO test window", () => {
    const reports = buildCroSplitTestReports({
      reportingWindow: { since: "2026-06-01", until: "2026-06-30" },
      tests: [buildTest({ startsOn: "2026-06-03", endsOn: "2026-06-05" })],
      members: [buildMember({})],
      spendRows: [
        buildSpendRow({ date: "2026-06-02", adSpend: "10.00" }),
        buildSpendRow({ date: "2026-06-03", adSpend: "20.00" }),
        buildSpendRow({ date: "2026-06-06", adSpend: "30.00" }),
      ],
      revenueRows: [
        buildRevenueRow({ date: "2026-06-02", revenueWithBrb: "50.00" }),
        buildRevenueRow({ date: "2026-06-03", revenueWithBrb: "80.00" }),
        buildRevenueRow({ date: "2026-06-06", revenueWithBrb: "90.00" }),
      ],
    });

    const report = reports[0];
    expect(report).toBeDefined();
    if (report === undefined) return;

    expect(report.totals.adSpend).toBe(20);
    expect(report.totals.revenueWithBrb).toBe(80);
    expect(report.dailyRows.map((row) => row.date)).toEqual(["2026-06-03"]);
  });

  it("uses canonical ad-group fallback when exact names are missing", () => {
    const reports = buildCroSplitTestReports({
      reportingWindow: { since: "2026-06-01", until: "2026-06-30" },
      tests: [buildTest()],
      members: [buildMember({})],
      spendRows: [],
      revenueRows: [
        buildRevenueRow({
          campaignName: null,
          adGroupName: null,
          canonicalAdGroupKey: "NECKCREAM_META_USA_20260603|CONTROL",
          revenueWithBrb: "70.00",
        }),
      ],
    });

    const report = reports[0];
    expect(report).toBeDefined();
    if (report === undefined) return;

    expect(report.totals.revenueWithBrb).toBe(70);
    expect(report.totals.roas).toBeNull();
  });

  it("marks winners and reports selected-month coverage metadata", () => {
    const reports = buildCroSplitTestReports({
      reportingWindow: { since: "2026-06-01", until: "2026-06-30" },
      tests: [
        buildTest({
          startsOn: "2026-05-30",
          endsOn: "2026-06-04",
          status: "completed",
          winnerMemberId: "member-variant",
          winnerEffectiveDate: "2026-06-05",
          winnerChosenAt: "2026-06-05T16:00:00.000Z",
          winnerChosenByEmail: "growth@example.com",
        }),
      ],
      members: [
        buildMember({ id: "member-control" }),
        buildMember({
          id: "member-variant",
          role: "variant",
          destinationUrl: "https://example.com/variant",
          amazonAttributionAdGroupName: "Variant _NCBE1003",
          amazonAttributionKey: buildAmazonAttributionMemberKey({
            campaignName: "NECKCREAM_META_USA_20260603",
            adGroupName: "Variant _NCBE1003",
          }),
          canonicalAdGroupKey: "NECKCREAM_META_USA_20260603|VARIANT",
        }),
      ],
      spendRows: [
        buildSpendRow({ date: "2026-06-01", adSpend: "25.00" }),
        buildSpendRow({ date: "2026-06-02", adSpend: "0.00" }),
        buildSpendRow({ date: "2026-06-04", adSpend: null }),
      ],
      revenueRows: [
        buildRevenueRow({
          date: "2026-06-01",
          adGroupName: "Variant _NCBE1003",
          canonicalAdGroupKey: "NECKCREAM_META_USA_20260603|VARIANT",
          revenueWithBrb: "80.00",
        }),
        buildRevenueRow({
          date: "2026-06-03",
          revenueWithBrb: "0.00",
        }),
      ],
    });

    const report = reports[0];
    expect(report).toBeDefined();
    if (report === undefined) return;

    expect(
      report.members.map((member) => ({
        id: member.id,
        isWinner: member.isWinner,
      })),
    ).toEqual([
      { id: "member-control", isWinner: false },
      { id: "member-variant", isWinner: true },
    ]);
    expect(report.coverage).toEqual({
      testWindowDays: 4,
      daysWithMatchedControlSpend: 2,
      daysWithMatchedAttributionRevenue: 2,
      datesMissingSpend: ["2026-06-03", "2026-06-04"],
      datesMissingRevenue: ["2026-06-02", "2026-06-04"],
    });
  });

  it("builds ad-group CRO annotations keyed by canonical ad-group key", () => {
    const reports = buildCroSplitTestReports({
      reportingWindow: { since: "2026-06-01", until: "2026-06-30" },
      tests: [
        buildTest({
          status: "completed",
          winnerMemberId: "member-variant",
          winnerEffectiveDate: "2026-06-05",
          winnerChosenAt: "2026-06-05T16:00:00.000Z",
        }),
      ],
      members: [
        buildMember({ id: "member-control" }),
        buildMember({
          id: "member-variant",
          role: "variant",
          destinationUrl: "https://example.com/variant",
          amazonAttributionAdGroupName: "Variant _NCBE1003",
          amazonAttributionKey: buildAmazonAttributionMemberKey({
            campaignName: "NECKCREAM_META_USA_20260603",
            adGroupName: "Variant _NCBE1003",
          }),
          canonicalAdGroupKey: "NECKCREAM_META_USA_20260603|VARIANT",
        }),
      ],
      spendRows: [],
      revenueRows: [],
    });

    expect(buildCroSplitTestAdGroupAnnotations(reports)).toEqual({
      "NECKCREAM_META_USA_20260603|CONTROL": [
        {
          testId: "test-1",
          testName: "June neck CRO",
          testStatus: "completed",
          memberId: "member-control",
          memberRole: "control",
          isWinner: false,
          winnerMemberId: "member-variant",
          winnerEffectiveDate: "2026-06-05",
          winnerChosenAt: "2026-06-05T16:00:00.000Z",
        },
      ],
      "NECKCREAM_META_USA_20260603|VARIANT": [
        {
          testId: "test-1",
          testName: "June neck CRO",
          testStatus: "completed",
          memberId: "member-variant",
          memberRole: "variant",
          isWinner: true,
          winnerMemberId: "member-variant",
          winnerEffectiveDate: "2026-06-05",
          winnerChosenAt: "2026-06-05T16:00:00.000Z",
        },
      ],
    });
  });
});

describe("fetchCroSplitTestReports", () => {
  it("returns no reports when no tests overlap the reporting window", async () => {
    queueDbRows([]);

    await expect(
      fetchCroSplitTestReports({
        since: "2026-06-01",
        until: "2026-06-30",
      }),
    ).resolves.toEqual([]);

    expect(dbMockState.select).toHaveBeenCalledTimes(1);
  });

  it("normalizes fetched test rows and combines fetched spend and revenue", async () => {
    const winnerChosenAt = new Date("2026-06-05T16:00:00.000Z");
    queueDbRows(
      [
        {
          ...buildTest({
            status: "completed",
            winnerMemberId: "member-control",
          }),
          winnerChosenAt,
        },
      ],
      [buildMember({ id: "member-control" })],
      [buildSpendRow({ adSpend: "25.00" })],
      [buildRevenueRow({ revenueWithBrb: "100.00" })],
    );

    const reports = await fetchCroSplitTestReports({
      since: "2026-06-01",
      until: "2026-06-30",
    });

    expect(dbMockState.select).toHaveBeenCalledTimes(4);
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({
      id: "test-1",
      status: "completed",
      winnerChosenAt: "2026-06-05T16:00:00.000Z",
      members: [
        {
          id: "member-control",
          isWinner: true,
          revenueWithBrb: 100,
        },
      ],
      totals: {
        adSpend: 25,
        impressions: 1000,
        adClicks: 20,
        revenueWithBrb: 100,
        roas: 4,
      },
    });
  });

  it("returns empty member reports without querying spend or revenue", async () => {
    queueDbRows([buildTest()], []);

    const reports = await fetchCroSplitTestReports({
      since: "2026-06-01",
      until: "2026-06-30",
    });

    expect(dbMockState.select).toHaveBeenCalledTimes(2);
    expect(reports).toEqual([
      expect.objectContaining({
        id: "test-1",
        members: [],
        dailyRows: [],
        totals: {
          adSpend: null,
          impressions: null,
          adClicks: null,
          revenueWithBrb: 0,
          roas: null,
        },
      }),
    ]);
  });

  it("rejects unknown fetched test statuses", async () => {
    queueDbRows([{ ...buildTest(), status: "paused" }]);

    await expect(
      fetchCroSplitTestReports({
        since: "2026-06-01",
        until: "2026-06-30",
      }),
    ).rejects.toThrow("Unknown CRO split-test status: paused");

    expect(dbMockState.select).toHaveBeenCalledTimes(1);
  });

  it("rejects unknown fetched member roles", async () => {
    queueDbRows([buildTest()], [{ ...buildMember({}), role: "challenger" }]);

    await expect(
      fetchCroSplitTestReports({
        since: "2026-06-01",
        until: "2026-06-30",
      }),
    ).rejects.toThrow("Unknown CRO split-test member role: challenger");

    expect(dbMockState.select).toHaveBeenCalledTimes(2);
  });

  it("reuses a cached monthly report projection for ad-group annotations", async () => {
    queueDbRows([buildTest()], [buildMember({ id: "member-control" })], [], []);

    const reports = await fetchCroSplitTestReports({
      since: "2026-06-01",
      until: "2026-06-30",
    });
    const annotations = await fetchCroSplitTestAdGroupAnnotations({
      since: "2026-06-01",
      until: "2026-06-30",
    });

    expect(reports).toHaveLength(1);
    expect(annotations).toEqual({
      "NECKCREAM_META_USA_20260603|CONTROL": [
        {
          testId: "test-1",
          testName: "June neck CRO",
          testStatus: "active",
          memberId: "member-control",
          memberRole: "control",
          isWinner: false,
          winnerMemberId: null,
          winnerEffectiveDate: null,
          winnerChosenAt: null,
        },
      ],
    });
    expect(dbMockState.select).toHaveBeenCalledTimes(4);
  });

  it("fetches a fresh report projection after invalidation", async () => {
    queueDbRows([buildTest()], [buildMember({ id: "member-control" })], [], []);

    await fetchCroSplitTestReports({
      since: "2026-06-01",
      until: "2026-06-30",
    });
    invalidateCroSplitTestReportCache();
    queueDbRows(
      [buildTest({ name: "Updated June neck CRO" })],
      [buildMember({ id: "member-control" })],
      [],
      [],
    );

    const reports = await fetchCroSplitTestReports({
      since: "2026-06-01",
      until: "2026-06-30",
    });

    expect(reports[0]?.name).toBe("Updated June neck CRO");
    expect(dbMockState.select).toHaveBeenCalledTimes(8);
  });
});

describe("fetchCroSplitTestAdGroupAnnotations", () => {
  it("builds annotations from fetched reports", async () => {
    queueDbRows(
      [
        buildTest({
          status: "completed",
          winnerMemberId: "member-control",
          winnerChosenAt: "2026-06-05T16:00:00.000Z",
        }),
      ],
      [buildMember({ id: "member-control" })],
      [],
      [],
    );

    await expect(
      fetchCroSplitTestAdGroupAnnotations({
        since: "2026-06-01",
        until: "2026-06-30",
      }),
    ).resolves.toEqual({
      "NECKCREAM_META_USA_20260603|CONTROL": [
        {
          testId: "test-1",
          testName: "June neck CRO",
          testStatus: "completed",
          memberId: "member-control",
          memberRole: "control",
          isWinner: true,
          winnerMemberId: "member-control",
          winnerEffectiveDate: null,
          winnerChosenAt: "2026-06-05T16:00:00.000Z",
        },
      ],
    });
  });
});
