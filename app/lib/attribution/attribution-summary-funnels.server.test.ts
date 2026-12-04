import { beforeEach, describe, expect, it, vi } from "vitest";

import { FUNNEL_TABLES } from "./attribution-funnel";
import type {
  FunnelAdGroupQueryRow,
  FunnelAdGroupSpendQueryRow,
} from "./attribution-funnel-adgroups.server";
import type { AdPerformanceByProductQueryRow } from "./attribution-funnel.server";

interface MockQueryBuilder {
  from(table: unknown): MockQueryBuilder;
  where(condition: unknown): Promise<ReadonlyArray<unknown>>;
}

const dbMockState = vi.hoisted(() => {
  const queuedRows: unknown[][] = [];

  function createQueryBuilder(rows: ReadonlyArray<unknown>): MockQueryBuilder {
    return {
      from(_table: unknown): MockQueryBuilder {
        return this;
      },
      async where(_condition: unknown): Promise<ReadonlyArray<unknown>> {
        return rows;
      },
    };
  }

  return {
    queuedRows,
    select: vi.fn((_selection: unknown): MockQueryBuilder =>
      createQueryBuilder(queuedRows.shift() ?? []),
    ),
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
    right,
    op: "eq",
  })),
  inArray: vi.fn((field: unknown, values: ReadonlyArray<unknown>): object => ({
    field,
    values,
    op: "inArray",
  })),
}));

vi.mock("~/lib/db", () => ({ db: { select: dbMockState.select } }));
vi.mock("~/lib/db/schema", () => ({
  dailyAdGroupPerformance: {},
  dailyAdPerformance: {},
  dailyAttributionRevenue: {},
}));

const { fetchAttributionSummaryFunnelData } =
  await import("./attribution-summary-funnels.server");

const TEMPERATURE_TABLES = FUNNEL_TABLES.filter(
  (table): boolean => table.platform === "META",
);
const META_KEY = "NECKCREAM_META_USA_20260701|BOF ENGLISH";

beforeEach(() => {
  dbMockState.queuedRows.length = 0;
  vi.clearAllMocks();
});

describe("fetchAttributionSummaryFunnelData", () => {
  it.each([
    ["month", "2026-07-01", "2026-07-31"],
    ["custom", "2026-06-15", "2026-07-10"],
  ])(
    "matches the existing funnel builders and returns full Attribution revenue for a %s range",
    async (_range, since, until) => {
      const attributionRows: FunnelAdGroupQueryRow[] = [
        attributionRow({
          channelSlug: "meta",
          productSlug: "neck_cream",
          canonicalAdGroupKey: META_KEY,
          revenueWithBrb: "110.00",
        }),
        attributionRow({
          channelSlug: "tiktok",
          productSlug: "eye_gel",
          canonicalAdGroupKey: "EYE_GEL_TIKTOK_USA_20260701|TOF",
          revenueWithBrb: "45.00",
        }),
        attributionRow({
          channelSlug: "tiktok",
          productSlug: "belly_cream",
          canonicalAdGroupKey: "BELLYCREAM_TIKTOK_USA_20260701|TOF",
          revenueWithBrb: "999.00",
        }),
      ];
      const adPerformanceRows: AdPerformanceByProductQueryRow[] = [
        {
          date: "2026-07-01",
          productSlug: "neck_cream",
          adSpend: "25.00",
          impressions: 1_000,
          clicks: 20,
        },
      ];
      const adGroupSpendRows: FunnelAdGroupSpendQueryRow[] = [
        {
          date: "2026-07-01",
          channelSlug: "meta",
          canonicalAdGroupKey: META_KEY,
          adSpend: "25.00",
          impressions: 1_000,
          clicks: 20,
        },
      ];
      const attributionRevenueRows: Array<{
        date: string;
        channelSlug: string;
        revenueWithBrb: string | null;
      }> = [
        { date: "2026-07-01", channelSlug: "meta", revenueWithBrb: "110.00" },
        { date: "2026-07-01", channelSlug: "tiktok", revenueWithBrb: "45.00" },
        { date: "2026-07-01", channelSlug: "tiktok", revenueWithBrb: "999.00" },
      ];
      dbMockState.queuedRows.push(
        attributionRows,
        adPerformanceRows,
        adGroupSpendRows,
        attributionRevenueRows,
      );

      const result = await fetchAttributionSummaryFunnelData({
        since,
        until,
        productSlugsByPlatform: {
          META: ["neck_cream", "belly_cream"],
          TIKTOK: ["neck_cream", "eye_gel"],
        },
        temperatureTables: TEMPERATURE_TABLES,
      });

      expect(dbMockState.select).toHaveBeenCalledTimes(4);
      expect(result.attributionRevenueByDate).toEqual({
        "2026-07-01": 1154,
      });
      expect(result.attributionRevenueByPlatform).toEqual({
        META: { "2026-07-01": 110 },
        TIKTOK: { "2026-07-01": 1044 },
      });
      expect(
        result.funnelByPlatform.META.get("2026-07-01")?.get("neck_cream"),
      ).toEqual({
        clickThroughs: 10,
        revenueWithBrb: 110,
        adSpend: null,
        impressions: null,
        adClicks: null,
      });
      expect(
        result.funnelByPlatform.TIKTOK.get("2026-07-01")?.get("eye_gel"),
      ).toEqual({
        clickThroughs: 10,
        revenueWithBrb: 45,
        adSpend: null,
        impressions: null,
        adClicks: null,
      });
      expect(
        result.funnelByPlatform.TIKTOK.get("2026-07-01")?.has("belly_cream"),
      ).toBe(false);
      expect(
        result.metaAdPerformance.get("2026-07-01")?.get("neck_cream"),
      ).toEqual({
        clickThroughs: 0,
        revenueWithBrb: 0,
        adSpend: 25,
        impressions: 1_000,
        adClicks: 20,
      });
      expect(result.temperatureAdGroups.get("meta-usa-neck")?.[0]).toEqual(
        expect.objectContaining({
          canonicalAdGroupKey: META_KEY,
          revenueWithBrb: 110,
          adSpend: 25,
          roas: 4.4,
        }),
      );
    },
  );

  it("does not query when no platform products are requested", async () => {
    const result = await fetchAttributionSummaryFunnelData({
      since: "2026-07-01",
      until: "2026-07-31",
      productSlugsByPlatform: { META: [], TIKTOK: [] },
      temperatureTables: TEMPERATURE_TABLES,
    });

    expect(dbMockState.select).not.toHaveBeenCalled();
    expect(result.funnelByPlatform.META.size).toBe(0);
    expect(result.funnelByPlatform.TIKTOK.size).toBe(0);
    expect(result.attributionRevenueByDate).toEqual({});
  });
});

function attributionRow(
  overrides: Partial<FunnelAdGroupQueryRow>,
): FunnelAdGroupQueryRow {
  return {
    date: "2026-07-01",
    campaignName: "NECKCREAM_META_USA_20260701",
    adGroupName: "BOF English",
    channelSlug: "meta",
    countryCode: "USA",
    productSlug: "neck_cream",
    canonicalAdGroupKey: META_KEY,
    clickThroughs: 10,
    detailPageViews: 8,
    addToCarts: 3,
    purchases: 2,
    unitsSold: 2,
    revenueWithBrb: "100.00",
    ...overrides,
  };
}
