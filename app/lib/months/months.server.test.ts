import { beforeEach, describe, expect, it, vi } from "vitest";

interface MockQueryBuilder {
  from(table: unknown): MockQueryBuilder;
  where(condition: unknown): Promise<ReadonlyArray<unknown>>;
}

interface DateRangeRow {
  firstDate: string | null;
  lastDate: string | null;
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
  isNotNull: vi.fn((field: unknown): object => ({ field, op: "isNotNull" })),
  sql: vi.fn((strings: TemplateStringsArray, ...values: unknown[]): object => ({
    op: "sql",
    strings,
    values,
  })),
}));

vi.mock("~/lib/db", () => ({ db: { select: dbMockState.select } }));
vi.mock("~/lib/db/schema", () => ({
  dailySummary: {
    date: "dailySummary.date",
    totalAmazonRevenue: "dailySummary.totalAmazonRevenue",
  },
}));

const { invalidateAmazonRevenueMonthDescriptorCache } =
  await import("./month-descriptor-cache.server");
const { loadAmazonRevenueMonthDescriptors } = await import("./months.server");

beforeEach(() => {
  dbMockState.queuedRows.length = 0;
  vi.clearAllMocks();
  vi.restoreAllMocks();
  invalidateAmazonRevenueMonthDescriptorCache();
});

function queueDateRange(row: DateRangeRow): void {
  dbMockState.queuedRows.push([row]);
}

describe("loadAmazonRevenueMonthDescriptors", () => {
  it("caches generated descriptors within a bounded TTL", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1_000);
    queueDateRange({
      firstDate: "2026-04-15",
      lastDate: "2026-06-03",
    });

    const first = await loadAmazonRevenueMonthDescriptors();

    vi.spyOn(Date, "now").mockReturnValue(1_000 + 5 * 60 * 1000 - 1);
    const second = await loadAmazonRevenueMonthDescriptors();

    expect(first.map((month) => month.key)).toEqual([
      "2026-04",
      "2026-05",
      "2026-06",
    ]);
    expect(second).toBe(first);
    expect(dbMockState.select).toHaveBeenCalledTimes(1);
  });

  it("refreshes cached descriptors after explicit invalidation", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1_000);
    queueDateRange({
      firstDate: "2026-04-15",
      lastDate: "2026-06-03",
    });

    const first = await loadAmazonRevenueMonthDescriptors();

    invalidateAmazonRevenueMonthDescriptorCache();
    queueDateRange({
      firstDate: "2026-03-01",
      lastDate: "2026-06-03",
    });

    const second = await loadAmazonRevenueMonthDescriptors();

    expect(first.map((month) => month.key)).toEqual([
      "2026-04",
      "2026-05",
      "2026-06",
    ]);
    expect(second.map((month) => month.key)).toEqual([
      "2026-03",
      "2026-04",
      "2026-05",
      "2026-06",
    ]);
    expect(dbMockState.select).toHaveBeenCalledTimes(2);
  });

  it("falls back to static descriptors when revenue dates are unavailable", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1_000);
    queueDateRange({
      firstDate: null,
      lastDate: null,
    });

    const months = await loadAmazonRevenueMonthDescriptors();

    expect(months[0]?.key).toBe("2026-01");
    expect(months.at(-1)?.key).toBe("2026-05");
  });
});
