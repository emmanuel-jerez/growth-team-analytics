import { inArray } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";

import { db } from "../db";
import {
  dailyAttributionPerformance,
  destinationUrlMappings,
  ingestRuns,
  metaAdGroupUrlMappings,
  metaUrlMappingExceptions,
  metaUrlSpendCoverageDiagnostics,
} from "../db/schema";
import type {
  MetaUrlCoverageAdGroupMatchCandidate,
  MetaUrlCoverageProductMatchCandidate,
} from "../ingest/meta-url-matched-spend.types";
import { META_ADS_SOURCE } from "../ingest/meta-url-matched-spend.types";

import {
  loadMetaUrlCoverageReview,
  loadMetaUrlCoverageReviewDetail,
  searchMetaUrlCoverageDiagnosticAdIds,
} from "./coverage-review.server";

const TEST_PREFIX = "DB_TEST_COVERAGE_REVIEW";

let runIds: string[] = [];
let attributionKeys: string[] = [];
let exceptionIds: string[] = [];
let mappingIds: string[] = [];
let adGroupMappingKeys: string[] = [];

afterEach(async () => {
  if (exceptionIds.length > 0) {
    await db
      .delete(metaUrlMappingExceptions)
      .where(inArray(metaUrlMappingExceptions.id, exceptionIds));
    exceptionIds = [];
  }
  if (attributionKeys.length > 0) {
    await db
      .delete(dailyAttributionPerformance)
      .where(
        inArray(
          dailyAttributionPerformance.canonicalAdGroupKey,
          attributionKeys,
        ),
      );
    attributionKeys = [];
  }
  if (adGroupMappingKeys.length > 0) {
    await db
      .delete(metaAdGroupUrlMappings)
      .where(
        inArray(metaAdGroupUrlMappings.canonicalAdGroupKey, adGroupMappingKeys),
      );
    adGroupMappingKeys = [];
  }
  if (mappingIds.length > 0) {
    await db
      .delete(destinationUrlMappings)
      .where(inArray(destinationUrlMappings.id, mappingIds));
    mappingIds = [];
  }
  if (runIds.length > 0) {
    await db.delete(ingestRuns).where(inArray(ingestRuns.id, runIds));
    runIds = [];
  }
});

describe("loadMetaUrlCoverageReview", () => {
  it("loads persisted candidate evidence from the latest run while retaining cross-run history", async () => {
    const normalizedDestinationUrl =
      "https://amazon.beautyco.example/detail-evidence-row";
    const olderRunId = await insertRun({
      status: "succeeded",
      startedAt: new Date("2100-06-20T10:00:00Z"),
    });
    const newerRunId = await insertRun({
      status: "succeeded",
      startedAt: new Date("2100-06-20T11:00:00Z"),
    });

    await db.insert(metaUrlSpendCoverageDiagnostics).values([
      makeDiagnostic({
        ingestRunId: olderRunId,
        normalizedDestinationUrl,
        adId: `${TEST_PREFIX}-detail-old-ad`,
        matchStatus: "unmapped",
      }),
      makeDiagnostic({
        ingestRunId: newerRunId,
        normalizedDestinationUrl,
        adId: `${TEST_PREFIX}-detail-new-ad`,
        matchStatus: "ad_group_matched",
        matchedChannelSlug: "meta",
        matchedCountryCode: "USA",
        matchedProductSlug: "neck_cream",
        matchedCanonicalAdGroupKey: `${TEST_PREFIX}_META_USA_20260620|TOF`,
        productMatchCandidates: [
          {
            mappingId: "00000000-0000-4000-8000-000000000099",
            channelSlug: "meta",
            countryCode: "USA",
            productSlug: "neck_cream",
            label: "Detail evidence mapping",
          },
        ],
        adGroupMatchCandidates: [
          {
            channelSlug: "meta",
            countryCode: "USA",
            productSlug: "neck_cream",
            canonicalAdGroupKey: `${TEST_PREFIX}_META_USA_20260620|TOF`,
            campaignName: `${TEST_PREFIX} Campaign`,
            adGroupName: "TOF English",
            effectiveFrom: "2100-06-20",
            label: "Detail evidence mapping",
            uniqueUrlId: null,
          },
        ],
      }),
    ]);

    const detail = await loadMetaUrlCoverageReviewDetail({
      filters: {
        from: "2100-06-20",
        to: "2100-06-20",
        status: "all",
        search: "",
      },
      key: normalizedDestinationUrl,
    });

    expect(detail).not.toBeNull();
    expect(detail?.diagnostics).toHaveLength(1);
    expect(detail?.diagnostics[0]).toMatchObject({
      ingestRunId: newerRunId,
      adId: `${TEST_PREFIX}-detail-new-ad`,
      productMatchCandidates: [
        expect.objectContaining({ label: "Detail evidence mapping" }),
      ],
    });
    expect(detail?.runHistory).toHaveLength(2);
    expect(detail?.decisionChecklist).toContainEqual(
      expect.objectContaining({
        label: "Ad-group bucket resolved",
        passed: true,
      }),
    );
  });

  it("uses the current date for a rematch when an ad-group mapping became effective later", async () => {
    const diagnosticDate = "2100-12-30";
    const currentDate = "2100-12-31";
    const normalizedDestinationUrl =
      "https://amazon.beautyco.example/current-state-evidence-row";
    const [mapping] = await db
      .insert(destinationUrlMappings)
      .values({
        destinationUrl: normalizedDestinationUrl,
        channelSlug: "meta",
        countryCode: "USA",
        productSlug: "neck_cream",
        label: `${TEST_PREFIX} current mapping`,
        status: "active",
      })
      .returning({ id: destinationUrlMappings.id });
    if (mapping === undefined) {
      throw new Error("Expected a current-state destination mapping.");
    }
    mappingIds.push(mapping.id);

    const canonicalAdGroupKey = `${TEST_PREFIX}_CURRENT_STATE|TOF`;
    await db.insert(metaAdGroupUrlMappings).values({
      channelSlug: "meta",
      destinationUrl: normalizedDestinationUrl,
      effectiveFrom: currentDate,
      campaignName: `${TEST_PREFIX} Campaign`,
      adGroupName: "Current-state TOF",
      canonicalAdGroupKey,
      productSlug: "neck_cream",
      countryCode: "USA",
      label: `${TEST_PREFIX} current ad-group mapping`,
      uniqueUrlId: null,
    });
    adGroupMappingKeys.push(canonicalAdGroupKey);

    const runId = await insertRun({
      status: "succeeded",
      startedAt: new Date("2100-06-20T11:00:00Z"),
      date: diagnosticDate,
    });
    await db.insert(metaUrlSpendCoverageDiagnostics).values(
      makeDiagnostic({
        ingestRunId: runId,
        normalizedDestinationUrl,
        adId: `${TEST_PREFIX}-current-state-ad`,
        date: diagnosticDate,
        matchStatus: "product_only",
        matchedChannelSlug: "meta",
        matchedCountryCode: "USA",
        matchedProductSlug: "neck_cream",
        productMatchCandidates: [
          {
            mappingId: mapping.id,
            channelSlug: "meta",
            countryCode: "USA",
            productSlug: "neck_cream",
            label: `${TEST_PREFIX} current mapping`,
          },
        ],
      }),
    );

    const detail = await loadMetaUrlCoverageReviewDetail({
      filters: {
        from: diagnosticDate,
        to: diagnosticDate,
        status: "all",
        search: "",
      },
      key: normalizedDestinationUrl,
      currentDate: new Date(`${currentDate}T12:00:00Z`),
    });

    expect(detail?.currentMatch).toMatchObject({
      matchStatus: "ad_group_matched",
      matchedCanonicalAdGroupKey: canonicalAdGroupKey,
      adGroupMatchCandidates: [
        expect.objectContaining({ canonicalAdGroupKey }),
      ],
    });
  });

  it("uses every capped-detail row for historical judgement and ad lookup", async () => {
    const diagnosticDate = "2100-12-29";
    const normalizedDestinationUrl =
      "https://amazon.beautyco.example/all-ad-actions-after-cap";
    const runId = await insertRun({
      status: "succeeded",
      startedAt: new Date("2100-12-29T12:00:00Z"),
      date: diagnosticDate,
    });
    const adIds = Array.from(
      { length: 501 },
      (_, index): string =>
        `${TEST_PREFIX}-all-actions-${String(index).padStart(3, "0")}`,
    );
    const searchedAdId = adIds[500];
    if (searchedAdId === undefined) {
      throw new Error("Expected an ad ID beyond the visible evidence cap.");
    }

    await db.insert(metaUrlSpendCoverageDiagnostics).values(
      adIds.map((adId, index) =>
        makeDiagnostic({
          ingestRunId: runId,
          normalizedDestinationUrl,
          adId,
          date: diagnosticDate,
          matchStatus: index === 500 ? "unmapped" : "product_only",
          matchedChannelSlug: index === 500 ? null : "meta",
          matchedCountryCode: index === 500 ? null : "USA",
          matchedProductSlug: index === 500 ? null : "neck_cream",
          productMatchCandidates:
            index === 500
              ? []
              : [
                  {
                    mappingId: "00000000-0000-4000-8000-000000000501",
                    channelSlug: "meta",
                    countryCode: "USA",
                    productSlug: "neck_cream",
                    label: "Complete historical candidate",
                  },
                ],
        }),
      ),
    );

    const detail = await loadMetaUrlCoverageReviewDetail(
      {
        filters: {
          from: diagnosticDate,
          to: diagnosticDate,
          status: "all",
          search: "",
        },
        key: normalizedDestinationUrl,
      },
      db,
      500,
    );

    expect(detail?.diagnostics).toHaveLength(500);
    expect(detail?.isDiagnosticLimitReached).toBe(true);
    expect(detail?.isHistoricalSummaryTruncated).toBe(false);
    expect(detail?.adIdCount).toBe(501);
    expect(detail?.row.status).toBe("unmapped");
    expect(detail?.historicalMatchStatuses).toEqual([
      "product_only",
      "unmapped",
    ]);
    expect(detail?.decisionChecklist).toContainEqual(
      expect.objectContaining({
        label: "Product bucket matched",
        passed: false,
        detail:
          "500 of 501 persisted diagnostic rows had a product mapping at ingest time.",
      }),
    );

    const summaryCappedDetail = await loadMetaUrlCoverageReviewDetail(
      {
        filters: {
          from: diagnosticDate,
          to: diagnosticDate,
          status: "all",
          search: "",
        },
        key: normalizedDestinationUrl,
      },
      db,
      1,
      2,
    );

    expect(summaryCappedDetail?.isHistoricalSummaryTruncated).toBe(true);
    expect(summaryCappedDetail?.adIdCount).toBe(501);
    expect(summaryCappedDetail?.diagnostics).toHaveLength(1);

    const searchResult = await searchMetaUrlCoverageDiagnosticAdIds(
      {
        from: diagnosticDate,
        to: diagnosticDate,
        status: "all",
        search: "",
      },
      normalizedDestinationUrl,
      searchedAdId,
      db,
    );

    expect(searchResult).toEqual({
      adIds: [searchedAdId],
      isTruncated: false,
    });

    const broadSearchResult = await searchMetaUrlCoverageDiagnosticAdIds(
      {
        from: diagnosticDate,
        to: diagnosticDate,
        status: "all",
        search: "",
      },
      normalizedDestinationUrl,
      `${TEST_PREFIX}-all-actions`,
      db,
    );

    expect(broadSearchResult.adIds).toHaveLength(50);
    expect(broadSearchResult.isTruncated).toBe(true);
  });

  it("uses the latest succeeded Meta ingest run for each diagnostic date", async () => {
    const olderRunId = await insertRun({
      status: "succeeded",
      startedAt: new Date("2100-06-20T12:00:00Z"),
    });
    const newerRunId = await insertRun({
      status: "succeeded",
      startedAt: new Date("2100-06-20T13:00:00Z"),
    });
    const failedRunId = await insertRun({
      status: "failed",
      startedAt: new Date("2100-06-20T14:00:00Z"),
    });

    await db.insert(metaUrlSpendCoverageDiagnostics).values([
      makeDiagnostic({
        ingestRunId: olderRunId,
        normalizedDestinationUrl: "https://amazon.beautyco.example/older-run",
        adId: `${TEST_PREFIX}-older-ad`,
      }),
      makeDiagnostic({
        ingestRunId: newerRunId,
        normalizedDestinationUrl: "https://amazon.beautyco.example/newer-run",
        adId: `${TEST_PREFIX}-newer-ad`,
      }),
      makeDiagnostic({
        ingestRunId: failedRunId,
        normalizedDestinationUrl: "https://amazon.beautyco.example/failed-run",
        adId: `${TEST_PREFIX}-failed-ad`,
      }),
    ]);

    const review = await loadMetaUrlCoverageReview({
      from: "2100-06-20",
      to: "2100-06-20",
      status: "all",
      search: "",
    });

    expect(review.rows.map((row) => row.displayUrl)).toEqual([
      "https://amazon.beautyco.example/newer-run",
    ]);
    expect(review.latestRunStartedAt).toBe("2100-06-20T13:00:00.000Z");
  });

  it("uses ingest run id as a deterministic tie-breaker for same-started runs", async () => {
    const lowerRunId = "00000000-0000-0000-0000-000000000001";
    const higherRunId = "00000000-0000-0000-0000-000000000002";
    await insertRun({
      id: lowerRunId,
      status: "succeeded",
      startedAt: new Date("2100-06-20T15:00:00Z"),
    });
    await insertRun({
      id: higherRunId,
      status: "succeeded",
      startedAt: new Date("2100-06-20T15:00:00Z"),
    });

    await db.insert(metaUrlSpendCoverageDiagnostics).values([
      makeDiagnostic({
        ingestRunId: lowerRunId,
        normalizedDestinationUrl: "https://amazon.beautyco.example/lower-id-run",
        adId: `${TEST_PREFIX}-lower-id-ad`,
      }),
      makeDiagnostic({
        ingestRunId: higherRunId,
        normalizedDestinationUrl: "https://amazon.beautyco.example/higher-id-run",
        adId: `${TEST_PREFIX}-higher-id-ad`,
      }),
    ]);

    const review = await loadMetaUrlCoverageReview({
      from: "2100-06-20",
      to: "2100-06-20",
      status: "all",
      search: "",
    });

    expect(review.rows.map((row) => row.displayUrl)).toEqual([
      "https://amazon.beautyco.example/higher-id-run",
    ]);
  });

  it("applies search before the diagnostic row cap", async () => {
    const runId = await insertRun({
      status: "succeeded",
      startedAt: new Date("2100-06-20T16:00:00Z"),
    });

    await db.insert(metaUrlSpendCoverageDiagnostics).values([
      makeDiagnostic({
        ingestRunId: runId,
        normalizedDestinationUrl: "https://amazon.beautyco.example/aaa-first-row",
        adId: `${TEST_PREFIX}-first-ad`,
      }),
      makeDiagnostic({
        ingestRunId: runId,
        normalizedDestinationUrl: "https://amazon.beautyco.example/zzz-target-row",
        adId: `${TEST_PREFIX}-target-ad`,
      }),
    ]);

    const review = await loadMetaUrlCoverageReview(
      {
        from: "2100-06-20",
        to: "2100-06-20",
        status: "all",
        search: "zzz-target",
      },
      db,
      1,
    );

    expect(review.rows.map((row) => row.displayUrl)).toEqual([
      "https://amazon.beautyco.example/zzz-target-row",
    ]);
    expect(review.isDiagnosticLimitReached).toBe(false);
  });

  it("does not report missing diagnostics when filters match no rows in a populated window", async () => {
    const runId = await insertRun({
      status: "succeeded",
      startedAt: new Date("2100-06-20T16:30:00Z"),
    });

    await db.insert(metaUrlSpendCoverageDiagnostics).values([
      makeDiagnostic({
        ingestRunId: runId,
        normalizedDestinationUrl:
          "https://amazon.beautyco.example/filter-empty-window",
        adId: `${TEST_PREFIX}-filter-empty-ad`,
      }),
    ]);

    const review = await loadMetaUrlCoverageReview({
      from: "2100-06-20",
      to: "2100-06-20",
      status: "all",
      search: "not-present",
    });

    expect(review.rows).toHaveLength(0);
    expect(review.hasDiagnostics).toBe(true);
    expect(review.coverageAlert).toEqual({
      status: "clear",
      warnings: [],
      totalWarningCount: 0,
    });
  });

  it("discloses truncation when post-exception status filtering hits the diagnostic row cap", async () => {
    const runId = await insertRun({
      status: "succeeded",
      startedAt: new Date("2100-06-20T17:00:00Z"),
    });

    await db.insert(metaUrlSpendCoverageDiagnostics).values([
      makeDiagnostic({
        ingestRunId: runId,
        normalizedDestinationUrl: "https://amazon.beautyco.example/aaa-mapped-row",
        adId: `${TEST_PREFIX}-mapped-ad`,
        matchStatus: "ad_group_matched",
        matchedCanonicalAdGroupKey: `${TEST_PREFIX}|TOF`,
      }),
      makeDiagnostic({
        ingestRunId: runId,
        normalizedDestinationUrl: "https://amazon.beautyco.example/zzz-unmapped-row",
        adId: `${TEST_PREFIX}-unmapped-ad`,
        matchStatus: "unmapped",
      }),
    ]);

    const review = await loadMetaUrlCoverageReview(
      {
        from: "2100-06-20",
        to: "2100-06-20",
        status: "unmapped",
        search: "",
      },
      db,
      1,
    );

    expect(review.rows.length).toBeLessThanOrEqual(1);
    expect(review.isDiagnosticLimitReached).toBe(true);
  });

  it("discloses truncation when aggregate status filtering hits the diagnostic row cap", async () => {
    const runId = await insertRun({
      status: "succeeded",
      startedAt: new Date("2100-06-20T18:00:00Z"),
    });

    await db.insert(metaUrlSpendCoverageDiagnostics).values([
      makeDiagnostic({
        ingestRunId: runId,
        normalizedDestinationUrl: "https://amazon.beautyco.example/aaa-mixed-row",
        adId: `${TEST_PREFIX}-mixed-mapped-ad`,
        matchStatus: "ad_group_matched",
        matchedCanonicalAdGroupKey: `${TEST_PREFIX}|TOF`,
      }),
      makeDiagnostic({
        ingestRunId: runId,
        normalizedDestinationUrl: "https://amazon.beautyco.example/aaa-mixed-row",
        adId: `${TEST_PREFIX}-mixed-review-ad`,
        matchStatus: "ambiguous",
      }),
      makeDiagnostic({
        ingestRunId: runId,
        normalizedDestinationUrl: "https://amazon.beautyco.example/zzz-mapped-row",
        adId: `${TEST_PREFIX}-target-mapped-ad`,
        matchStatus: "ad_group_matched",
        matchedCanonicalAdGroupKey: `${TEST_PREFIX}|MOF`,
      }),
    ]);

    const review = await loadMetaUrlCoverageReview(
      {
        from: "2100-06-20",
        to: "2100-06-20",
        status: "mapped",
        search: "",
      },
      db,
      1,
    );

    expect(review.rows.length).toBeLessThanOrEqual(1);
    expect(review.isDiagnosticLimitReached).toBe(true);
  });

  it("applies active exceptions before final status filtering", async () => {
    const runId = await insertRun({
      status: "succeeded",
      startedAt: new Date("2100-06-20T18:30:00Z"),
    });
    const normalizedDestinationUrl =
      "https://amazon.beautyco.example/exception-mapped-row";

    await db.insert(metaUrlSpendCoverageDiagnostics).values(
      makeDiagnostic({
        ingestRunId: runId,
        normalizedDestinationUrl,
        adId: `${TEST_PREFIX}-exception-mapped-ad`,
        matchStatus: "ambiguous",
        matchedProductSlug: "neck_cream",
      }),
    );
    await insertException({
      resolutionType: "reviewed",
      normalizedDestinationUrl,
      adId: `${TEST_PREFIX}-exception-mapped-ad`,
      reason: "Campaign/url mismatch reviewed by marketing.",
    });

    const review = await loadMetaUrlCoverageReview({
      from: "2100-06-20",
      to: "2100-06-20",
      status: "mapped",
      search: "exception-mapped-row",
    });

    expect(review.rows.map((row) => row.displayUrl)).toEqual([
      normalizedDestinationUrl,
    ]);
    expect(review.rows[0]).toMatchObject({
      status: "mapped",
      exceptionCount: 1,
    });
  });

  it("ignores archived exceptions when building coverage rows", async () => {
    const runId = await insertRun({
      status: "succeeded",
      startedAt: new Date("2100-06-20T18:45:00Z"),
    });
    const normalizedDestinationUrl =
      "https://amazon.beautyco.example/archived-exception-row";

    await db.insert(metaUrlSpendCoverageDiagnostics).values(
      makeDiagnostic({
        ingestRunId: runId,
        normalizedDestinationUrl,
        adId: `${TEST_PREFIX}-archived-exception-ad`,
        matchStatus: "ambiguous",
        matchedProductSlug: "neck_cream",
      }),
    );
    await insertException({
      status: "archived",
      resolutionType: "reviewed",
      normalizedDestinationUrl,
      adId: `${TEST_PREFIX}-archived-exception-ad`,
      reason: "Archived review should not affect coverage.",
    });

    const review = await loadMetaUrlCoverageReview({
      from: "2100-06-20",
      to: "2100-06-20",
      status: "mapped",
      search: "archived-exception-row",
    });

    expect(review.rows).toHaveLength(0);
  });

  it("loads rows when search matches an active exception reason", async () => {
    const runId = await insertRun({
      status: "succeeded",
      startedAt: new Date("2100-06-20T18:50:00Z"),
    });
    const normalizedDestinationUrl =
      "https://amazon.beautyco.example/exception-reason-search-row";

    await db.insert(metaUrlSpendCoverageDiagnostics).values(
      makeDiagnostic({
        ingestRunId: runId,
        normalizedDestinationUrl,
        adId: `${TEST_PREFIX}-exception-search-ad`,
        matchStatus: "ambiguous",
        reviewReason: "Diagnostic text does not contain the search phrase.",
      }),
    );
    await insertException({
      resolutionType: "reviewed",
      normalizedDestinationUrl,
      adId: `${TEST_PREFIX}-exception-search-ad`,
      reason: "Intentional nc10 reuse reviewed by marketing.",
    });

    const review = await loadMetaUrlCoverageReview({
      from: "2100-06-20",
      to: "2100-06-20",
      status: "all",
      search: "intentional nc10",
    });

    expect(review.rows.map((row) => row.displayUrl)).toEqual([
      normalizedDestinationUrl,
    ]);
    expect(review.rows[0]?.reviewReasons).toEqual([
      "Reviewed exception: Intentional nc10 reuse reviewed by marketing.",
    ]);
  });

  it("treats search wildcard characters literally before the diagnostic row cap", async () => {
    const runId = await insertRun({
      status: "succeeded",
      startedAt: new Date("2100-06-20T19:00:00Z"),
    });

    await db.insert(metaUrlSpendCoverageDiagnostics).values([
      makeDiagnostic({
        ingestRunId: runId,
        normalizedDestinationUrl: "https://amazon.beautyco.example/aaa-metaXliteral",
        adId: `${TEST_PREFIX}-wildcard-false-match-ad`,
      }),
      makeDiagnostic({
        ingestRunId: runId,
        normalizedDestinationUrl: "https://amazon.beautyco.example/zzz-meta_literal",
        adId: `${TEST_PREFIX}-wildcard-target-ad`,
      }),
    ]);

    const review = await loadMetaUrlCoverageReview(
      {
        from: "2100-06-20",
        to: "2100-06-20",
        status: "all",
        search: "meta_literal",
      },
      db,
      1,
    );

    expect(review.rows.map((row) => row.displayUrl)).toEqual([
      "https://amazon.beautyco.example/zzz-meta_literal",
    ]);
    expect(review.isDiagnosticLimitReached).toBe(false);
  });

  it("uses Attribution revenue to derive stale-key review status", async () => {
    const runId = await insertRun({
      status: "succeeded",
      startedAt: new Date("2100-06-20T20:00:00Z"),
    });
    const staleKey = `${TEST_PREFIX}_OLD_META_USA_20260203|TOF_ENGLISH_5_REASONS`;
    const activeKey = `${TEST_PREFIX}_NEW_META_USA_20260324|TOF_ENGLISH_5_REASONS`;

    await deleteAttributionRows([staleKey, activeKey]);
    attributionKeys.push(staleKey, activeKey);

    await db.insert(dailyAttributionPerformance).values({
      date: "2100-06-20",
      campaignId: `${TEST_PREFIX}-active-campaign`,
      adGroupId: `${TEST_PREFIX}-active-ad-group`,
      canonicalAdGroupKey: activeKey,
      publisher: "Meta",
      campaignName: `${TEST_PREFIX} Active Campaign`,
      adGroupName: "TOF English 5 Reasons",
      channelSlug: "meta",
      countryCode: "USA",
      productSlug: "neck_cream",
      clickThroughs: 5,
      detailPageViews: 4,
      addToCarts: 3,
      purchases: 2,
      unitsSold: 2,
      attributedSales: "100.00",
      totalAttributedSales: "100.00",
      brbBonusAmount: "10.00",
    });

    await db.insert(metaUrlSpendCoverageDiagnostics).values(
      makeDiagnostic({
        ingestRunId: runId,
        normalizedDestinationUrl: "https://amazon.beautyco.example/stale-key",
        adId: `${TEST_PREFIX}-stale-key-ad`,
        matchStatus: "ad_group_matched",
        matchedChannelSlug: "meta",
        matchedCountryCode: "USA",
        matchedProductSlug: "neck_cream",
        matchedCanonicalAdGroupKey: staleKey,
      }),
    );

    const review = await loadMetaUrlCoverageReview({
      from: "2100-06-20",
      to: "2100-06-20",
      status: "needs_review",
      search: "",
    });

    expect(review.rows.map((row) => row.displayUrl)).toEqual([
      "https://amazon.beautyco.example/stale-key",
    ]);
    expect(review.rows[0]?.reviewReasons).toContain(
      `Mapped ad-group key has no Attribution revenue in this window, while ${activeKey} has revenue for the same product and ad-group label. Review whether the URL mapping points to a stale campaign key.`,
    );
  });

  it("does not mark a mapped key stale when that key has Attribution revenue", async () => {
    const runId = await insertRun({
      status: "succeeded",
      startedAt: new Date("2100-06-20T21:00:00Z"),
    });
    const activeKey = `${TEST_PREFIX}_CURRENT_META_USA_20260324|TOF_ENGLISH_5 REASONS WHY`;

    await deleteAttributionRows([activeKey]);
    attributionKeys.push(activeKey);

    await db.insert(dailyAttributionPerformance).values({
      date: "2100-06-20",
      campaignId: `${TEST_PREFIX}-current-campaign`,
      adGroupId: `${TEST_PREFIX}-current-ad-group`,
      canonicalAdGroupKey: activeKey,
      publisher: "Meta",
      campaignName: `${TEST_PREFIX} Current Campaign`,
      adGroupName: "TOF English 5 Reasons Why",
      channelSlug: "meta",
      countryCode: "USA",
      productSlug: "neck_cream",
      clickThroughs: 5,
      detailPageViews: 4,
      addToCarts: 3,
      purchases: 2,
      unitsSold: 2,
      attributedSales: "100.00",
      totalAttributedSales: "100.00",
      brbBonusAmount: "10.00",
    });

    await db.insert(metaUrlSpendCoverageDiagnostics).values(
      makeDiagnostic({
        ingestRunId: runId,
        normalizedDestinationUrl: "https://amazon.beautyco.example/current-key",
        adId: `${TEST_PREFIX}-current-key-ad`,
        matchStatus: "ad_group_matched",
        matchedChannelSlug: "meta",
        matchedCountryCode: "USA",
        matchedProductSlug: "neck_cream",
        matchedCanonicalAdGroupKey: activeKey,
      }),
    );

    const review = await loadMetaUrlCoverageReview({
      from: "2100-06-20",
      to: "2100-06-20",
      status: "needs_review",
      search: "current-key",
    });

    expect(review.rows).toHaveLength(0);
  });

  it("discloses truncation when derived status filters hit the diagnostic cap", async () => {
    const runId = await insertRun({
      status: "succeeded",
      startedAt: new Date("2100-06-20T22:00:00Z"),
    });
    const staleKey = `${TEST_PREFIX}_TRUNCATED_OLD_META_USA_20260203|TOF_ENGLISH`;
    const activeKey = `${TEST_PREFIX}_TRUNCATED_NEW_META_USA_20260324|TOF_ENGLISH`;

    await deleteAttributionRows([staleKey, activeKey]);
    attributionKeys.push(staleKey, activeKey);

    await db.insert(dailyAttributionPerformance).values({
      date: "2100-06-20",
      campaignId: `${TEST_PREFIX}-truncated-active-campaign`,
      adGroupId: `${TEST_PREFIX}-truncated-active-ad-group`,
      canonicalAdGroupKey: activeKey,
      publisher: "Meta",
      campaignName: `${TEST_PREFIX} Truncated Active Campaign`,
      adGroupName: "TOF English",
      channelSlug: "meta",
      countryCode: "USA",
      productSlug: "neck_cream",
      clickThroughs: 5,
      detailPageViews: 4,
      addToCarts: 3,
      purchases: 2,
      unitsSold: 2,
      attributedSales: "100.00",
      totalAttributedSales: "100.00",
      brbBonusAmount: "10.00",
    });

    await db.insert(metaUrlSpendCoverageDiagnostics).values([
      makeDiagnostic({
        ingestRunId: runId,
        normalizedDestinationUrl: "https://amazon.beautyco.example/aaa-cap-filler",
        adId: `${TEST_PREFIX}-cap-filler-ad`,
        matchStatus: "ad_group_matched",
        matchedChannelSlug: "meta",
        matchedCountryCode: "USA",
        matchedProductSlug: "neck_cream",
        matchedCanonicalAdGroupKey: activeKey,
      }),
      makeDiagnostic({
        ingestRunId: runId,
        normalizedDestinationUrl: "https://amazon.beautyco.example/zzz-cap-stale",
        adId: `${TEST_PREFIX}-cap-stale-ad`,
        matchStatus: "ad_group_matched",
        matchedChannelSlug: "meta",
        matchedCountryCode: "USA",
        matchedProductSlug: "neck_cream",
        matchedCanonicalAdGroupKey: staleKey,
      }),
    ]);

    const review = await loadMetaUrlCoverageReview(
      {
        from: "2100-06-20",
        to: "2100-06-20",
        status: "needs_review",
        search: "cap-",
      },
      db,
      1,
    );

    expect(review.rows).toHaveLength(0);
    expect(review.isDiagnosticLimitReached).toBe(true);
    expect(review.isTruncated).toBe(true);
  });

  it("enforces exception constraint boundaries in the database", async () => {
    await expect(
      db.insert(metaUrlMappingExceptions).values({
        resolutionType: "exclude",
        normalizedDestinationUrl: "https://amazon.beautyco.example/constraint-test",
        startsOn: "2100-06-20",
        endsOn: "2100-06-20",
        overrideCanonicalAdGroupKey: `${TEST_PREFIX}|TOF`,
        reason: "Invalid exclusion with override target.",
        createdByClerkUserId: "user_test",
        updatedByClerkUserId: "user_test",
      }),
    ).rejects.toThrow();

    await expect(
      db.insert(metaUrlMappingExceptions).values({
        resolutionType: "override",
        normalizedDestinationUrl: "https://amazon.beautyco.example/constraint-test",
        startsOn: "2100-06-20",
        endsOn: "2100-06-20",
        overrideCanonicalAdGroupKey: `${TEST_PREFIX}|TOF`,
        reason: "Invalid override without product target.",
        createdByClerkUserId: "user_test",
        updatedByClerkUserId: "user_test",
      }),
    ).rejects.toThrow();

    const inserted = await db
      .insert(metaUrlMappingExceptions)
      .values({
        resolutionType: "reviewed",
        normalizedDestinationUrl: "https://amazon.beautyco.example/constraint-test",
        startsOn: "2100-06-20",
        endsOn: "2100-06-20",
        reason: "Reviewed valid exception.",
        createdByClerkUserId: "user_test",
        updatedByClerkUserId: "user_test",
      })
      .returning({ id: metaUrlMappingExceptions.id });
    const row = inserted[0];
    if (row === undefined) {
      throw new Error("Expected exception insert to return an id.");
    }
    exceptionIds.push(row.id);
  });
});

async function insertRun(input: {
  id?: string;
  status: "succeeded" | "failed";
  startedAt: Date;
  date?: string;
}): Promise<string> {
  const date = input.date ?? "2100-06-20";
  const inserted = await db
    .insert(ingestRuns)
    .values({
      id: input.id,
      source: META_ADS_SOURCE,
      windowStart: date,
      windowEnd: date,
      startedAt: input.startedAt,
      finishedAt: input.startedAt,
      status: input.status,
    })
    .returning({ id: ingestRuns.id });
  const row = inserted[0];
  if (row === undefined) {
    throw new Error("Expected ingest run insert to return an id.");
  }
  runIds.push(row.id);
  return row.id;
}

function makeDiagnostic(input: {
  ingestRunId: string;
  normalizedDestinationUrl: string;
  adId: string;
  date?: string;
  matchStatus?:
    "matched" | "unmapped" | "ambiguous" | "product_only" | "ad_group_matched";
  matchedChannelSlug?: string | null;
  matchedCountryCode?: string | null;
  matchedProductSlug?: string | null;
  matchedCanonicalAdGroupKey?: string | null;
  productMatchCandidates?: MetaUrlCoverageProductMatchCandidate[];
  adGroupMatchCandidates?: MetaUrlCoverageAdGroupMatchCandidate[];
  reviewReason?: string;
}): typeof metaUrlSpendCoverageDiagnostics.$inferInsert {
  return {
    ingestRunId: input.ingestRunId,
    date: input.date ?? "2100-06-20",
    normalizedDestinationUrl: input.normalizedDestinationUrl,
    rawDestinationUrlSample: `${input.normalizedDestinationUrl}?utm_source=meta`,
    destinationUrlIndex: 0,
    destinationUrlCount: 1,
    campaignId: `${TEST_PREFIX}-campaign`,
    campaignName: `${TEST_PREFIX} Campaign`,
    adSetId: `${TEST_PREFIX}-ad-set`,
    adSetName: `${TEST_PREFIX} Ad Set`,
    adId: input.adId,
    adName: `${TEST_PREFIX} Ad`,
    adSpend: "12.00",
    impressions: 120,
    clicks: 12,
    outboundClicks: 10,
    landingPageViews: 8,
    matchStatus: input.matchStatus ?? "unmapped",
    matchedChannelSlug: input.matchedChannelSlug ?? null,
    matchedCountryCode: input.matchedCountryCode ?? null,
    matchedProductSlug: input.matchedProductSlug ?? null,
    matchedCanonicalAdGroupKey: input.matchedCanonicalAdGroupKey ?? null,
    productMatchCandidates: input.productMatchCandidates ?? [],
    adGroupMatchCandidates: input.adGroupMatchCandidates ?? [],
    reviewReason:
      input.reviewReason ??
      "Destination URL has spend but no active product mapping.",
  };
}

async function deleteAttributionRows(
  canonicalAdGroupKeys: readonly string[],
): Promise<void> {
  await db
    .delete(dailyAttributionPerformance)
    .where(
      inArray(dailyAttributionPerformance.canonicalAdGroupKey, [
        ...canonicalAdGroupKeys,
      ]),
    );
}

async function insertException(input: {
  status?: "active" | "archived";
  resolutionType: "reviewed" | "override" | "exclude";
  normalizedDestinationUrl: string;
  adId: string;
  reason: string;
}): Promise<void> {
  const status = input.status ?? "active";
  const inserted = await db
    .insert(metaUrlMappingExceptions)
    .values({
      status,
      resolutionType: input.resolutionType,
      normalizedDestinationUrl: input.normalizedDestinationUrl,
      adId: input.adId,
      startsOn: "2100-06-20",
      endsOn: "2100-06-20",
      reason: input.reason,
      createdByClerkUserId: "user_test",
      updatedByClerkUserId: "user_test",
      archivedByClerkUserId: status === "archived" ? "user_test" : null,
      archivedAt:
        status === "archived" ? new Date("2100-06-21T00:00:00Z") : null,
    })
    .returning({ id: metaUrlMappingExceptions.id });
  const row = inserted[0];
  if (row === undefined) {
    throw new Error("Expected exception insert to return an id.");
  }
  exceptionIds.push(row.id);
}
