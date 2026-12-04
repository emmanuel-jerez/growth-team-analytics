import { beforeEach, describe, expect, it, vi } from "vitest";

interface MockQueryBuilder extends PromiseLike<ReadonlyArray<unknown>> {
  from(table: unknown): MockQueryBuilder;
  orderBy(...columns: unknown[]): MockQueryBuilder;
  where(condition: unknown): MockQueryBuilder;
}

const dbMockState = vi.hoisted(() => {
  const queuedRows: unknown[][] = [];

  function createQueryBuilder(rows: ReadonlyArray<unknown>): MockQueryBuilder {
    return {
      from(_table: unknown): MockQueryBuilder {
        return this;
      },
      orderBy(..._columns: unknown[]): MockQueryBuilder {
        return this;
      },
      then<TResult1 = ReadonlyArray<unknown>, TResult2 = never>(
        onfulfilled?:
          | ((
              value: ReadonlyArray<unknown>,
            ) => TResult1 | PromiseLike<TResult1>)
          | null,
        onrejected?:
          ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
      ): PromiseLike<TResult1 | TResult2> {
        return Promise.resolve(rows).then(onfulfilled, onrejected);
      },
      where(_condition: unknown): MockQueryBuilder {
        return this;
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
  asc: vi.fn((column: unknown): unknown => column),
  eq: vi.fn((left: unknown, right: unknown): object => ({ left, right })),
  ne: vi.fn((left: unknown, right: unknown): object => ({ left, right })),
}));

vi.mock("../db", () => ({ db: { select: dbMockState.select } }));

vi.mock("../db/schema", () => ({
  croSplitTestMembers: {},
  croSplitTests: {},
  destinationUrlMappings: {},
  intelligemsExperienceSnapshots: {},
  intelligemsSplitUrlMembers: {},
  metaAdGroupUrlMappings: {},
}));

vi.mock("../ingest/meta-creative-url.server", () => ({
  normalizeDestinationUrl: vi.fn(
    (value: string | null): string | null => value,
  ),
}));

vi.mock("../time/marketplace-date.server", () => ({
  pacificDateString: vi.fn((): string => "2026-07-10"),
}));

const { fetchIntelligemsUrlMappingComparisonDataset } =
  await import("./comparison.server");
const { db } = await import("../db");

beforeEach(() => {
  dbMockState.queuedRows.length = 0;
  vi.clearAllMocks();
});

describe("fetchIntelligemsUrlMappingComparisonDataset", () => {
  it("returns the raw mapping input with a constant six-query comparison read", async () => {
    const mapping = {
      channelSlug: "meta",
      destinationUrl: "https://example.com/control",
      effectiveFrom: "2026-07-01",
      campaignName: "NECKCREAM_META_USA_20260701",
      adGroupName: "Control",
      canonicalAdGroupKey: "NECKCREAM_META_USA_20260701|CONTROL",
      productSlug: "neck_cream",
      countryCode: "USA",
      label: null,
      uniqueUrlId: null,
    };
    dbMockState.queuedRows.push([], [], [], [mapping], [], []);

    const dataset = await fetchIntelligemsUrlMappingComparisonDataset(db);

    expect(dbMockState.select).toHaveBeenCalledTimes(6);
    expect(dataset.metaAdGroupUrlMappings).toEqual([mapping]);
    expect(dataset.comparison.totals).toEqual({
      experienceCount: 0,
      rowCount: 0,
      mismatchedRowCount: 0,
      suggestedActionCount: 0,
    });
  });
});
