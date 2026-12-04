import { beforeEach, describe, expect, it, vi } from "vitest";
import { inArray } from "drizzle-orm";

interface MockQueryBuilder {
  from(table: unknown): MockQueryBuilder;
  where(condition: unknown): Promise<ReadonlyArray<unknown>>;
}

interface AttributionRevenueTestRow {
  date: string;
  productSlug: string;
  clickThroughs: number;
  revenueWithBrb: string | null;
}

interface AdPerformanceTestRow {
  date: string;
  productSlug: string;
  adSpend: string | null;
  impressions: number | null;
  clicks: number | null;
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
  inArray: vi.fn((field: unknown, values: ReadonlyArray<unknown>): object => ({
    field,
    op: "inArray",
    values,
  })),
  isNotNull: vi.fn((field: unknown): object => ({
    field,
    op: "isNotNull",
  })),
}));

vi.mock("~/lib/db", () => ({ db: { select: dbMockState.select } }));
vi.mock("~/lib/db/schema", () => ({
  dailyAdPerformance: {
    adSpend: "dailyAdPerformance.adSpend",
    channelSlug: "dailyAdPerformance.channelSlug",
    clicks: "dailyAdPerformance.clicks",
    countryCode: "dailyAdPerformance.countryCode",
    date: "dailyAdPerformance.date",
    impressions: "dailyAdPerformance.impressions",
    productSlug: "dailyAdPerformance.productSlug",
  },
  dailyAttributionRevenue: {
    channelSlug: "dailyAttributionRevenue.channelSlug",
    clickThroughs: "dailyAttributionRevenue.clickThroughs",
    countryCode: "dailyAttributionRevenue.countryCode",
    date: "dailyAttributionRevenue.date",
    productSlug: "dailyAttributionRevenue.productSlug",
    revenueWithBrb: "dailyAttributionRevenue.revenueWithBrb",
  },
}));

const { fetchAdPerformanceByProduct, fetchFunnelByProduct } =
  await import("./attribution-funnel.server");

beforeEach(() => {
  dbMockState.queuedRows.length = 0;
  vi.clearAllMocks();
});

function queueDbRows(...rows: ReadonlyArray<ReadonlyArray<unknown>>): void {
  dbMockState.queuedRows.push(...rows.map((row) => [...row]));
}

function buildRevenueRow(
  overrides: Partial<AttributionRevenueTestRow> = {},
): AttributionRevenueTestRow {
  return {
    date: "2026-05-01",
    productSlug: "neck_cream",
    clickThroughs: 10,
    revenueWithBrb: "100.00",
    ...overrides,
  };
}

function buildAdPerformanceRow(
  overrides: Partial<AdPerformanceTestRow> = {},
): AdPerformanceTestRow {
  return {
    date: "2026-05-01",
    productSlug: "neck_cream",
    adSpend: "25.00",
    impressions: 1000,
    clicks: 20,
    ...overrides,
  };
}

describe("fetchFunnelByProduct", () => {
  it("aggregates BRB-inclusive revenue and click-throughs by date and product", async () => {
    queueDbRows([
      buildRevenueRow({ clickThroughs: 10, revenueWithBrb: "100.25" }),
      buildRevenueRow({ clickThroughs: 2, revenueWithBrb: null }),
      buildRevenueRow({
        productSlug: "belly_cream",
        clickThroughs: 4,
        revenueWithBrb: "40.00",
      }),
    ]);

    const byDate = await fetchFunnelByProduct(
      "2026-05-01",
      "2026-05-31",
      "META",
      ["neck_cream", "belly_cream"],
    );

    expect(byDate.get("2026-05-01")?.get("neck_cream")).toEqual({
      clickThroughs: 12,
      revenueWithBrb: 100.25,
      adSpend: null,
      impressions: null,
      adClicks: null,
    });
    expect(byDate.get("2026-05-01")?.get("belly_cream")).toEqual({
      clickThroughs: 4,
      revenueWithBrb: 40,
      adSpend: null,
      impressions: null,
      adClicks: null,
    });
    expect(byDate.get("2026-05-01")?.has("eye_gel")).toBe(false);
    expect(dbMockState.select).toHaveBeenCalledTimes(1);
    expect(inArray).toHaveBeenCalledWith(
      "dailyAttributionRevenue.productSlug",
      ["neck_cream", "belly_cream"],
    );
  });

  it("returns an empty map without querying when no product slugs are requested", async () => {
    const byDate = await fetchFunnelByProduct(
      "2026-05-01",
      "2026-05-31",
      "TIKTOK",
      [],
    );

    expect(byDate.size).toBe(0);
    expect(dbMockState.select).not.toHaveBeenCalled();
  });
});

describe("fetchAdPerformanceByProduct", () => {
  it("sums nullable spend metrics by date and product", async () => {
    queueDbRows([
      buildAdPerformanceRow({
        adSpend: "25.50",
        impressions: 1000,
        clicks: 20,
      }),
      buildAdPerformanceRow({
        adSpend: null,
        impressions: null,
        clicks: null,
      }),
      buildAdPerformanceRow({
        date: "2026-05-02",
        adSpend: "bad-number",
        impressions: 500,
        clicks: 10,
      }),
    ]);

    const byDate = await fetchAdPerformanceByProduct(
      "2026-05-01",
      "2026-05-31",
      "meta",
      "USA",
      ["neck_cream"],
    );

    expect(byDate.get("2026-05-01")?.get("neck_cream")).toEqual({
      clickThroughs: 0,
      revenueWithBrb: 0,
      adSpend: 25.5,
      impressions: 1000,
      adClicks: 20,
    });
    expect(byDate.get("2026-05-02")?.get("neck_cream")).toEqual({
      clickThroughs: 0,
      revenueWithBrb: 0,
      adSpend: null,
      impressions: 500,
      adClicks: 10,
    });
  });

  it("returns an empty map without querying when no product slugs are requested", async () => {
    const byDate = await fetchAdPerformanceByProduct(
      "2026-05-01",
      "2026-05-31",
      "tiktok",
      "USA",
      [],
    );

    expect(byDate.size).toBe(0);
    expect(dbMockState.select).not.toHaveBeenCalled();
  });
});
