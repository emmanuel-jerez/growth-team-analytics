import { describe, expect, it } from "vitest";

import type { MetaSpendIngestStats } from "../ingest/meta-url-matched-spend.types";
import { buildMetaUrlCoverageIngestAlert } from "./coverage-alerts";

describe("buildMetaUrlCoverageIngestAlert", () => {
  it("returns a clear summary when ingest stats have no coverage gaps", () => {
    const alert = buildMetaUrlCoverageIngestAlert({
      stats: stats({
        adsRead: 4,
        spendBearingAds: 4,
        matchedAds: 4,
        adGroupMatchedAds: 4,
      }),
      coverageDiagnosticsWritten: 4,
    });

    expect(alert).toEqual({
      status: "clear",
      warnings: [],
      totalWarningCount: 0,
    });
  });

  it("flags spend-bearing runs that wrote no diagnostics", () => {
    const alert = buildMetaUrlCoverageIngestAlert({
      stats: stats({
        adsRead: 2,
        spendBearingAds: 2,
      }),
      coverageDiagnosticsWritten: 0,
    });

    expect(alert).toMatchObject({
      status: "warning",
      totalWarningCount: 2,
      warnings: [{ code: "no_diagnostics", count: 2 }],
    });
  });

  it("reports product and ad-group coverage warning counts", () => {
    const alert = buildMetaUrlCoverageIngestAlert({
      stats: stats({
        adsRead: 12,
        spendBearingAds: 10,
        matchedAds: 4,
        unmappedSpendBearingAds: 2,
        ambiguousSpendBearingAds: 1,
        adGroupMatchedAds: 3,
        adGroupUnmappedSpendBearingAds: 3,
        adGroupAmbiguousSpendBearingAds: 1,
      }),
      coverageDiagnosticsWritten: 10,
    });

    expect(alert).toMatchObject({
      status: "warning",
      totalWarningCount: 7,
      warnings: [
        { code: "unmapped_urls", count: 2 },
        { code: "ambiguous_urls", count: 1 },
        { code: "product_mapped_only_urls", count: 3 },
        { code: "ambiguous_ad_group_urls", count: 1 },
      ],
    });
  });
});

function stats(
  overrides: Partial<MetaSpendIngestStats> = {},
): MetaSpendIngestStats {
  return {
    adsRead: 0,
    spendBearingAds: 0,
    matchedAds: 0,
    unmappedSpendBearingAds: 0,
    ambiguousSpendBearingAds: 0,
    adGroupMatchedAds: 0,
    adGroupUnmappedSpendBearingAds: 0,
    adGroupAmbiguousSpendBearingAds: 0,
    creativeCacheHits: 0,
    creativeCacheMisses: 0,
    creativeUpstreamCalls: 0,
    creativeRetries: 0,
    unresolvedCreativeAds: 0,
    ...overrides,
  };
}
