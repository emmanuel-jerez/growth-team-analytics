import { describe, expect, it } from "vitest";

import {
  buildMetaUrlCoverageDecisionChecklist,
  buildMetaUrlCoverageInvestigationLinks,
  buildMetaUrlCoverageReview,
  decodeMetaUrlCoverageFilters,
  metaUrlCoverageCurrentStateDescription,
  metaUrlCoverageReviewGuidance,
  parseMetaUrlCoverageAdGroupMatchCandidates,
  parseMetaUrlCoverageProductMatchCandidates,
  readMetaUrlCoverageRowKey,
} from "./coverage-review";
import type {
  MetaUrlCoverageDiagnosticDetail,
  MetaUrlCoverageDiagnosticReviewInput,
  MetaUrlCoverageExceptionInput,
  MetaUrlCoverageReviewFilters,
} from "./meta-url-coverage.types";

const BASE_FILTERS: MetaUrlCoverageReviewFilters = {
  from: "2026-06-01",
  to: "2026-06-10",
  status: "all",
  search: "",
};

describe("decodeMetaUrlCoverageFilters", () => {
  it("defaults to a trailing coverage window and validates status", () => {
    const filters = decodeMetaUrlCoverageFilters(
      new URLSearchParams("coverageStatus=invalid"),
      new Date("2026-06-25T12:00:00Z"),
    );

    expect(filters).toEqual({
      from: "2026-06-12",
      to: "2026-06-25",
      status: "all",
      search: "",
    });
  });

  it("sorts inverted explicit date windows", () => {
    const filters = decodeMetaUrlCoverageFilters(
      new URLSearchParams(
        "coverageFrom=2026-06-10&coverageTo=2026-06-01&coverageStatus=unmapped&coverageQ=eg10",
      ),
    );

    expect(filters).toEqual({
      from: "2026-06-01",
      to: "2026-06-10",
      status: "unmapped",
      search: "eg10",
    });
  });

  it("rejects calendar-invalid explicit date windows", () => {
    const filters = decodeMetaUrlCoverageFilters(
      new URLSearchParams(
        "coverageFrom=2026-02-31&coverageTo=2026-06-31&coverageStatus=mapped",
      ),
      new Date("2026-06-25T12:00:00Z"),
    );

    expect(filters).toEqual({
      from: "2026-06-12",
      to: "2026-06-25",
      status: "mapped",
      search: "",
    });
  });
});

describe("coverage evidence detail helpers", () => {
  it("reads an addressable coverage row key without accepting empty values", () => {
    expect(
      readMetaUrlCoverageRowKey(
        new URLSearchParams(
          "coverageRow=https%3A%2F%2Famazon.beautyco.example%2Feg10",
        ),
      ),
    ).toBe("https://amazon.beautyco.example/eg10");
    expect(
      readMetaUrlCoverageRowKey(new URLSearchParams("coverageRow=  ")),
    ).toBe(null);
  });

  it("does not compare current mappings to one historical status when evidence is mixed", () => {
    expect(
      metaUrlCoverageCurrentStateDescription({
        currentMatchStatus: "product_only",
        historicalMatchStatuses: ["product_only", "unmapped"],
        isHistoricalSummaryTruncated: false,
      }),
    ).toBe(
      "Historical evidence contains multiple ingest-time results. Current mappings are shown for today, not compared to one historical status.",
    );
  });

  it("withholds historical/current comparison when the summary cap is reached", () => {
    expect(
      metaUrlCoverageCurrentStateDescription({
        currentMatchStatus: "product_only",
        historicalMatchStatuses: ["product_only"],
        isHistoricalSummaryTruncated: true,
      }),
    ).toBe(
      "Historical evidence exceeds the review summary limit, so current mappings cannot be compared to the complete ingest-time result. Narrow the coverage window.",
    );
  });

  it("uses aggregate review guidance for mixed historical evidence", () => {
    expect(metaUrlCoverageReviewGuidance("needs_review")).toBe(
      "Historical evidence has unresolved or conflicting mapping signals. Review the URL, candidates, and current-state check before changing a mapping.",
    );
  });

  it("retains valid persisted candidate JSON while ignoring malformed legacy values", () => {
    expect(
      parseMetaUrlCoverageProductMatchCandidates([
        {
          mappingId: "mapping-1",
          channelSlug: "meta",
          countryCode: "USA",
          productSlug: "eye_gel",
          label: "Eye Gel",
        },
        { mappingId: "not-complete" },
      ]),
    ).toEqual([
      {
        mappingId: "mapping-1",
        channelSlug: "meta",
        countryCode: "USA",
        productSlug: "eye_gel",
        label: "Eye Gel",
      },
    ]);
    expect(parseMetaUrlCoverageProductMatchCandidates({})).toEqual([]);
    expect(
      parseMetaUrlCoverageAdGroupMatchCandidates([
        {
          channelSlug: "meta",
          countryCode: "USA",
          productSlug: "eye_gel",
          canonicalAdGroupKey: "EYEGEL_META_USA_20260324|TOF",
          campaignName: "EYEGEL_META_USA_20260324",
          adGroupName: "TOF English",
          effectiveFrom: "2026-03-24",
          label: null,
          uniqueUrlId: null,
        },
        { canonicalAdGroupKey: "missing-required-fields" },
      ]),
    ).toHaveLength(1);
  });

  it("derives deterministic checklist failures from persisted candidate counts", () => {
    const checklist = buildMetaUrlCoverageDecisionChecklist([
      diagnosticDetail({
        productMatchCandidates: [
          {
            mappingId: "mapping-1",
            channelSlug: "meta",
            countryCode: "USA",
            productSlug: "eye_gel",
            label: "Eye Gel",
          },
        ],
        adGroupMatchCandidates: [],
      }),
    ]);

    expect(checklist).toEqual([
      expect.objectContaining({
        label: "Destination URL extracted",
        passed: true,
      }),
      expect.objectContaining({
        label: "Product bucket matched",
        passed: true,
      }),
      expect.objectContaining({
        label: "Ad-group bucket resolved",
        passed: false,
      }),
    ]);
  });

  it("keeps support links focused on the next investigation destinations", () => {
    const links = buildMetaUrlCoverageInvestigationLinks({
      rawDestinationUrlSample: "https://amazon.beautyco.example/eg10?utm=meta",
    });

    expect(links).toEqual([
      {
        label: "Open raw landing URL",
        href: "https://amazon.beautyco.example/eg10?utm=meta",
      },
      {
        label: "Open Amazon Attribution console",
        href: "https://advertising.amazon.com/attribution",
      },
    ]);
  });
});

describe("buildMetaUrlCoverageReview", () => {
  it("aggregates diagnostics into marketer-readable URL coverage rows", () => {
    const review = buildMetaUrlCoverageReview({
      filters: BASE_FILTERS,
      diagnostics: [
        diagnostic({
          normalizedDestinationUrl: "https://amazon.beautyco.example/eg10",
          rawDestinationUrlSample: "https://amazon.beautyco.example/eg10?utm=1",
          adSpend: "25.50",
          matchStatus: "ad_group_matched",
          matchedProductSlug: "eye_gel",
          matchedCanonicalAdGroupKey: "EYEGEL_META_USA_20260324|TOF",
        }),
        diagnostic({
          normalizedDestinationUrl: "https://amazon.beautyco.example/eg10",
          rawDestinationUrlSample: "https://amazon.beautyco.example/eg10?utm=2",
          adSpend: "25.50",
          matchStatus: "ad_group_matched",
          matchedProductSlug: "eye_gel",
          matchedCanonicalAdGroupKey: "EYEGEL_META_USA_20260324|TOF",
        }),
        diagnostic({
          adId: "ad_2",
          normalizedDestinationUrl: "https://amazon.beautyco.example/eg10-5-reasons",
          adSpend: "10.00",
          matchStatus: "product_only",
          matchedProductSlug: "eye_gel",
          matchedCanonicalAdGroupKey: null,
        }),
        diagnostic({
          adId: "ad_3",
          normalizedDestinationUrl: "https://example.com/missing",
          adSpend: "4.00",
          matchStatus: "unmapped",
          matchedProductSlug: null,
          reviewReason: "No active product mapping matched this URL.",
        }),
        diagnostic({
          adId: "ad_4",
          normalizedDestinationUrl: null,
          rawDestinationUrlSample: null,
          adSpend: "2.00",
          matchStatus: "unmapped",
          matchedProductSlug: null,
          reviewReason: "No destination URL was detected for this ad.",
        }),
      ],
    });

    expect(review.totals).toMatchObject({
      urlCount: 4,
      adSpend: 41.5,
      mappedCount: 1,
      productMappedOnlyCount: 1,
      unmappedCount: 1,
      needsReviewCount: 1,
    });
    expect(review.coverageAlert).toMatchObject({
      status: "warning",
      totalWarningCount: 3,
      warnings: [
        { code: "unmapped_urls", count: 1 },
        { code: "needs_review_urls", count: 1 },
        { code: "product_mapped_only_urls", count: 1 },
      ],
    });
    expect(review.rows.map((row) => row.status)).toEqual([
      "needs_review",
      "unmapped",
      "product_mapped_only",
      "mapped",
    ]);
    expect(review.rows.find((row) => row.status === "mapped")).toMatchObject({
      displayUrl: "https://amazon.beautyco.example/eg10",
      adSpend: 25.5,
      adCount: 1,
      statusLabel: "Mapped",
    });
  });

  it("filters aggregate rows by search and coverage status", () => {
    const review = buildMetaUrlCoverageReview({
      filters: { ...BASE_FILTERS, status: "product_mapped_only", search: "EG" },
      diagnostics: [
        diagnostic({
          normalizedDestinationUrl: "https://amazon.beautyco.example/eg10",
          matchStatus: "product_only",
          matchedProductSlug: "eye_gel",
        }),
        diagnostic({
          adId: "ad_2",
          normalizedDestinationUrl: "https://amazon.beautyco.example/nc10",
          matchStatus: "ad_group_matched",
          matchedProductSlug: "neck_cream",
        }),
      ],
    });

    expect(review.rows).toHaveLength(1);
    expect(review.rows[0]?.displayUrl).toBe("https://amazon.beautyco.example/eg10");
    expect(review.totals.productMappedOnlyCount).toBe(1);
  });

  it("flags mapped URLs that point to stale Attribution keys", () => {
    const review = buildMetaUrlCoverageReview({
      filters: BASE_FILTERS,
      diagnostics: [
        diagnostic({
          normalizedDestinationUrl: "https://amazon.beautyco.example/eg10",
          matchStatus: "ad_group_matched",
          matchedCanonicalAdGroupKey:
            "EYEGEL_META_USA_20260203|TOF_ENGLISH_5 REASONS WHY",
        }),
      ],
      attributionRevenueSummaries: [
        {
          canonicalAdGroupKey:
            "EYEGEL_META_USA_20260324|TOF_ENGLISH_5 REASONS WHY",
          channelSlug: "meta",
          countryCode: "USA",
          productSlug: "eye_gel",
          revenueWithBrb: 140,
        },
      ],
    });

    expect(review.rows[0]).toMatchObject({
      status: "needs_review",
      statusLabel: "Needs review",
    });
    expect(review.rows[0]?.reviewReasons).toContain(
      "Mapped ad-group key has no Attribution revenue in this window, while EYEGEL_META_USA_20260324|TOF_ENGLISH_5 REASONS WHY has revenue for the same product and ad-group label. Review whether the URL mapping points to a stale campaign key.",
    );
  });

  it("matches stale-key labels for legacy double-colon canonical keys", () => {
    const review = buildMetaUrlCoverageReview({
      filters: BASE_FILTERS,
      diagnostics: [
        diagnostic({
          normalizedDestinationUrl: "https://amazon.beautyco.example/nc10",
          matchedProductSlug: "neck_cream",
          matchedCanonicalAdGroupKey:
            "NECKCREAM_META_USA_20260203::TOF_ENGLISH",
        }),
      ],
      attributionRevenueSummaries: [
        {
          canonicalAdGroupKey: "NECKCREAM_META_USA_20260324::TOF_ENGLISH",
          channelSlug: "meta",
          countryCode: "USA",
          productSlug: "neck_cream",
          revenueWithBrb: 100,
        },
      ],
    });

    expect(review.rows[0]).toMatchObject({
      status: "needs_review",
      statusLabel: "Needs review",
    });
    expect(review.rows[0]?.reviewReasons).toContain(
      "Mapped ad-group key has no Attribution revenue in this window, while NECKCREAM_META_USA_20260324::TOF_ENGLISH has revenue for the same product and ad-group label. Review whether the URL mapping points to a stale campaign key.",
    );
  });

  it("flags URLs shared by ads with multiple tracking codes", () => {
    const review = buildMetaUrlCoverageReview({
      filters: BASE_FILTERS,
      diagnostics: [
        diagnostic({
          adId: "ad_1",
          normalizedDestinationUrl: "https://amazon.beautyco.example/eg10",
          adName: "EGTE4002 main",
        }),
        diagnostic({
          adId: "ad_2",
          normalizedDestinationUrl: "https://amazon.beautyco.example/eg10",
          adName: "EGTE4004 reuse",
        }),
      ],
    });

    expect(review.rows[0]).toMatchObject({
      status: "needs_review",
      statusLabel: "Needs review",
    });
    expect(review.rows[0]?.reviewReasons).toContain(
      "This destination URL is used by ads with multiple tracking codes (EGTE4002, EGTE4004); confirm which reporting bucket should own the spend.",
    );
  });

  it("adds marketer-readable product-only guidance", () => {
    const review = buildMetaUrlCoverageReview({
      filters: BASE_FILTERS,
      diagnostics: [
        diagnostic({
          normalizedDestinationUrl: "https://amazon.beautyco.example/eg10-5-reasons",
          matchStatus: "product_only",
          matchedCanonicalAdGroupKey: null,
        }),
      ],
    });

    expect(review.rows[0]).toMatchObject({
      status: "product_mapped_only",
      statusLabel: "Product mapped only",
    });
    expect(review.rows[0]?.reviewReasons).toContain(
      "Product-level spend is mapped, but no ad-group mapping joins this URL to Attribution revenue for the selected dates.",
    );
  });

  it("separates confirmed PR and article traffic from generic review", () => {
    const review = buildMetaUrlCoverageReview({
      filters: { ...BASE_FILTERS, status: "intentionally_separate" },
      diagnostics: [
        diagnostic({
          normalizedDestinationUrl: "https://example.com/us-magazine-eye-gel",
          campaignName: "EYEGEL_META_USA_20260324",
          adSetName: "PR Article",
          matchedCanonicalAdGroupKey: "EYEGEL_META_USA_20260324|PR_ARTICLE",
          reviewReason: "Marketing confirmed this article URL is separate.",
        }),
        diagnostic({
          normalizedDestinationUrl: "https://amazon.beautyco.example/eg10",
        }),
      ],
    });

    expect(review.rows).toHaveLength(1);
    expect(review.rows[0]).toMatchObject({
      displayUrl: "https://example.com/us-magazine-eye-gel",
      status: "intentionally_separate",
      statusLabel: "Intentionally separate",
    });
    expect(review.totals.intentionallySeparateCount).toBe(1);
  });

  it("treats confirmed product-only PR and article traffic as intentionally separate", () => {
    const review = buildMetaUrlCoverageReview({
      filters: { ...BASE_FILTERS, status: "intentionally_separate" },
      diagnostics: [
        diagnostic({
          normalizedDestinationUrl: "https://example.com/us-magazine-eye-gel",
          campaignName: "EYEGEL_META_USA_20260324",
          adSetName: "PR Article",
          matchStatus: "product_only",
          matchedCanonicalAdGroupKey: null,
          reviewReason: "Marketing confirmed this article URL is separate.",
        }),
      ],
    });

    expect(review.rows).toHaveLength(1);
    expect(review.rows[0]).toMatchObject({
      status: "intentionally_separate",
      statusLabel: "Intentionally separate",
    });
  });

  it("keeps unconfirmed PR and article traffic in needs review", () => {
    const review = buildMetaUrlCoverageReview({
      filters: BASE_FILTERS,
      diagnostics: [
        diagnostic({
          normalizedDestinationUrl: "https://example.com/us-magazine-eye-gel",
          campaignName: "EYEGEL_META_USA_20260324",
          adSetName: "PR Article",
          matchedCanonicalAdGroupKey: "EYEGEL_META_USA_20260324|PR_ARTICLE",
        }),
      ],
    });

    expect(review.rows[0]).toMatchObject({
      status: "needs_review",
      statusLabel: "Needs review",
    });
    expect(review.rows[0]?.reviewReasons).toContain(
      "This URL appears to be PR, article, or influencer traffic and should stay separate from the main product campaign unless marketing confirms otherwise.",
    );
  });

  it.each([
    "Marketing has not confirmed separate treatment for this article URL.",
    "Marketing confirmed this article URL is not separate.",
    "Marketing confirmed do not separate this article URL.",
  ])(
    "keeps negated separate confirmation wording in needs review",
    (reason) => {
      const review = buildMetaUrlCoverageReview({
        filters: BASE_FILTERS,
        diagnostics: [
          diagnostic({
            normalizedDestinationUrl: "https://example.com/us-magazine-eye-gel",
            adSetName: "PR Article",
            matchedCanonicalAdGroupKey: "EYEGEL_META_USA_20260324|PR_ARTICLE",
            reviewReason: reason,
          }),
        ],
      });

      expect(review.rows[0]).toMatchObject({
        status: "needs_review",
        statusLabel: "Needs review",
      });
    },
  );

  it("keeps confirmed ambiguous PR and article traffic actionable", () => {
    const review = buildMetaUrlCoverageReview({
      filters: BASE_FILTERS,
      diagnostics: [
        diagnostic({
          normalizedDestinationUrl: "https://example.com/us-magazine-eye-gel",
          adSetName: "PR Article",
          matchStatus: "ambiguous",
          matchedCanonicalAdGroupKey: "EYEGEL_META_USA_20260324|PR_ARTICLE",
          reviewReason: "Marketing confirmed this article URL is separate.",
        }),
      ],
    });

    expect(review.rows[0]).toMatchObject({
      status: "needs_review",
      statusLabel: "Needs review",
    });
    expect(review.rows[0]?.reviewReasons).toContain(
      "This URL appears to be PR, article, or influencer traffic and should stay separate from the main product campaign unless marketing confirms otherwise.",
    );
    expect(review.rows[0]?.reviewReasons).not.toContain(
      "This URL is mapped as separate PR, article, or influencer traffic.",
    );
  });

  it("keeps stale-key checks scoped to each diagnostic product tuple", () => {
    const review = buildMetaUrlCoverageReview({
      filters: BASE_FILTERS,
      diagnostics: [
        diagnostic({
          adId: "ad_1",
          normalizedDestinationUrl: "https://amazon.beautyco.example/shared",
          matchedProductSlug: "eye_gel",
          matchedCanonicalAdGroupKey: "EYEGEL_META_USA_20260203|TOF_ENGLISH",
        }),
        diagnostic({
          adId: "ad_2",
          normalizedDestinationUrl: "https://amazon.beautyco.example/shared",
          matchedProductSlug: "neck_cream",
          matchedCanonicalAdGroupKey: "NECKCREAM_META_USA_20260203|TOF_ENGLISH",
        }),
      ],
      attributionRevenueSummaries: [
        {
          canonicalAdGroupKey: "NECKCREAM_META_USA_20260324|TOF_ENGLISH",
          channelSlug: "meta",
          countryCode: "USA",
          productSlug: "neck_cream",
          revenueWithBrb: 100,
        },
      ],
    });

    expect(review.rows[0]).toMatchObject({
      status: "needs_review",
      matchedProductSlugs: ["eye_gel", "neck_cream"],
    });
    const staleReasons =
      review.rows[0]?.reviewReasons.filter((reason: string): boolean =>
        reason.startsWith(
          "Mapped ad-group key has no Attribution revenue in this window",
        ),
      ) ?? [];
    expect(staleReasons).toEqual([
      "Mapped ad-group key has no Attribution revenue in this window, while NECKCREAM_META_USA_20260324|TOF_ENGLISH has revenue for the same product and ad-group label. Review whether the URL mapping points to a stale campaign key.",
    ]);
  });

  it("keeps totals scoped to all matching URL rows when display rows are capped", () => {
    const review = buildMetaUrlCoverageReview({
      filters: BASE_FILTERS,
      diagnostics: Array.from(
        { length: 201 },
        (
          _value: unknown,
          index: number,
        ): MetaUrlCoverageDiagnosticReviewInput =>
          diagnostic({
            adId: `ad_${index}`,
            normalizedDestinationUrl: `https://amazon.beautyco.example/url-${index}`,
            adSpend: "1.00",
          }),
      ),
    });

    expect(review.rows).toHaveLength(200);
    expect(review.totals.urlCount).toBe(201);
    expect(review.totals.adSpend).toBe(201);
    expect(review.isRowLimitReached).toBe(true);
    expect(review.isDiagnosticLimitReached).toBe(false);
    expect(review.displayedRowLimit).toBe(200);
    expect(review.coverageAlert.warnings).toContainEqual(
      expect.objectContaining({ code: "truncated_review", count: 1 }),
    );
  });

  it("counts summary spend once for ads with multiple destination URL candidates", () => {
    const review = buildMetaUrlCoverageReview({
      filters: BASE_FILTERS,
      diagnostics: [
        diagnostic({
          normalizedDestinationUrl: "https://amazon.beautyco.example/url-one",
          adSpend: "9.00",
        }),
        diagnostic({
          normalizedDestinationUrl: "https://amazon.beautyco.example/url-two",
          adSpend: "9.00",
        }),
      ],
    });

    expect(review.rows).toHaveLength(2);
    expect(review.rows.map((row) => row.adSpend)).toEqual([9, 9]);
    expect(review.totals.urlCount).toBe(2);
    expect(review.totals.adSpend).toBe(9);
  });

  it("surfaces a missing diagnostics warning for empty windows", () => {
    const review = buildMetaUrlCoverageReview({
      filters: BASE_FILTERS,
      diagnostics: [],
    });

    expect(review.coverageAlert).toMatchObject({
      status: "warning",
      totalWarningCount: 1,
      warnings: [{ code: "no_diagnostics", count: 1 }],
    });
  });

  it("uses reviewed exceptions to clear an otherwise unresolved URL row", () => {
    const review = buildMetaUrlCoverageReview({
      filters: BASE_FILTERS,
      diagnostics: [
        diagnostic({
          normalizedDestinationUrl: "https://amazon.beautyco.example/nc10",
          matchStatus: "ambiguous",
          matchedProductSlug: "neck_cream",
          reviewReason: "URL campaign evidence conflicts with the URL bucket.",
        }),
      ],
      exceptions: [
        exception({
          resolutionType: "reviewed",
          normalizedDestinationUrl: "https://amazon.beautyco.example/nc10",
          adId: "ad_1",
          reason: "Belly creative intentionally uses the nc10 URL.",
        }),
      ],
    });

    expect(review.rows[0]).toMatchObject({
      status: "mapped",
      statusLabel: "Mapped",
      exceptionCount: 1,
      adjustedExceptionCount: 0,
    });
    expect(review.rows[0]?.reviewReasons).toEqual([
      "Reviewed exception: Belly creative intentionally uses the nc10 URL.",
    ]);
    expect(review.totals).toMatchObject({
      mappedCount: 1,
      needsReviewCount: 0,
      exceptionCount: 1,
    });
  });

  it("applies override exceptions to the coverage bucket only", () => {
    const review = buildMetaUrlCoverageReview({
      filters: BASE_FILTERS,
      diagnostics: [
        diagnostic({
          normalizedDestinationUrl: "https://amazon.beautyco.example/nc10",
          matchStatus: "ambiguous",
          matchedProductSlug: "belly_cream",
          matchedCanonicalAdGroupKey: "BELLYCREAM_META_USA_20260324|TOF",
        }),
      ],
      exceptions: [
        exception({
          resolutionType: "override",
          normalizedDestinationUrl: "https://amazon.beautyco.example/nc10",
          adId: "ad_1",
          overrideProductSlug: "neck_cream",
          overrideCanonicalAdGroupKey: "NECKCREAM_META_USA_20260324|TOF",
          reason: "URL evidence should own this spend.",
        }),
      ],
    });

    expect(review.rows[0]).toMatchObject({
      status: "mapped",
      matchedProductSlugs: ["neck_cream"],
      matchedCanonicalAdGroupKeys: ["NECKCREAM_META_USA_20260324|TOF"],
      adjustedExceptionCount: 1,
    });
    expect(review.rows[0]?.exceptions[0]).toMatchObject({
      resolutionType: "override",
      adSpend: 5,
      overrideProductSlug: "neck_cream",
    });
  });

  it("excludes exception spend from coverage totals while keeping visible evidence", () => {
    const review = buildMetaUrlCoverageReview({
      filters: BASE_FILTERS,
      diagnostics: [
        diagnostic({
          normalizedDestinationUrl: "https://amazon.beautyco.example/nc10",
          adId: "ad_1",
          adSpend: "5.00",
        }),
        diagnostic({
          normalizedDestinationUrl: "https://amazon.beautyco.example/nc10",
          adId: "ad_2",
          adSpend: "7.00",
        }),
      ],
      exceptions: [
        exception({
          resolutionType: "exclude",
          normalizedDestinationUrl: "https://amazon.beautyco.example/nc10",
          adId: "ad_1",
          reason: "Test ad should not count in mapped coverage.",
        }),
      ],
    });

    expect(review.rows[0]).toMatchObject({
      adSpend: 7,
      excludedAdSpend: 5,
      exceptionCount: 1,
      adjustedExceptionCount: 1,
    });
    expect(review.totals).toMatchObject({
      adSpend: 7,
      excludedAdSpend: 5,
      exceptionCount: 1,
    });
  });

  it("keeps non-excluded URL candidate spend when another candidate for the same ad is excluded", () => {
    const review = buildMetaUrlCoverageReview({
      filters: BASE_FILTERS,
      diagnostics: [
        diagnostic({
          normalizedDestinationUrl: "https://amazon.beautyco.example/url-one",
          adId: "ad_1",
          adSpend: "9.00",
        }),
        diagnostic({
          normalizedDestinationUrl: "https://amazon.beautyco.example/url-two",
          adId: "ad_1",
          adSpend: "9.00",
        }),
      ],
      exceptions: [
        exception({
          resolutionType: "exclude",
          normalizedDestinationUrl: "https://amazon.beautyco.example/url-one",
          adId: "ad_1",
          reason: "Ignore this candidate URL only.",
        }),
      ],
    });

    expect(review.rows).toHaveLength(2);
    expect(
      review.rows.find(
        (row) => row.displayUrl === "https://amazon.beautyco.example/url-one",
      ),
    ).toMatchObject({
      adSpend: 0,
      excludedAdSpend: 9,
      adjustedExceptionCount: 1,
    });
    expect(
      review.rows.find(
        (row) => row.displayUrl === "https://amazon.beautyco.example/url-two",
      ),
    ).toMatchObject({ adSpend: 9, excludedAdSpend: 0 });
    expect(review.totals).toMatchObject({
      adSpend: 9,
      excludedAdSpend: 9,
    });
  });

  it("prefers the most specific overlapping exception, then the newest", () => {
    const review = buildMetaUrlCoverageReview({
      filters: BASE_FILTERS,
      diagnostics: [
        diagnostic({
          normalizedDestinationUrl: "https://amazon.beautyco.example/nc10",
          matchStatus: "ambiguous",
          matchedProductSlug: "belly_cream",
        }),
      ],
      exceptions: [
        exception({
          id: "older-specific",
          resolutionType: "override",
          normalizedDestinationUrl: "https://amazon.beautyco.example/nc10",
          campaignName: "EYEGEL_META_USA_20260324",
          adId: "ad_1",
          overrideProductSlug: "eye_gel",
          reason: "Older specific override.",
          createdAt: new Date("2026-06-11T12:00:00Z"),
        }),
        exception({
          id: "newer-broad",
          resolutionType: "override",
          normalizedDestinationUrl: "https://amazon.beautyco.example/nc10",
          overrideProductSlug: "neck_cream",
          reason: "Newer broad override.",
          createdAt: new Date("2026-06-12T12:00:00Z"),
        }),
        exception({
          id: "newest-specific",
          resolutionType: "override",
          normalizedDestinationUrl: "https://amazon.beautyco.example/nc10",
          campaignName: "EYEGEL_META_USA_20260324",
          adId: "ad_1",
          overrideProductSlug: "neck_cream",
          reason: "Newest specific override.",
          createdAt: new Date("2026-06-13T12:00:00Z"),
        }),
      ],
    });

    expect(review.rows[0]).toMatchObject({
      matchedProductSlugs: ["neck_cream"],
      reviewReasons: ["Override exception: Newest specific override."],
    });
    expect(review.rows[0]?.exceptions.map((item) => item.id)).toEqual([
      "newest-specific",
    ]);
  });

  it("keeps a row unresolved when an exception covers only one date for the same ad", () => {
    const review = buildMetaUrlCoverageReview({
      filters: BASE_FILTERS,
      diagnostics: [
        diagnostic({
          date: "2026-06-01",
          normalizedDestinationUrl: "https://amazon.beautyco.example/nc10",
          matchStatus: "ambiguous",
          reviewReason: "First date needs review.",
        }),
        diagnostic({
          date: "2026-06-02",
          normalizedDestinationUrl: "https://amazon.beautyco.example/nc10",
          matchStatus: "ambiguous",
          reviewReason: "Second date still needs review.",
        }),
      ],
      exceptions: [
        exception({
          resolutionType: "reviewed",
          normalizedDestinationUrl: "https://amazon.beautyco.example/nc10",
          adId: "ad_1",
          startsOn: "2026-06-01",
          endsOn: "2026-06-01",
          reason: "Only June 1 was reviewed.",
        }),
      ],
    });

    expect(review.rows[0]).toMatchObject({
      status: "needs_review",
      exceptionCount: 1,
    });
    expect(review.rows[0]?.reviewReasons).toContain(
      "Second date still needs review.",
    );
  });

  it("matches coverage search against active exception reasons", () => {
    const review = buildMetaUrlCoverageReview({
      filters: { ...BASE_FILTERS, search: "intentional nc10" },
      diagnostics: [
        diagnostic({
          normalizedDestinationUrl: "https://amazon.beautyco.example/nc10",
          matchStatus: "ambiguous",
          reviewReason: "Diagnostic reason does not contain the query.",
        }),
      ],
      exceptions: [
        exception({
          resolutionType: "reviewed",
          normalizedDestinationUrl: "https://amazon.beautyco.example/nc10",
          adId: "ad_1",
          reason: "Intentional nc10 reuse reviewed by marketing.",
        }),
      ],
    });

    expect(review.rows.map((row) => row.displayUrl)).toEqual([
      "https://amazon.beautyco.example/nc10",
    ]);
  });

  it("prefers narrower date windows before newest created time when scope specificity ties", () => {
    const review = buildMetaUrlCoverageReview({
      filters: BASE_FILTERS,
      diagnostics: [
        diagnostic({
          date: "2026-06-03",
          normalizedDestinationUrl: "https://amazon.beautyco.example/nc10",
          matchStatus: "ambiguous",
          matchedProductSlug: "belly_cream",
        }),
      ],
      exceptions: [
        exception({
          id: "newer-wide",
          resolutionType: "override",
          normalizedDestinationUrl: "https://amazon.beautyco.example/nc10",
          adId: "ad_1",
          startsOn: "2026-06-01",
          endsOn: "2026-06-10",
          overrideProductSlug: "eye_gel",
          reason: "Newer wide override.",
          createdAt: new Date("2026-06-13T12:00:00Z"),
        }),
        exception({
          id: "older-narrow",
          resolutionType: "override",
          normalizedDestinationUrl: "https://amazon.beautyco.example/nc10",
          adId: "ad_1",
          startsOn: "2026-06-03",
          endsOn: "2026-06-03",
          overrideProductSlug: "neck_cream",
          reason: "Older narrow override.",
          createdAt: new Date("2026-06-12T12:00:00Z"),
        }),
      ],
    });

    expect(review.rows[0]).toMatchObject({
      matchedProductSlugs: ["neck_cream"],
      reviewReasons: ["Override exception: Older narrow override."],
    });
    expect(review.rows[0]?.exceptions.map((item) => item.id)).toEqual([
      "older-narrow",
    ]);
  });
});

function exception(
  overrides: Partial<MetaUrlCoverageExceptionInput> = {},
): MetaUrlCoverageExceptionInput {
  return {
    id: "33333333-3333-3333-3333-333333333333",
    resolutionType: "reviewed",
    normalizedDestinationUrl: "https://amazon.beautyco.example/eg10",
    campaignName: null,
    adSetName: null,
    adId: null,
    startsOn: "2026-06-01",
    endsOn: "2026-06-10",
    overrideProductSlug: null,
    overrideCanonicalAdGroupKey: null,
    reason: "Reviewed by marketing.",
    createdByEmail: "ops@example.com",
    createdAt: new Date("2026-06-11T12:00:00Z"),
    ...overrides,
  };
}

function diagnostic(
  overrides: Partial<MetaUrlCoverageDiagnosticReviewInput> = {},
): MetaUrlCoverageDiagnosticReviewInput {
  return {
    ingestRunId: "11111111-1111-1111-1111-111111111111",
    date: "2026-06-01",
    normalizedDestinationUrl: "https://amazon.beautyco.example/eg10",
    rawDestinationUrlSample: "https://amazon.beautyco.example/eg10",
    campaignName: "EYEGEL_META_USA_20260324",
    adSetName: "TOF English",
    adId: "ad_1",
    adName: "EGTE4002",
    adSpend: "5.00",
    impressions: 100,
    clicks: 10,
    outboundClicks: 9,
    landingPageViews: 8,
    matchStatus: "ad_group_matched",
    matchedChannelSlug: "meta",
    matchedCountryCode: "USA",
    matchedProductSlug: "eye_gel",
    matchedCanonicalAdGroupKey: "EYEGEL_META_USA_20260324|TOF",
    reviewReason: "URL matched product and ad-group mappings.",
    runStartedAt: new Date("2026-06-11T12:00:00Z"),
    ...overrides,
  };
}

function diagnosticDetail(
  overrides: Partial<MetaUrlCoverageDiagnosticDetail> = {},
): MetaUrlCoverageDiagnosticDetail {
  return {
    ...diagnostic(),
    destinationUrlIndex: 0,
    destinationUrlCount: 1,
    campaignId: "campaign_1",
    adSetId: "ad_set_1",
    productMatchCandidates: [],
    adGroupMatchCandidates: [],
    ...overrides,
  };
}
