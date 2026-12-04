import { describe, expect, it, vi } from "vitest";
import type {
  DestinationUrlMapping,
  MetaAdGroupUrlMapping,
} from "../db/db.types";
import type { IngestWindow } from "./amazon-ingest.types";
import {
  computeDefaultWindow,
  formatMetaBusinessUseCaseUsage,
  logMetaRetryEvent,
  parseCliWindow,
  runMetaUrlMatchedSpendIngest,
  runMetaUrlMatchedSpendIngestWithDefaults,
} from "./meta-url-matched-spend.server";
import type {
  MetaAdGroupSpendPerformanceRow,
  MetaSpendIngestDao,
  MetaSpendPerformanceRow,
  MetaStaleAdGroupCleanupRow,
  MetaUrlCoverageDiagnosticRow,
} from "./meta-url-matched-spend.types";
import type {
  MetaAdCreative,
  MetaAdInsightsRow,
} from "./meta-marketing-client.types";
import { evaluateCurrentMetaUrlCoverageMatch } from "./meta-url-matched-spend-transform.server";

const SILENT_LOGGER: Pick<Console, "log" | "warn"> = {
  log: () => undefined,
  warn: () => undefined,
};

const NC10_MAPPING: DestinationUrlMapping = {
  id: "00000000-0000-4000-8000-000000000010",
  destinationUrl: "https://amazon.beautyco.example/nc10",
  channelSlug: "meta",
  countryCode: "USA",
  productSlug: "neck_cream",
  label: "NC-10 / 4 Neck Cream",
  notes: null,
  status: "active",
  version: 1,
  createdAt: new Date("2026-05-01T00:00:00Z"),
  updatedAt: new Date("2026-05-01T00:00:00Z"),
  createdByClerkUserId: null,
  updatedByClerkUserId: null,
  createdByEmail: null,
  updatedByEmail: null,
};

const NC11_MAPPING: DestinationUrlMapping = {
  id: "00000000-0000-4000-8000-000000000011",
  destinationUrl: "https://amazon.beautyco.example/nc11",
  channelSlug: "meta",
  countryCode: "USA",
  productSlug: "neck_cream",
  label: "NC-11 / 4 Neck Cream",
  notes: null,
  status: "active",
  version: 1,
  createdAt: new Date("2026-05-01T00:00:00Z"),
  updatedAt: new Date("2026-05-01T00:00:00Z"),
  createdByClerkUserId: null,
  updatedByClerkUserId: null,
  createdByEmail: null,
  updatedByEmail: null,
};

const AC10_MAPPING: DestinationUrlMapping = {
  ...NC10_MAPPING,
  id: "00000000-0000-4000-8000-000000000012",
  destinationUrl: "https://amazon.beautyco.example/ac10",
  productSlug: "arm_cream",
  label: "AC-10 / Arm Cream",
};

const NC10_AD_GROUP_MAPPING: MetaAdGroupUrlMapping = {
  channelSlug: "meta",
  destinationUrl: "https://amazon.beautyco.example/nc10",
  effectiveFrom: "2020-01-01",
  campaignName: "NECKCREAM_META_USA_20260501",
  adGroupName: "TOF_ENGLISH_7 REASONS WHY",
  canonicalAdGroupKey: "NECKCREAM_META_USA_20260501::TOF_ENGLISH_7_REASONS_WHY",
  productSlug: "neck_cream",
  countryCode: "USA",
  label: "NC-10 / 4 Neck Cream",
  uniqueUrlId: "NC-10",
};

const NC11_AD_GROUP_MAPPING: MetaAdGroupUrlMapping = {
  channelSlug: "meta",
  destinationUrl: "https://amazon.beautyco.example/nc11",
  effectiveFrom: "2020-01-01",
  campaignName: "NECKCREAM_META_USA_20260501",
  adGroupName: "TOF_ENGLISH_5 REASONS WHY",
  canonicalAdGroupKey: "NECKCREAM_META_USA_20260501::TOF_ENGLISH_5_REASONS_WHY",
  productSlug: "neck_cream",
  countryCode: "USA",
  label: "NC-11 / 4 Neck Cream",
  uniqueUrlId: "NC-11",
};

function makeAdRow(overrides: Partial<MetaAdInsightsRow>): MetaAdInsightsRow {
  return {
    ad_id: "ad-1",
    ad_name: "NC-10 ad",
    adset_id: "adset-1",
    adset_name: "NC-10 adset",
    campaign_id: "campaign-1",
    campaign_name: "NC-10 campaign",
    spend: "0.00",
    impressions: "0",
    clicks: "0",
    date_start: "2026-05-10",
    date_stop: "2026-05-10",
    account_currency: "USD",
    ...overrides,
  };
}

function createDao(
  mappings: DestinationUrlMapping[],
  adGroupMappings: MetaAdGroupUrlMapping[] = [],
): MetaSpendIngestDao & {
  committedRows: MetaSpendPerformanceRow[];
  committedAdGroupRows: MetaAdGroupSpendPerformanceRow[];
  committedStaleAdGroupCleanupRows: MetaStaleAdGroupCleanupRow[];
  committedCoverageDiagnostics: MetaUrlCoverageDiagnosticRow[];
} {
  const committedRows: MetaSpendPerformanceRow[] = [];
  const committedAdGroupRows: MetaAdGroupSpendPerformanceRow[] = [];
  const committedStaleAdGroupCleanupRows: MetaStaleAdGroupCleanupRow[] = [];
  const committedCoverageDiagnostics: MetaUrlCoverageDiagnosticRow[] = [];
  return {
    committedRows,
    committedAdGroupRows,
    committedStaleAdGroupCleanupRows,
    committedCoverageDiagnostics,
    startRun: async () => ({ id: "run-1" }),
    listDestinationUrlMappings: async () => mappings,
    listMetaAdGroupUrlMappings: async () => adGroupMappings,
    listFreshCreativeCache: async () => [],
    upsertCreativeCache: async () => undefined,
    commitSuccess: async ({
      rows,
      adGroupRows,
      staleAdGroupCleanupRows,
      coverageDiagnostics,
    }) => {
      committedRows.push(...rows);
      committedAdGroupRows.push(...adGroupRows);
      committedStaleAdGroupCleanupRows.push(...staleAdGroupCleanupRows);
      committedCoverageDiagnostics.push(...coverageDiagnostics);
      return {
        rowsWritten: rows.length,
        adGroupRowsWritten: adGroupRows.length,
        staleAdGroupCleanupTargets: staleAdGroupCleanupRows.length,
        coverageDiagnosticsWritten: coverageDiagnostics.length,
      };
    },
    commitFailure: async () => undefined,
  };
}

describe("computeDefaultWindow", () => {
  it("defaults Meta URL-spend ingest to the last 7 marketplace-local days", () => {
    expect(computeDefaultWindow(new Date("2026-05-26T12:00:00Z"))).toEqual({
      since: "2026-05-20",
      until: "2026-05-26",
    });
  });
});

describe("evaluateCurrentMetaUrlCoverageMatch", () => {
  it("uses the ingest matcher to re-evaluate persisted URL evidence", () => {
    const match = evaluateCurrentMetaUrlCoverageMatch({
      normalizedDestinationUrl: "https://amazon.beautyco.example/nc10",
      rawDestinationUrlSample: "https://amazon.beautyco.example/nc10?utm_source=meta",
      adDate: "2026-05-10",
      mappings: [NC10_MAPPING],
      adGroupMappings: [NC10_AD_GROUP_MAPPING],
    });

    expect(match).toMatchObject({
      matchStatus: "ad_group_matched",
      matchedCanonicalAdGroupKey:
        "NECKCREAM_META_USA_20260501::TOF_ENGLISH_7_REASONS_WHY",
      productMatchCandidates: [
        expect.objectContaining({ mappingId: NC10_MAPPING.id }),
      ],
      adGroupMatchCandidates: [
        expect.objectContaining({
          canonicalAdGroupKey:
            "NECKCREAM_META_USA_20260501::TOF_ENGLISH_7_REASONS_WHY",
        }),
      ],
    });
  });

  it("includes a mapping that became effective after the historical evidence date", () => {
    const futureAdGroupMapping = {
      ...NC10_AD_GROUP_MAPPING,
      effectiveFrom: "2026-05-11",
    };

    const historicalMatch = evaluateCurrentMetaUrlCoverageMatch({
      normalizedDestinationUrl: "https://amazon.beautyco.example/nc10",
      rawDestinationUrlSample: null,
      adDate: "2026-05-10",
      mappings: [NC10_MAPPING],
      adGroupMappings: [futureAdGroupMapping],
    });
    const currentMatch = evaluateCurrentMetaUrlCoverageMatch({
      normalizedDestinationUrl: "https://amazon.beautyco.example/nc10",
      rawDestinationUrlSample: null,
      adDate: "2026-05-11",
      mappings: [NC10_MAPPING],
      adGroupMappings: [futureAdGroupMapping],
    });

    expect(historicalMatch.matchStatus).toBe("product_only");
    expect(currentMatch).toMatchObject({
      matchStatus: "ad_group_matched",
      matchedCanonicalAdGroupKey:
        "NECKCREAM_META_USA_20260501::TOF_ENGLISH_7_REASONS_WHY",
    });
  });
});

describe("creative fallback cache", () => {
  const cachedCreative: MetaAdCreative = {
    id: "creative-1",
    object_url: "https://amazon.beautyco.example/nc10",
  };

  it("reuses a fresh cross-run entry without changing spend assignment", async () => {
    const dao = createDao([NC10_MAPPING], [NC10_AD_GROUP_MAPPING]);
    dao.listFreshCreativeCache = async () => [
      {
        adId: "ad-1",
        creatives: [cachedCreative],
        fetchedAt: new Date("2026-05-25T00:00:00Z"),
      },
    ];
    const fetchAdCreatives = vi.fn(async (): Promise<MetaAdCreative[]> => []);

    const result = await runMetaUrlMatchedSpendIngest({
      window: { since: "2026-05-26", until: "2026-05-26" },
      fetchAdInsights: async () => [makeAdRow({ spend: "12.34" })],
      fetchAdCreatives,
      dao,
      logger: SILENT_LOGGER,
      now: new Date("2026-05-26T00:00:00Z"),
    });

    expect(fetchAdCreatives).not.toHaveBeenCalled();
    expect(dao.committedRows).toEqual([
      expect.objectContaining({ productSlug: "neck_cream", adSpend: "12.34" }),
    ]);
    expect(result.stats).toMatchObject({
      creativeCacheHits: 1,
      creativeCacheMisses: 0,
      creativeUpstreamCalls: 0,
    });
  });

  it("force-refreshes a cached creative and assigns spend from the replacement URL", async () => {
    const dao = createDao([NC10_MAPPING, AC10_MAPPING]);
    const writes: MetaAdCreative[][] = [];
    dao.listFreshCreativeCache = async () => [
      {
        adId: "ad-1",
        creatives: [cachedCreative],
        fetchedAt: new Date("2026-05-25T00:00:00Z"),
      },
    ];
    dao.upsertCreativeCache = async (entries) => {
      writes.push(...entries.map((entry) => entry.creatives));
    };
    const replacementCreative: MetaAdCreative = {
      id: "creative-2",
      object_url: "https://amazon.beautyco.example/ac10",
    };
    const fetchAdCreatives = vi.fn(async (): Promise<MetaAdCreative[]> => [
      replacementCreative,
    ]);

    const result = await runMetaUrlMatchedSpendIngest({
      window: { since: "2026-05-26", until: "2026-05-26" },
      fetchAdInsights: async () => [makeAdRow({ spend: "1.00" })],
      fetchAdCreatives,
      dao,
      logger: SILENT_LOGGER,
      now: new Date("2026-05-26T00:00:00Z"),
      forceCreativeRefresh: true,
    });

    expect(fetchAdCreatives).toHaveBeenCalledOnce();
    expect(writes).toEqual([[replacementCreative]]);
    expect(dao.committedRows).toEqual([
      expect.objectContaining({ productSlug: "arm_cream", adSpend: "1.00" }),
    ]);
    expect(result.stats).toMatchObject({
      creativeCacheHits: 0,
      creativeCacheMisses: 1,
      creativeUpstreamCalls: 1,
      unresolvedCreativeAds: 0,
    });
  });

  it("counts cached and fetched creatives without usable URLs as unresolved", async () => {
    const dao = createDao([NC10_MAPPING]);
    dao.listFreshCreativeCache = async () => [
      {
        adId: "ad-cached",
        creatives: [{ id: "creative-without-url" }],
        fetchedAt: new Date("2026-05-25T00:00:00Z"),
      },
    ];

    const result = await runMetaUrlMatchedSpendIngest({
      window: { since: "2026-05-26", until: "2026-05-26" },
      fetchAdInsights: async () => [
        makeAdRow({ ad_id: "ad-cached", spend: "1.00" }),
        makeAdRow({ ad_id: "ad-fetched", spend: "2.00" }),
      ],
      fetchAdCreatives: async () => [{ id: "another-creative-without-url" }],
      dao,
      logger: SILENT_LOGGER,
      now: new Date("2026-05-26T00:00:00Z"),
    });

    expect(result.stats).toMatchObject({
      creativeCacheHits: 1,
      creativeCacheMisses: 1,
      creativeUpstreamCalls: 1,
      unresolvedCreativeAds: 2,
    });
  });

  it("refreshes cache entries excluded by the seven-day freshness cutoff", async () => {
    const dao = createDao([NC10_MAPPING]);
    const listFreshCreativeCache = vi.fn(async () => []);
    dao.listFreshCreativeCache = listFreshCreativeCache;
    const fetchAdCreatives = vi.fn(async (): Promise<MetaAdCreative[]> => [
      cachedCreative,
    ]);

    const result = await runMetaUrlMatchedSpendIngest({
      window: { since: "2026-05-26", until: "2026-05-26" },
      fetchAdInsights: async () => [makeAdRow({ spend: "1.00" })],
      fetchAdCreatives,
      dao,
      logger: SILENT_LOGGER,
      now: new Date("2026-05-26T00:00:00Z"),
    });

    expect(listFreshCreativeCache).toHaveBeenCalledWith(
      ["ad-1"],
      new Date("2026-05-19T00:00:00Z"),
    );
    expect(fetchAdCreatives).toHaveBeenCalledOnce();
    expect(result.stats.creativeCacheMisses).toBe(1);
  });
});

describe("parseCliWindow", () => {
  it("parses explicit backfill windows", () => {
    expect(
      parseCliWindow(["--since", "2026-05-05", "--until", "2026-05-10"]),
    ).toEqual({ since: "2026-05-05", until: "2026-05-10" });
  });

  it("rejects one-sided windows", () => {
    expect(() => parseCliWindow(["--since", "2026-05-05"])).toThrow(
      /provided together/,
    );
  });
});

describe("runMetaUrlMatchedSpendIngest", () => {
  it("skips spend when product URL mappings are missing", async () => {
    const dao = createDao([], [NC10_AD_GROUP_MAPPING]);
    const fetchAdInsights = vi.fn(async (): Promise<MetaAdInsightsRow[]> => [
      makeAdRow({
        ad_id: "ad-1",
        spend: "5.00",
        impressions: "10",
        clicks: "1",
        website_url: "https://amazon.beautyco.example/nc10?utm_source=meta",
      }),
    ]);

    const result = await runMetaUrlMatchedSpendIngest({
      window: { since: "2026-05-01", until: "2026-05-31" },
      fetchAdInsights,
      fetchAdCreatives: async () => [],
      dao,
      logger: SILENT_LOGGER,
    });

    expect(fetchAdInsights).toHaveBeenCalled();
    expect(result.rowsWritten).toBe(0);
    expect(result.coverageDiagnosticsWritten).toBe(1);
    expect(result.stats.unmappedSpendBearingAds).toBe(1);
    expect(dao.committedCoverageDiagnostics).toEqual([
      expect.objectContaining({
        date: "2026-05-10",
        normalizedDestinationUrl: "https://amazon.beautyco.example/nc10",
        rawDestinationUrlSample:
          "https://amazon.beautyco.example/nc10?utm_source=meta",
        destinationUrlIndex: 0,
        destinationUrlCount: 1,
        campaignId: "campaign-1",
        adSetId: "adset-1",
        adId: "ad-1",
        adSpend: "5.00",
        impressions: 10,
        clicks: 1,
        matchStatus: "unmapped",
        matchedProductSlug: null,
        matchedCanonicalAdGroupKey: null,
        productMatchCandidates: [],
        adGroupMatchCandidates: expect.arrayContaining([
          expect.objectContaining({
            channelSlug: "meta",
            canonicalAdGroupKey:
              "NECKCREAM_META_USA_20260501::TOF_ENGLISH_7_REASONS_WHY",
          }),
        ]),
      }),
    ]);
  });

  it("counts product spend when ad-group URL mappings are missing", async () => {
    const dao = createDao([NC10_MAPPING], []);

    const result = await runMetaUrlMatchedSpendIngest({
      window: { since: "2026-05-01", until: "2026-05-31" },
      fetchAdInsights: async () => [
        makeAdRow({
          ad_id: "ad-1",
          spend: "5.00",
          impressions: "10",
          clicks: "1",
          website_url: "https://amazon.beautyco.example/nc10?utm_source=meta",
        }),
      ],
      fetchAdCreatives: async () => [],
      dao,
      logger: SILENT_LOGGER,
    });

    expect(result.rowsWritten).toBe(1);
    expect(result.adGroupRowsWritten).toBe(0);
    expect(result.coverageDiagnosticsWritten).toBe(1);
    expect(result.stats.matchedAds).toBe(1);
    expect(result.stats.adGroupUnmappedSpendBearingAds).toBe(1);
    expect(dao.committedRows).toEqual([
      {
        date: "2026-05-10",
        channelSlug: "meta",
        countryCode: "USA",
        productSlug: "neck_cream",
        adSpend: "5.00",
        impressions: 10,
        clicks: 1,
      },
    ]);
    expect(dao.committedCoverageDiagnostics).toEqual([
      expect.objectContaining({
        normalizedDestinationUrl: "https://amazon.beautyco.example/nc10",
        matchStatus: "product_only",
        matchedChannelSlug: "meta",
        matchedCountryCode: "USA",
        matchedProductSlug: "neck_cream",
        matchedCanonicalAdGroupKey: null,
        productMatchCandidates: expect.arrayContaining([
          expect.objectContaining({
            channelSlug: "meta",
            countryCode: "USA",
            productSlug: "neck_cream",
          }),
        ]),
        adGroupMatchCandidates: [],
      }),
    ]);
  });

  it("writes coverage diagnostics for matched URLs with action metrics", async () => {
    const dao = createDao([NC10_MAPPING], [NC10_AD_GROUP_MAPPING]);

    const result = await runMetaUrlMatchedSpendIngest({
      window: { since: "2026-05-01", until: "2026-05-31" },
      fetchAdInsights: async () => [
        makeAdRow({
          ad_id: "ad-1",
          spend: "5.00",
          impressions: "10",
          clicks: "1",
          website_url: "https://amazon.beautyco.example/nc10?utm_source=meta",
          actions: [{ action_type: "landing_page_view", value: "4" }],
          outbound_clicks: [{ action_type: "outbound_click", value: "6" }],
        }),
      ],
      fetchAdCreatives: async () => [],
      dao,
      logger: SILENT_LOGGER,
    });

    expect(result.rowsWritten).toBe(1);
    expect(result.adGroupRowsWritten).toBe(1);
    expect(result.coverageDiagnosticsWritten).toBe(1);
    expect(dao.committedCoverageDiagnostics).toEqual([
      expect.objectContaining({
        date: "2026-05-10",
        normalizedDestinationUrl: "https://amazon.beautyco.example/nc10",
        rawDestinationUrlSample:
          "https://amazon.beautyco.example/nc10?utm_source=meta",
        destinationUrlIndex: 0,
        destinationUrlCount: 1,
        campaignName: "NC-10 campaign",
        adSetName: "NC-10 adset",
        adName: "NC-10 ad",
        adSpend: "5.00",
        impressions: 10,
        clicks: 1,
        outboundClicks: 6,
        landingPageViews: 4,
        matchStatus: "ad_group_matched",
        matchedChannelSlug: "meta",
        matchedCountryCode: "USA",
        matchedProductSlug: "neck_cream",
        matchedCanonicalAdGroupKey:
          "NECKCREAM_META_USA_20260501::TOF_ENGLISH_7_REASONS_WHY",
        productMatchCandidates: expect.arrayContaining([
          expect.objectContaining({
            channelSlug: "meta",
            countryCode: "USA",
            productSlug: "neck_cream",
          }),
        ]),
        adGroupMatchCandidates: expect.arrayContaining([
          expect.objectContaining({
            channelSlug: "meta",
            canonicalAdGroupKey:
              "NECKCREAM_META_USA_20260501::TOF_ENGLISH_7_REASONS_WHY",
          }),
        ]),
      }),
    ]);
  });

  it("writes candidate-level coverage states for mixed URL candidates on one ad", async () => {
    const dao = createDao(
      [NC10_MAPPING, NC11_MAPPING],
      [NC10_AD_GROUP_MAPPING],
    );

    const result = await runMetaUrlMatchedSpendIngest({
      window: { since: "2026-05-01", until: "2026-05-31" },
      fetchAdInsights: async () => [
        makeAdRow({
          ad_id: "ad-1",
          spend: "5.00",
          impressions: "10",
          clicks: "1",
        }),
      ],
      fetchAdCreatives: async () => [
        {
          id: "creative-1",
          asset_feed_spec: {
            link_urls: [
              { website_url: "https://amazon.beautyco.example/nc10" },
              { website_url: "https://amazon.beautyco.example/nc11" },
              { website_url: "https://amazon.beautyco.example/unmapped" },
            ],
          },
        },
      ],
      dao,
      logger: SILENT_LOGGER,
    });

    expect(result.rowsWritten).toBe(1);
    expect(result.adGroupRowsWritten).toBe(1);
    expect(result.coverageDiagnosticsWritten).toBe(3);
    expect(result.stats.matchedAds).toBe(1);
    expect(result.stats.adGroupMatchedAds).toBe(1);
    expect(dao.committedCoverageDiagnostics).toEqual([
      expect.objectContaining({
        normalizedDestinationUrl: "https://amazon.beautyco.example/nc10",
        matchStatus: "ad_group_matched",
        matchedProductSlug: "neck_cream",
        matchedCanonicalAdGroupKey:
          "NECKCREAM_META_USA_20260501::TOF_ENGLISH_7_REASONS_WHY",
      }),
      expect.objectContaining({
        normalizedDestinationUrl: "https://amazon.beautyco.example/nc11",
        matchStatus: "product_only",
        matchedProductSlug: "neck_cream",
        matchedCanonicalAdGroupKey: null,
        productMatchCandidates: expect.arrayContaining([
          expect.objectContaining({
            productSlug: "neck_cream",
          }),
        ]),
        adGroupMatchCandidates: [],
      }),
      expect.objectContaining({
        normalizedDestinationUrl: "https://amazon.beautyco.example/unmapped",
        matchStatus: "unmapped",
        matchedProductSlug: null,
        matchedCanonicalAdGroupKey: null,
        productMatchCandidates: [],
        adGroupMatchCandidates: [],
      }),
    ]);
  });

  it("writes an unmapped fallback diagnostic when no destination URL is detected", async () => {
    const dao = createDao([NC10_MAPPING], [NC10_AD_GROUP_MAPPING]);

    const result = await runMetaUrlMatchedSpendIngest({
      window: { since: "2026-05-01", until: "2026-05-31" },
      fetchAdInsights: async () => [
        makeAdRow({
          ad_id: "ad-1",
          spend: "5.00",
          impressions: "10",
          clicks: "1",
        }),
      ],
      fetchAdCreatives: async () => [],
      dao,
      logger: SILENT_LOGGER,
    });

    expect(result.rowsWritten).toBe(0);
    expect(result.adGroupRowsWritten).toBe(0);
    expect(result.coverageDiagnosticsWritten).toBe(1);
    expect(result.stats.unmappedSpendBearingAds).toBe(1);
    expect(dao.committedCoverageDiagnostics).toEqual([
      expect.objectContaining({
        normalizedDestinationUrl: null,
        rawDestinationUrlSample: null,
        destinationUrlIndex: 0,
        destinationUrlCount: 0,
        matchStatus: "unmapped",
        matchedProductSlug: null,
        matchedCanonicalAdGroupKey: null,
        productMatchCandidates: [],
        adGroupMatchCandidates: [],
      }),
    ]);
  });

  it("writes conflicting product candidates when product URL matches are ambiguous", async () => {
    const dao = createDao([NC10_MAPPING, AC10_MAPPING]);

    const result = await runMetaUrlMatchedSpendIngest({
      window: { since: "2026-05-01", until: "2026-05-31" },
      fetchAdInsights: async () => [
        makeAdRow({
          ad_id: "ad-1",
          spend: "5.00",
          impressions: "10",
          clicks: "1",
        }),
      ],
      fetchAdCreatives: async () => [
        {
          id: "creative-1",
          asset_feed_spec: {
            link_urls: [
              { website_url: "https://amazon.beautyco.example/nc10" },
              { website_url: "https://amazon.beautyco.example/ac10" },
            ],
          },
        },
      ],
      dao,
      logger: SILENT_LOGGER,
    });

    expect(result.rowsWritten).toBe(0);
    expect(result.adGroupRowsWritten).toBe(0);
    expect(result.coverageDiagnosticsWritten).toBe(2);
    expect(result.stats.ambiguousSpendBearingAds).toBe(1);
    expect(dao.committedCoverageDiagnostics).toEqual([
      expect.objectContaining({
        normalizedDestinationUrl: "https://amazon.beautyco.example/nc10",
        destinationUrlIndex: 0,
        destinationUrlCount: 2,
        matchStatus: "ambiguous",
        matchedProductSlug: "neck_cream",
        productMatchCandidates: [
          expect.objectContaining({
            channelSlug: "meta",
            countryCode: "USA",
            productSlug: "neck_cream",
          }),
        ],
        adGroupMatchCandidates: [],
      }),
      expect.objectContaining({
        normalizedDestinationUrl: "https://amazon.beautyco.example/ac10",
        destinationUrlIndex: 1,
        destinationUrlCount: 2,
        matchStatus: "ambiguous",
        matchedProductSlug: "arm_cream",
        productMatchCandidates: [
          expect.objectContaining({
            channelSlug: "meta",
            countryCode: "USA",
            productSlug: "arm_cream",
          }),
        ],
        adGroupMatchCandidates: [],
      }),
    ]);
  });

  it("aggregates URL-matched spend into product and ad-group rows", async () => {
    const dao = createDao([NC10_MAPPING], [NC10_AD_GROUP_MAPPING]);
    const creatives = new Map<string, MetaAdCreative[]>([
      [
        "ad-1",
        [
          {
            id: "creative-1",
            object_story_spec: {
              link_data: {
                link: "https://amazon.beautyco.example/nc10?utm_source=meta",
              },
            },
          },
        ],
      ],
      [
        "ad-2",
        [
          {
            id: "creative-2",
            asset_feed_spec: {
              link_urls: [{ website_url: "https://amazon.beautyco.example/nc10/" }],
            },
          },
        ],
      ],
    ]);

    const result = await runMetaUrlMatchedSpendIngest({
      window: { since: "2026-05-01", until: "2026-05-31" },
      fetchAdInsights: async () => [
        makeAdRow({
          ad_id: "ad-1",
          spend: "12.34",
          impressions: "100",
          clicks: "8",
        }),
        makeAdRow({
          ad_id: "ad-2",
          spend: "2.66",
          impressions: "50",
          clicks: "2",
        }),
      ],
      fetchAdCreatives: async (adId: string) => creatives.get(adId) ?? [],
      dao,
      logger: SILENT_LOGGER,
    });

    expect(result.rowsWritten).toBe(1);
    expect(result.adGroupRowsWritten).toBe(1);
    expect(result.coverageDiagnosticsWritten).toBe(2);
    expect(result.stats).toEqual({
      adsRead: 2,
      spendBearingAds: 2,
      matchedAds: 2,
      unmappedSpendBearingAds: 0,
      ambiguousSpendBearingAds: 0,
      adGroupMatchedAds: 2,
      adGroupUnmappedSpendBearingAds: 0,
      adGroupAmbiguousSpendBearingAds: 0,
      creativeCacheHits: 0,
      creativeCacheMisses: 2,
      creativeUpstreamCalls: 2,
      creativeRetries: 0,
      unresolvedCreativeAds: 0,
    });
    expect(dao.committedRows).toEqual([
      {
        date: "2026-05-10",
        channelSlug: "meta",
        countryCode: "USA",
        productSlug: "neck_cream",
        adSpend: "15.00",
        impressions: 150,
        clicks: 10,
      },
    ]);
    expect(dao.committedAdGroupRows).toEqual([
      {
        date: "2026-05-10",
        channelSlug: "meta",
        canonicalAdGroupKey:
          "NECKCREAM_META_USA_20260501::TOF_ENGLISH_7_REASONS_WHY",
        adSpend: "15.00",
        impressions: 150,
        clicks: 10,
      },
    ]);
  });

  it("persists a mapped zero-spend day as reconciliation coverage evidence", async () => {
    const dao = createDao([NC10_MAPPING]);
    const fetchAdCreatives = vi.fn(async (): Promise<MetaAdCreative[]> => [
      {
        id: "creative-1",
        object_url: "https://amazon.beautyco.example/nc10",
      },
    ]);

    const result = await runMetaUrlMatchedSpendIngest({
      window: { since: "2026-05-10", until: "2026-05-10" },
      fetchAdInsights: async () => [makeAdRow({})],
      fetchAdCreatives,
      dao,
      logger: SILENT_LOGGER,
    });

    expect(fetchAdCreatives).toHaveBeenCalledWith("ad-1");
    expect(result).toMatchObject({
      status: "succeeded",
      rowsWritten: 1,
      adGroupRowsWritten: 0,
      coverageDiagnosticsWritten: 0,
      stats: {
        adsRead: 1,
        spendBearingAds: 0,
        matchedAds: 0,
      },
    });
    expect(dao.committedRows).toEqual([
      {
        date: "2026-05-10",
        channelSlug: "meta",
        countryCode: "USA",
        productSlug: "neck_cream",
        adSpend: "0.00",
        impressions: 0,
        clicks: 0,
      },
    ]);
    expect(dao.committedAdGroupRows).toEqual([]);
  });

  it("prefers Meta-reported Website URL row data over creative fallback URLs", async () => {
    const dao = createDao(
      [NC10_MAPPING, NC11_MAPPING],
      [NC10_AD_GROUP_MAPPING],
    );
    const fetchAdCreatives = vi.fn(async (): Promise<MetaAdCreative[]> => [
      {
        id: "creative-1",
        object_story_spec: {
          link_data: {
            link: "https://amazon.beautyco.example/nc11",
          },
        },
      },
    ]);

    const result = await runMetaUrlMatchedSpendIngest({
      window: { since: "2026-05-01", until: "2026-05-31" },
      fetchAdInsights: async () => [
        makeAdRow({
          ad_id: "ad-1",
          spend: "7.00",
          impressions: "70",
          clicks: "7",
          website_url: "HTTP://Amazon.beautyco.example/NC10/?utm_source=meta",
        }),
      ],
      fetchAdCreatives,
      dao,
      logger: SILENT_LOGGER,
    });

    expect(fetchAdCreatives).not.toHaveBeenCalled();
    expect(result.rowsWritten).toBe(1);
    expect(result.adGroupRowsWritten).toBe(1);
    expect(dao.committedRows).toEqual([
      {
        date: "2026-05-10",
        channelSlug: "meta",
        countryCode: "USA",
        productSlug: "neck_cream",
        adSpend: "7.00",
        impressions: 70,
        clicks: 7,
      },
    ]);
  });

  it("deduplicates creative fallback fetches and caps fallback concurrency", async () => {
    const dao = createDao([NC10_MAPPING], [NC10_AD_GROUP_MAPPING]);
    const adIds = ["ad-1", "ad-1", "ad-2", "ad-3", "ad-4", "ad-5", "ad-6"];
    let activeFetches = 0;
    let maxActiveFetches = 0;
    const fetchedAdIds: string[] = [];
    const fetchAdCreatives = vi.fn(
      async (adId: string): Promise<MetaAdCreative[]> => {
        fetchedAdIds.push(adId);
        activeFetches += 1;
        maxActiveFetches = Math.max(maxActiveFetches, activeFetches);
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 1);
        });
        activeFetches -= 1;
        return [
          {
            id: `creative-${adId}`,
            object_story_spec: {
              link_data: {
                link: "https://amazon.beautyco.example/nc10?utm_source=meta",
              },
            },
          },
        ];
      },
    );

    const result = await runMetaUrlMatchedSpendIngest({
      window: { since: "2026-05-01", until: "2026-05-31" },
      fetchAdInsights: async () => [
        ...adIds.map((adId) =>
          makeAdRow({
            ad_id: adId,
            spend: "1.00",
            impressions: "10",
            clicks: "1",
          }),
        ),
        makeAdRow({
          ad_id: "ad-row-url",
          spend: "1.00",
          impressions: "10",
          clicks: "1",
          website_url: "https://amazon.beautyco.example/nc10?utm_source=meta",
        }),
      ],
      fetchAdCreatives,
      dao,
      logger: SILENT_LOGGER,
    });

    expect(result.stats.matchedAds).toBe(8);
    expect(fetchAdCreatives).toHaveBeenCalledTimes(6);
    expect([...new Set(fetchedAdIds)].sort()).toEqual([
      "ad-1",
      "ad-2",
      "ad-3",
      "ad-4",
      "ad-5",
      "ad-6",
    ]);
    expect(maxActiveFetches).toBeLessThanOrEqual(4);
    expect(fetchedAdIds).not.toContain("ad-row-url");
  });

  it("uses the latest ad-group URL mapping effective on the ad date", async () => {
    const winnerAdGroupMapping: MetaAdGroupUrlMapping = {
      ...NC11_AD_GROUP_MAPPING,
      destinationUrl: "https://amazon.beautyco.example/nc10",
      effectiveFrom: "2026-05-15",
      label: "NC-10 winner mapping",
    };
    const dao = createDao(
      [NC10_MAPPING],
      [NC10_AD_GROUP_MAPPING, winnerAdGroupMapping],
    );

    const result = await runMetaUrlMatchedSpendIngest({
      window: { since: "2026-05-14", until: "2026-05-15" },
      fetchAdInsights: async () => [
        makeAdRow({
          ad_id: "ad-before",
          date_start: "2026-05-14",
          date_stop: "2026-05-14",
          spend: "4.00",
        }),
        makeAdRow({
          ad_id: "ad-effective",
          date_start: "2026-05-15",
          date_stop: "2026-05-15",
          spend: "6.00",
        }),
      ],
      fetchAdCreatives: async () => [
        {
          id: "creative-1",
          object_story_spec: {
            link_data: {
              link: "https://amazon.beautyco.example/nc10?utm_source=meta",
            },
          },
        },
      ],
      dao,
      logger: SILENT_LOGGER,
    });

    expect(result.rowsWritten).toBe(2);
    expect(result.adGroupRowsWritten).toBe(2);
    expect(result.staleAdGroupCleanupTargets).toBe(1);
    expect(dao.committedAdGroupRows).toEqual([
      {
        date: "2026-05-14",
        channelSlug: "meta",
        canonicalAdGroupKey:
          "NECKCREAM_META_USA_20260501::TOF_ENGLISH_7_REASONS_WHY",
        adSpend: "4.00",
        impressions: 0,
        clicks: 0,
      },
      {
        date: "2026-05-15",
        channelSlug: "meta",
        canonicalAdGroupKey:
          "NECKCREAM_META_USA_20260501::TOF_ENGLISH_5_REASONS_WHY",
        adSpend: "6.00",
        impressions: 0,
        clicks: 0,
      },
    ]);
    expect(dao.committedStaleAdGroupCleanupRows).toEqual([
      {
        date: "2026-05-15",
        channelSlug: "meta",
        canonicalAdGroupKey:
          "NECKCREAM_META_USA_20260501::TOF_ENGLISH_7_REASONS_WHY",
      },
    ]);
  });

  it("returns the stale ad-group cleanup target count reported by the DAO", async () => {
    const winnerAdGroupMapping: MetaAdGroupUrlMapping = {
      ...NC11_AD_GROUP_MAPPING,
      destinationUrl: "https://amazon.beautyco.example/nc10",
      effectiveFrom: "2026-05-15",
      label: "NC-10 winner mapping",
    };
    const dao = createDao(
      [NC10_MAPPING],
      [NC10_AD_GROUP_MAPPING, winnerAdGroupMapping],
    );
    const originalCommitSuccess = dao.commitSuccess;
    dao.commitSuccess = async (input) => {
      const result = await originalCommitSuccess(input);
      expect(input.staleAdGroupCleanupRows).toHaveLength(1);
      return {
        ...result,
        staleAdGroupCleanupTargets: 7,
      };
    };

    const result = await runMetaUrlMatchedSpendIngest({
      window: { since: "2026-05-15", until: "2026-05-15" },
      fetchAdInsights: async () => [
        makeAdRow({
          ad_id: "ad-effective",
          date_start: "2026-05-15",
          date_stop: "2026-05-15",
          spend: "6.00",
        }),
      ],
      fetchAdCreatives: async () => [
        {
          id: "creative-1",
          object_story_spec: {
            link_data: {
              link: "https://amazon.beautyco.example/nc10?utm_source=meta",
            },
          },
        },
      ],
      dao,
      logger: SILENT_LOGGER,
    });

    expect(result.staleAdGroupCleanupTargets).toBe(7);
  });

  it("skips unmapped spend-bearing ads", async () => {
    const dao = createDao([NC10_MAPPING], [NC10_AD_GROUP_MAPPING]);

    const result = await runMetaUrlMatchedSpendIngest({
      window: { since: "2026-05-01", until: "2026-05-31" },
      fetchAdInsights: async () => [
        makeAdRow({
          ad_id: "ad-1",
          spend: "5.00",
          impressions: "10",
          clicks: "1",
        }),
      ],
      fetchAdCreatives: async () => [
        {
          id: "creative-1",
          object_story_spec: {
            link_data: { link: "https://amazon.beautyco.example/not-nc10" },
          },
        },
      ],
      dao,
      logger: SILENT_LOGGER,
    });

    expect(result.rowsWritten).toBe(0);
    expect(result.adGroupRowsWritten).toBe(0);
    expect(result.stats.unmappedSpendBearingAds).toBe(1);
    expect(result.stats.adGroupUnmappedSpendBearingAds).toBe(0);
    expect(dao.committedRows).toEqual([]);
    expect(dao.committedAdGroupRows).toEqual([]);
  });

  it("keeps product rows when the ad-group URL is unmapped", async () => {
    const dao = createDao(
      [NC10_MAPPING, NC11_MAPPING],
      [NC11_AD_GROUP_MAPPING],
    );

    const result = await runMetaUrlMatchedSpendIngest({
      window: { since: "2026-05-01", until: "2026-05-31" },
      fetchAdInsights: async () => [
        makeAdRow({
          ad_id: "ad-1",
          spend: "5.00",
          impressions: "10",
          clicks: "1",
        }),
      ],
      fetchAdCreatives: async () => [
        {
          id: "creative-1",
          object_story_spec: {
            link_data: {
              link: "https://amazon.beautyco.example/nc10?utm_source=meta",
            },
          },
        },
      ],
      dao,
      logger: SILENT_LOGGER,
    });

    expect(result.rowsWritten).toBe(1);
    expect(result.adGroupRowsWritten).toBe(0);
    expect(result.stats.matchedAds).toBe(1);
    expect(result.stats.adGroupUnmappedSpendBearingAds).toBe(1);
    expect(dao.committedRows).toEqual([
      {
        date: "2026-05-10",
        channelSlug: "meta",
        countryCode: "USA",
        productSlug: "neck_cream",
        adSpend: "5.00",
        impressions: 10,
        clicks: 1,
      },
    ]);
    expect(dao.committedAdGroupRows).toEqual([]);
  });

  it("keeps product rows when the ad-group URL match is ambiguous", async () => {
    const dao = createDao(
      [NC10_MAPPING, NC11_MAPPING],
      [NC10_AD_GROUP_MAPPING, NC11_AD_GROUP_MAPPING],
    );

    const result = await runMetaUrlMatchedSpendIngest({
      window: { since: "2026-05-01", until: "2026-05-31" },
      fetchAdInsights: async () => [
        makeAdRow({
          ad_id: "ad-1",
          spend: "5.00",
          impressions: "10",
          clicks: "1",
        }),
      ],
      fetchAdCreatives: async () => [
        {
          id: "creative-1",
          asset_feed_spec: {
            link_urls: [
              { website_url: "https://amazon.beautyco.example/nc10" },
              { website_url: "https://amazon.beautyco.example/nc11" },
            ],
          },
        },
      ],
      dao,
      logger: SILENT_LOGGER,
    });

    expect(result.rowsWritten).toBe(1);
    expect(result.adGroupRowsWritten).toBe(0);
    expect(result.coverageDiagnosticsWritten).toBe(2);
    expect(result.stats.ambiguousSpendBearingAds).toBe(0);
    expect(result.stats.adGroupAmbiguousSpendBearingAds).toBe(1);
    expect(dao.committedRows).toEqual([
      {
        date: "2026-05-10",
        channelSlug: "meta",
        countryCode: "USA",
        productSlug: "neck_cream",
        adSpend: "5.00",
        impressions: 10,
        clicks: 1,
      },
    ]);
    expect(dao.committedAdGroupRows).toEqual([]);
    expect(dao.committedCoverageDiagnostics).toEqual([
      expect.objectContaining({
        normalizedDestinationUrl: "https://amazon.beautyco.example/nc10",
        destinationUrlIndex: 0,
        destinationUrlCount: 2,
        matchStatus: "ambiguous",
        matchedProductSlug: "neck_cream",
        matchedCanonicalAdGroupKey:
          "NECKCREAM_META_USA_20260501::TOF_ENGLISH_7_REASONS_WHY",
        productMatchCandidates: [
          expect.objectContaining({
            channelSlug: "meta",
            countryCode: "USA",
            productSlug: "neck_cream",
          }),
        ],
        adGroupMatchCandidates: [
          expect.objectContaining({
            channelSlug: "meta",
            canonicalAdGroupKey:
              "NECKCREAM_META_USA_20260501::TOF_ENGLISH_7_REASONS_WHY",
          }),
        ],
      }),
      expect.objectContaining({
        normalizedDestinationUrl: "https://amazon.beautyco.example/nc11",
        destinationUrlIndex: 1,
        destinationUrlCount: 2,
        matchStatus: "ambiguous",
        matchedProductSlug: "neck_cream",
        matchedCanonicalAdGroupKey:
          "NECKCREAM_META_USA_20260501::TOF_ENGLISH_5_REASONS_WHY",
        productMatchCandidates: [
          expect.objectContaining({
            channelSlug: "meta",
            countryCode: "USA",
            productSlug: "neck_cream",
          }),
        ],
        adGroupMatchCandidates: [
          expect.objectContaining({
            channelSlug: "meta",
            canonicalAdGroupKey:
              "NECKCREAM_META_USA_20260501::TOF_ENGLISH_5_REASONS_WHY",
          }),
        ],
      }),
    ]);
  });
});

describe("runMetaUrlMatchedSpendIngestWithDefaults", () => {
  it("passes the trailing 7-day default window into prod safety and fetching", async () => {
    const windows: IngestWindow[] = [];
    const dao = createDao([NC10_MAPPING], [NC10_AD_GROUP_MAPPING]);
    const fetchMock = vi.fn(async (window: IngestWindow) => {
      windows.push(window);
      return [];
    });

    await runMetaUrlMatchedSpendIngestWithDefaults({
      databaseUrl: "postgres://user:pass@localhost:5432/db",
      target: "dev",
      unattended: false,
      isTty: false,
      prompt: async () => "",
      now: new Date("2026-05-26T12:00:00Z"),
      logger: SILENT_LOGGER,
      resolveEnv: () => ({
        baseUrl: "https://graph.facebook.com",
        apiVersion: "v23.0",
        accessToken: "token",
        adAccountId: "act_123",
      }),
      createFetchAdInsights: () => fetchMock,
      createFetchAdCreatives: () => async () => [],
      dao,
    });

    expect(windows).toEqual([{ since: "2026-05-20", until: "2026-05-26" }]);
    expect(dao.committedRows).toEqual([]);
    expect(dao.committedAdGroupRows).toEqual([]);
  });
});

describe("Meta BUC usage logging", () => {
  it("formats parsed business use case usage entries for retry logs", () => {
    expect(
      formatMetaBusinessUseCaseUsage({
        rawHeader: "raw",
        entries: [
          {
            businessObjectId: "66782684",
            type: "ads_management",
            callCount: 95,
            totalCpuTime: 20,
            totalTime: 30,
            estimatedTimeToRegainAccess: 7,
            adsApiAccessTier: "development_access",
          },
        ],
      }),
    ).toBe(
      "businessObjectId=66782684,type=ads_management,call_count=95,total_cputime=20,total_time=30,estimated_time_to_regain_access=7,ads_api_access_tier=development_access",
    );
  });

  it("logs BUC usage when Meta requests retry", () => {
    const warnings: string[] = [];
    logMetaRetryEvent(
      {
        warn: (message: string) => {
          warnings.push(message);
        },
      },
      {
        attempt: 1,
        maxAttempts: 3,
        delayMs: 5_000,
        status: 429,
        retryAfterHeader: "5",
        path: "/v23.0/act_123/insights",
        businessUseCaseUsage: {
          rawHeader: "raw",
          entries: [
            {
              businessObjectId: "66782684",
              type: "ads_insights",
              callCount: 80,
              totalCpuTime: 15,
              totalTime: 25,
              estimatedTimeToRegainAccess: 0,
              adsApiAccessTier: "standard_access",
            },
          ],
        },
      },
    );

    expect(warnings[0]).toContain("status=429");
    expect(warnings[0]).toContain("type=ads_insights");
    expect(warnings[0]).toContain("call_count=80");
    expect(warnings[0]).toContain("ads_api_access_tier=standard_access");
  });
});
