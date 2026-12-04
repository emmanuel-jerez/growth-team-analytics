import type {
  DestinationUrlMapping,
  MetaAdGroupUrlMapping,
} from "../db/db.types";
import { extractMetaCreativeDestinationUrls } from "./meta-creative-url.server";
import type { MetaCreativeUrlCandidate } from "./meta-creative-url.types";
import type {
  MetaAdCreative,
  MetaAdInsightsRow,
} from "./meta-marketing-client.types";
import type {
  FetchMetaAdCreatives,
  MetaAdGroupSpendPerformanceRow,
  MetaSpendIngestStats,
  MetaSpendPerformanceRow,
  MetaStaleAdGroupCleanupRow,
  MetaUrlCoverageAdGroupMatchCandidate,
  MetaUrlCoverageCurrentMatch,
  MetaUrlCoverageDiagnosticRow,
  MetaUrlCoverageMatchStatus,
  MetaUrlCoverageProductMatchCandidate,
} from "./meta-url-matched-spend.types";

interface MatchedBucket {
  mappingId: string;
  channelSlug: string;
  countryCode: string;
  productSlug: string;
  label: string;
}

interface MatchedAdGroup {
  channelSlug: string;
  countryCode: string;
  productSlug: string;
  canonicalAdGroupKey: string;
  campaignName: string;
  adGroupName: string;
  effectiveFrom: string;
  label: string | null;
  uniqueUrlId: string | null;
}

interface AggregatedRow {
  date: string;
  channelSlug: string;
  countryCode: string;
  productSlug: string;
  spendCents: number;
  impressions: number;
  clicks: number;
}

interface AggregatedAdGroupRow {
  date: string;
  channelSlug: string;
  canonicalAdGroupKey: string;
  spendCents: number;
  impressions: number;
  clicks: number;
}

interface ParsedAdMetrics {
  spendCents: number;
  impressions: number;
  clicks: number;
  outboundClicks: number | null;
  landingPageViews: number | null;
}

interface PerformanceAdRow {
  adRow: MetaAdInsightsRow;
  metrics: ParsedAdMetrics;
  adRowDestinationCandidates: MetaCreativeUrlCandidate[];
  isSpendBearing: boolean;
}

interface DestinationCandidateMatch {
  destinationCandidate: MetaCreativeUrlCandidate;
  matchedBucket: MatchedBucket | null;
  matchedAdGroups: MatchedAdGroup[];
  effectiveAdGroupMappings: MetaAdGroupUrlMapping[];
}

export interface TransformMetaUrlMatchedSpendInput {
  adRows: readonly MetaAdInsightsRow[];
  mappings: readonly DestinationUrlMapping[];
  adGroupMappings: readonly MetaAdGroupUrlMapping[];
  fetchAdCreatives: FetchMetaAdCreatives;
  logger: Pick<Console, "warn">;
}

export interface TransformMetaUrlMatchedSpendResult {
  rows: MetaSpendPerformanceRow[];
  adGroupRows: MetaAdGroupSpendPerformanceRow[];
  staleAdGroupCleanupRows: MetaStaleAdGroupCleanupRow[];
  coverageDiagnostics: MetaUrlCoverageDiagnosticRow[];
  stats: MetaSpendIngestStats;
}

const CREATIVE_FALLBACK_CONCURRENCY = 4;
const NO_DESTINATION_URL_REASON =
  "No destination URL was found on the Meta ad row or creative fallback.";
const UNMAPPED_PRODUCT_REASON =
  "Destination URL has spend but no active product mapping.";
const AMBIGUOUS_PRODUCT_REASON =
  "Destination URL candidates matched multiple product buckets.";
const PRODUCT_ONLY_REASON =
  "Product mapping exists, but no effective ad-group mapping was found for the ad date.";
const AMBIGUOUS_AD_GROUP_REASON =
  "Product mapping exists, but URL candidates matched multiple ad-group buckets.";
const AD_GROUP_MATCHED_REASON =
  "Destination URL has active product and ad-group mappings.";

export async function transformMetaUrlMatchedSpend(
  input: TransformMetaUrlMatchedSpendInput,
): Promise<TransformMetaUrlMatchedSpendResult> {
  const mappingIndex = buildMappingIndex(input.mappings);
  const adGroupMappingIndex = buildAdGroupMappingIndex(input.adGroupMappings);
  const aggregate = new Map<string, AggregatedRow>();
  const adGroupAggregate = new Map<string, AggregatedAdGroupRow>();
  const staleAdGroupCleanupAggregate = new Map<
    string,
    MetaStaleAdGroupCleanupRow
  >();
  const coverageDiagnostics: MetaUrlCoverageDiagnosticRow[] = [];
  const stats: MetaSpendIngestStats = {
    adsRead: input.adRows.length,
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
  };

  const performanceRows: PerformanceAdRow[] = [];
  const adIdsNeedingCreativeFallback = new Set<string>();

  for (const adRow of input.adRows) {
    const metrics = parseAdMetrics(adRow);
    if (metrics.spendCents < 0) continue;
    const isSpendBearing = metrics.spendCents > 0;
    if (isSpendBearing) stats.spendBearingAds += 1;

    const adRowDestinationCandidates =
      extractMetaCreativeDestinationUrls(adRow);
    if (adRowDestinationCandidates.length === 0) {
      adIdsNeedingCreativeFallback.add(adRow.ad_id);
    }
    performanceRows.push({
      adRow,
      metrics,
      adRowDestinationCandidates,
      isSpendBearing,
    });
  }

  const creativeFallbacks = await fetchCreativeFallbacks({
    adIds: [...adIdsNeedingCreativeFallback],
    fetchAdCreatives: input.fetchAdCreatives,
    concurrency: CREATIVE_FALLBACK_CONCURRENCY,
  });

  for (const performanceRow of performanceRows) {
    const { adRow, metrics, isSpendBearing } = performanceRow;
    const destinationCandidates = chooseDestinationCandidates(
      performanceRow,
      creativeFallbacks.get(adRow.ad_id) ?? [],
    );
    const destinationCandidateMatches = matchDestinationCandidates(
      destinationCandidates,
      mappingIndex,
      adGroupMappingIndex,
      adRow.date_start,
    );
    const matchedBuckets = collectMatchedBuckets(destinationCandidateMatches);
    const matchedAdGroups = collectMatchedAdGroups(destinationCandidateMatches);
    if (matchedBuckets.length === 0) {
      if (isSpendBearing) {
        stats.unmappedSpendBearingAds += 1;
        coverageDiagnostics.push(
          ...buildCoverageDiagnostics({
            adRow,
            metrics,
            destinationCandidateMatches,
            matchedBuckets,
            matchedAdGroups,
          }),
        );
        input.logger.warn(
          `[meta-url-spend-ingest] skipped unmapped spend ad_id=${adRow.ad_id} campaign_id=${adRow.campaign_id} date=${adRow.date_start} spend=${adRow.spend}`,
        );
      }
      continue;
    }
    if (matchedBuckets.length > 1) {
      if (isSpendBearing) {
        stats.ambiguousSpendBearingAds += 1;
        coverageDiagnostics.push(
          ...buildCoverageDiagnostics({
            adRow,
            metrics,
            destinationCandidateMatches,
            matchedBuckets,
            matchedAdGroups,
          }),
        );
        input.logger.warn(
          `[meta-url-spend-ingest] skipped ambiguous spend ad_id=${adRow.ad_id} campaign_id=${adRow.campaign_id} date=${adRow.date_start} matchedBuckets=${matchedBuckets.length}`,
        );
      }
      continue;
    }

    const bucket = matchedBuckets[0];
    if (bucket === undefined) {
      throw new Error("Internal error: matched bucket disappeared.");
    }
    if (isSpendBearing) stats.matchedAds += 1;
    addToAggregate(aggregate, adRow, bucket, metrics);

    // A URL-mapped zero-spend product row attests to a covered $0 day for the
    // reconciliation. It is not a spend-bearing diagnostic or an ad-group
    // performance fact, both of which remain scoped to actual spend.
    if (!isSpendBearing) continue;

    if (matchedAdGroups.length === 0) {
      stats.adGroupUnmappedSpendBearingAds += 1;
      coverageDiagnostics.push(
        ...buildCoverageDiagnostics({
          adRow,
          metrics,
          destinationCandidateMatches,
          matchedBuckets,
          matchedAdGroups,
        }),
      );
      input.logger.warn(
        `[meta-url-spend-ingest] skipped unmapped ad-group spend ad_id=${adRow.ad_id} campaign_id=${adRow.campaign_id} date=${adRow.date_start} spend=${adRow.spend}`,
      );
      continue;
    }
    if (matchedAdGroups.length > 1) {
      stats.adGroupAmbiguousSpendBearingAds += 1;
      coverageDiagnostics.push(
        ...buildCoverageDiagnostics({
          adRow,
          metrics,
          destinationCandidateMatches,
          matchedBuckets,
          matchedAdGroups,
        }),
      );
      input.logger.warn(
        `[meta-url-spend-ingest] skipped ambiguous ad-group spend ad_id=${adRow.ad_id} campaign_id=${adRow.campaign_id} date=${adRow.date_start} matchedAdGroups=${matchedAdGroups.length}`,
      );
      continue;
    }
    const adGroup = matchedAdGroups[0];
    if (adGroup === undefined) {
      throw new Error("Internal error: matched ad group disappeared.");
    }
    stats.adGroupMatchedAds += 1;
    addToAdGroupAggregate(adGroupAggregate, adRow, adGroup, metrics);
    addStaleAdGroupCleanupRows({
      aggregate: staleAdGroupCleanupAggregate,
      adDate: adRow.date_start,
      selectedAdGroup: adGroup,
      destinationCandidateMatches,
    });
    coverageDiagnostics.push(
      ...buildCoverageDiagnostics({
        adRow,
        metrics,
        destinationCandidateMatches,
        matchedBuckets,
        matchedAdGroups,
      }),
    );
  }

  return {
    rows: [...aggregate.values()].map(toPerformanceRow),
    adGroupRows: [...adGroupAggregate.values()].map(toAdGroupPerformanceRow),
    staleAdGroupCleanupRows: [...staleAdGroupCleanupAggregate.values()],
    coverageDiagnostics,
    stats,
  };
}

/**
 * Reuses the ingest matcher for a saved coverage diagnostic without fetching
 * Meta data. This makes the review modal's "would it match now?" result use
 * the same status rules that will apply on the next ingest run.
 */
export function evaluateCurrentMetaUrlCoverageMatch(input: {
  normalizedDestinationUrl: string | null;
  rawDestinationUrlSample: string | null;
  adDate: string;
  mappings: readonly DestinationUrlMapping[];
  adGroupMappings: readonly MetaAdGroupUrlMapping[];
}): MetaUrlCoverageCurrentMatch {
  const rawUrl =
    input.normalizedDestinationUrl ?? input.rawDestinationUrlSample ?? "";
  const destinationCandidate = extractMetaCreativeDestinationUrls({
    url: rawUrl,
  })[0];
  const candidates =
    destinationCandidate === undefined ? [] : [destinationCandidate];
  const matches = matchDestinationCandidates(
    candidates,
    buildMappingIndex(input.mappings),
    buildAdGroupMappingIndex(input.adGroupMappings),
    input.adDate,
  );
  const candidateMatch = matches[0];
  const matchedBuckets = collectMatchedBuckets(matches);
  const matchedAdGroups = collectMatchedAdGroups(matches);
  const statusContext = buildCandidateStatusContext({
    destinationCandidate: candidateMatch?.destinationCandidate ?? null,
    candidateMatchedBucket: candidateMatch?.matchedBucket ?? null,
    candidateMatchedAdGroups: candidateMatch?.matchedAdGroups ?? [],
    matchedBuckets,
    matchedAdGroups,
  });

  return {
    matchStatus: statusContext.matchStatus,
    reviewReason: statusContext.reviewReason,
    productMatchCandidates: statusContext.productMatchCandidates.map(
      toProductMatchCandidate,
    ),
    adGroupMatchCandidates: statusContext.adGroupMatchCandidates.map(
      toAdGroupMatchCandidate,
    ),
    matchedCanonicalAdGroupKey:
      statusContext.matchedAdGroup?.canonicalAdGroupKey ?? null,
  };
}

function buildMappingIndex(
  mappings: readonly DestinationUrlMapping[],
): Map<string, MatchedBucket> {
  const index = new Map<string, MatchedBucket>();
  for (const mapping of mappings) {
    const normalizedUrl = normalizeMappingUrl(mapping.destinationUrl);
    if (normalizedUrl === null) continue;
    index.set(normalizedUrl, {
      mappingId: mapping.id,
      channelSlug: mapping.channelSlug,
      countryCode: mapping.countryCode,
      productSlug: mapping.productSlug,
      label: mapping.label,
    });
  }
  return index;
}

function buildAdGroupMappingIndex(
  mappings: readonly MetaAdGroupUrlMapping[],
): Map<string, MetaAdGroupUrlMapping[]> {
  const index = new Map<string, MetaAdGroupUrlMapping[]>();
  for (const mapping of mappings) {
    const normalizedUrl = normalizeMappingUrl(mapping.destinationUrl);
    if (normalizedUrl === null) continue;
    const existing = index.get(normalizedUrl) ?? [];
    existing.push(mapping);
    index.set(normalizedUrl, existing);
  }
  for (const mappingsForUrl of index.values()) {
    mappingsForUrl.sort((left, right): number =>
      right.effectiveFrom.localeCompare(left.effectiveFrom),
    );
  }
  return index;
}

function normalizeMappingUrl(rawUrl: string): string | null {
  const candidates = extractMetaCreativeDestinationUrls({ url: rawUrl });
  return candidates[0]?.normalizedUrl ?? null;
}

function chooseDestinationCandidates(
  performanceRow: PerformanceAdRow,
  creatives: readonly MetaAdCreative[],
): MetaCreativeUrlCandidate[] {
  if (performanceRow.adRowDestinationCandidates.length > 0) {
    return performanceRow.adRowDestinationCandidates;
  }

  const candidates = new Map<string, MetaCreativeUrlCandidate>();
  for (const creative of creatives) {
    for (const candidate of extractMetaCreativeDestinationUrls(creative)) {
      candidates.set(candidate.normalizedUrl, candidate);
    }
  }
  return [...candidates.values()];
}

function buildCoverageDiagnostics(input: {
  adRow: MetaAdInsightsRow;
  metrics: ParsedAdMetrics;
  destinationCandidateMatches: readonly DestinationCandidateMatch[];
  matchedBuckets: readonly MatchedBucket[];
  matchedAdGroups: readonly MatchedAdGroup[];
}): MetaUrlCoverageDiagnosticRow[] {
  if (input.destinationCandidateMatches.length === 0) {
    return [
      toCoverageDiagnosticRow({
        ...input,
        destinationCandidate: null,
        candidateMatchedBucket: null,
        candidateMatchedAdGroups: [],
        destinationUrlIndex: 0,
        destinationUrlCount: 0,
      }),
    ];
  }

  return input.destinationCandidateMatches.map(
    (
      destinationCandidateMatch: DestinationCandidateMatch,
      destinationUrlIndex: number,
    ): MetaUrlCoverageDiagnosticRow =>
      toCoverageDiagnosticRow({
        ...input,
        destinationCandidate: destinationCandidateMatch.destinationCandidate,
        candidateMatchedBucket: destinationCandidateMatch.matchedBucket,
        candidateMatchedAdGroups: destinationCandidateMatch.matchedAdGroups,
        destinationUrlIndex,
        destinationUrlCount: input.destinationCandidateMatches.length,
      }),
  );
}

function toCoverageDiagnosticRow(input: {
  adRow: MetaAdInsightsRow;
  metrics: ParsedAdMetrics;
  destinationCandidate: MetaCreativeUrlCandidate | null;
  candidateMatchedBucket: MatchedBucket | null;
  candidateMatchedAdGroups: readonly MatchedAdGroup[];
  destinationUrlIndex: number;
  destinationUrlCount: number;
  matchedBuckets: readonly MatchedBucket[];
  matchedAdGroups: readonly MatchedAdGroup[];
}): MetaUrlCoverageDiagnosticRow {
  const statusContext = buildCandidateStatusContext(input);
  return {
    date: input.adRow.date_start,
    normalizedDestinationUrl: input.destinationCandidate?.normalizedUrl ?? null,
    rawDestinationUrlSample: input.destinationCandidate?.rawUrl ?? null,
    destinationUrlIndex: input.destinationUrlIndex,
    destinationUrlCount: input.destinationUrlCount,
    campaignId: input.adRow.campaign_id,
    campaignName: input.adRow.campaign_name,
    adSetId: input.adRow.adset_id,
    adSetName: input.adRow.adset_name,
    adId: input.adRow.ad_id,
    adName: input.adRow.ad_name,
    adSpend: centsToMoney(input.metrics.spendCents),
    impressions: input.metrics.impressions,
    clicks: input.metrics.clicks,
    outboundClicks: input.metrics.outboundClicks,
    landingPageViews: input.metrics.landingPageViews,
    matchStatus: statusContext.matchStatus,
    matchedChannelSlug: input.candidateMatchedBucket?.channelSlug ?? null,
    matchedCountryCode: input.candidateMatchedBucket?.countryCode ?? null,
    matchedProductSlug: input.candidateMatchedBucket?.productSlug ?? null,
    matchedCanonicalAdGroupKey:
      statusContext.matchedAdGroup?.canonicalAdGroupKey ?? null,
    productMatchCandidates: statusContext.productMatchCandidates.map(
      toProductMatchCandidate,
    ),
    adGroupMatchCandidates: statusContext.adGroupMatchCandidates.map(
      toAdGroupMatchCandidate,
    ),
    reviewReason: statusContext.reviewReason,
  };
}

function buildCandidateStatusContext(input: {
  destinationCandidate: MetaCreativeUrlCandidate | null;
  candidateMatchedBucket: MatchedBucket | null;
  candidateMatchedAdGroups: readonly MatchedAdGroup[];
  matchedBuckets: readonly MatchedBucket[];
  matchedAdGroups: readonly MatchedAdGroup[];
}): {
  matchStatus: MetaUrlCoverageMatchStatus;
  matchedAdGroup: MatchedAdGroup | null;
  productMatchCandidates: readonly MatchedBucket[];
  adGroupMatchCandidates: readonly MatchedAdGroup[];
  reviewReason: string;
} {
  if (input.destinationCandidate === null) {
    return {
      matchStatus: "unmapped",
      matchedAdGroup: null,
      productMatchCandidates: [],
      adGroupMatchCandidates: [],
      reviewReason: NO_DESTINATION_URL_REASON,
    };
  }

  if (input.candidateMatchedBucket === null) {
    return {
      matchStatus: "unmapped",
      matchedAdGroup: null,
      productMatchCandidates: [],
      adGroupMatchCandidates: input.candidateMatchedAdGroups,
      reviewReason: UNMAPPED_PRODUCT_REASON,
    };
  }

  if (input.matchedBuckets.length > 1) {
    return {
      matchStatus: "ambiguous",
      matchedAdGroup: null,
      productMatchCandidates: [input.candidateMatchedBucket],
      adGroupMatchCandidates: input.candidateMatchedAdGroups,
      reviewReason: AMBIGUOUS_PRODUCT_REASON,
    };
  }

  if (input.candidateMatchedAdGroups.length === 0) {
    return {
      matchStatus: "product_only",
      matchedAdGroup: null,
      productMatchCandidates: [input.candidateMatchedBucket],
      adGroupMatchCandidates: [],
      reviewReason: PRODUCT_ONLY_REASON,
    };
  }

  if (
    input.candidateMatchedAdGroups.length > 1 ||
    input.matchedAdGroups.length > 1
  ) {
    return {
      matchStatus: "ambiguous",
      matchedAdGroup: input.candidateMatchedAdGroups[0] ?? null,
      productMatchCandidates: [input.candidateMatchedBucket],
      adGroupMatchCandidates: input.candidateMatchedAdGroups,
      reviewReason: AMBIGUOUS_AD_GROUP_REASON,
    };
  }

  return {
    matchStatus: "ad_group_matched",
    matchedAdGroup: input.candidateMatchedAdGroups[0] ?? null,
    productMatchCandidates: [input.candidateMatchedBucket],
    adGroupMatchCandidates: input.candidateMatchedAdGroups,
    reviewReason: AD_GROUP_MATCHED_REASON,
  };
}

function toProductMatchCandidate(
  bucket: MatchedBucket,
): MetaUrlCoverageProductMatchCandidate {
  return {
    mappingId: bucket.mappingId,
    channelSlug: bucket.channelSlug,
    countryCode: bucket.countryCode,
    productSlug: bucket.productSlug,
    label: bucket.label,
  };
}

function toAdGroupMatchCandidate(
  adGroup: MatchedAdGroup,
): MetaUrlCoverageAdGroupMatchCandidate {
  return {
    channelSlug: adGroup.channelSlug,
    countryCode: adGroup.countryCode,
    productSlug: adGroup.productSlug,
    canonicalAdGroupKey: adGroup.canonicalAdGroupKey,
    campaignName: adGroup.campaignName,
    adGroupName: adGroup.adGroupName,
    effectiveFrom: adGroup.effectiveFrom,
    label: adGroup.label,
    uniqueUrlId: adGroup.uniqueUrlId,
  };
}

async function fetchCreativeFallbacks(input: {
  adIds: readonly string[];
  fetchAdCreatives: FetchMetaAdCreatives;
  concurrency: number;
}): Promise<Map<string, MetaAdCreative[]>> {
  const creativesByAdId = new Map<string, MetaAdCreative[]>();
  let nextIndex = 0;

  async function worker(): Promise<void> {
    while (nextIndex < input.adIds.length) {
      const adId = input.adIds[nextIndex];
      nextIndex += 1;
      if (adId === undefined) continue;
      creativesByAdId.set(adId, await input.fetchAdCreatives(adId));
    }
  }

  const workerCount = Math.min(input.concurrency, input.adIds.length);
  const workers: Array<Promise<void>> = [];
  for (let i = 0; i < workerCount; i += 1) {
    workers.push(worker());
  }
  await Promise.all(workers);
  return creativesByAdId;
}

function matchDestinationCandidates(
  candidates: readonly MetaCreativeUrlCandidate[],
  bucketMappingIndex: ReadonlyMap<string, MatchedBucket>,
  adGroupMappingIndex: ReadonlyMap<string, readonly MetaAdGroupUrlMapping[]>,
  adDate: string,
): DestinationCandidateMatch[] {
  return candidates.map((candidate: MetaCreativeUrlCandidate) => {
    const effectiveAdGroupMappings = findEffectiveAdGroupMappings(
      adGroupMappingIndex.get(candidate.normalizedUrl),
      adDate,
    );
    return {
      destinationCandidate: candidate,
      matchedBucket: bucketMappingIndex.get(candidate.normalizedUrl) ?? null,
      matchedAdGroups: findLatestEffectiveAdGroupMappings(
        effectiveAdGroupMappings,
      ).map(toMatchedAdGroup),
      effectiveAdGroupMappings,
    };
  });
}

function collectMatchedBuckets(
  matches: readonly DestinationCandidateMatch[],
): MatchedBucket[] {
  const matched = new Map<string, MatchedBucket>();
  for (const match of matches) {
    const bucket = match.matchedBucket;
    if (bucket === null) continue;
    matched.set(bucketKey(bucket), bucket);
  }
  return [...matched.values()];
}

function collectMatchedAdGroups(
  matches: readonly DestinationCandidateMatch[],
): MatchedAdGroup[] {
  const matched = new Map<string, MatchedAdGroup>();
  for (const match of matches) {
    for (const adGroup of match.matchedAdGroups) {
      matched.set(adGroupKey(adGroup), adGroup);
    }
  }
  return [...matched.values()];
}

function toMatchedAdGroup(mapping: MetaAdGroupUrlMapping): MatchedAdGroup {
  return {
    channelSlug: mapping.channelSlug,
    countryCode: mapping.countryCode,
    productSlug: mapping.productSlug,
    canonicalAdGroupKey: mapping.canonicalAdGroupKey,
    campaignName: mapping.campaignName,
    adGroupName: mapping.adGroupName,
    effectiveFrom: mapping.effectiveFrom,
    label: mapping.label,
    uniqueUrlId: mapping.uniqueUrlId,
  };
}

function findEffectiveAdGroupMappings(
  mappings: readonly MetaAdGroupUrlMapping[] | undefined,
  adDate: string,
): MetaAdGroupUrlMapping[] {
  if (mappings === undefined) return [];
  return mappings.filter(
    (mapping: MetaAdGroupUrlMapping): boolean =>
      mapping.effectiveFrom <= adDate,
  );
}

function findLatestEffectiveAdGroupMappings(
  effective: readonly MetaAdGroupUrlMapping[],
): MetaAdGroupUrlMapping[] {
  const latestEffectiveFrom: string | undefined = effective[0]?.effectiveFrom;
  if (latestEffectiveFrom === undefined) return [];

  return effective.filter((mapping: MetaAdGroupUrlMapping): boolean => {
    return mapping.effectiveFrom === latestEffectiveFrom;
  });
}

function parseAdMetrics(adRow: MetaAdInsightsRow): ParsedAdMetrics {
  return {
    spendCents: parseMoneyCents(adRow.spend, "spend", adRow.ad_id),
    impressions: parseIntegerMetric(
      adRow.impressions,
      "impressions",
      adRow.ad_id,
    ),
    clicks: parseIntegerMetric(adRow.clicks, "clicks", adRow.ad_id),
    outboundClicks: parseOptionalActionMetric(
      adRow["outbound_clicks"],
      "outbound_clicks",
      "outbound_click",
      adRow.ad_id,
    ),
    landingPageViews: parseOptionalActionMetric(
      adRow["actions"],
      "actions.landing_page_view",
      "landing_page_view",
      adRow.ad_id,
    ),
  };
}

function addToAggregate(
  aggregate: Map<string, AggregatedRow>,
  adRow: MetaAdInsightsRow,
  bucket: MatchedBucket,
  metrics: ParsedAdMetrics,
): void {
  const key = `${adRow.date_start}|${bucketKey(bucket)}`;
  const existing = aggregate.get(key);
  if (existing === undefined) {
    aggregate.set(key, {
      date: adRow.date_start,
      channelSlug: bucket.channelSlug,
      countryCode: bucket.countryCode,
      productSlug: bucket.productSlug,
      spendCents: metrics.spendCents,
      impressions: metrics.impressions,
      clicks: metrics.clicks,
    });
    return;
  }
  existing.spendCents += metrics.spendCents;
  existing.impressions += metrics.impressions;
  existing.clicks += metrics.clicks;
}

function addToAdGroupAggregate(
  aggregate: Map<string, AggregatedAdGroupRow>,
  adRow: MetaAdInsightsRow,
  adGroup: MatchedAdGroup,
  metrics: ParsedAdMetrics,
): void {
  const key = `${adRow.date_start}|${adGroupKey(adGroup)}`;
  const existing = aggregate.get(key);
  if (existing === undefined) {
    aggregate.set(key, {
      date: adRow.date_start,
      channelSlug: adGroup.channelSlug,
      canonicalAdGroupKey: adGroup.canonicalAdGroupKey,
      spendCents: metrics.spendCents,
      impressions: metrics.impressions,
      clicks: metrics.clicks,
    });
    return;
  }
  existing.spendCents += metrics.spendCents;
  existing.impressions += metrics.impressions;
  existing.clicks += metrics.clicks;
}

function addStaleAdGroupCleanupRows(input: {
  aggregate: Map<string, MetaStaleAdGroupCleanupRow>;
  adDate: string;
  selectedAdGroup: MatchedAdGroup;
  destinationCandidateMatches: readonly DestinationCandidateMatch[];
}): void {
  for (const match of input.destinationCandidateMatches) {
    const currentAdGroup = match.matchedAdGroups[0];
    if (
      currentAdGroup === undefined ||
      match.matchedAdGroups.length !== 1 ||
      !isSameAdGroup(currentAdGroup, input.selectedAdGroup)
    ) {
      continue;
    }

    for (const mapping of match.effectiveAdGroupMappings) {
      if (mapping.effectiveFrom >= currentAdGroup.effectiveFrom) continue;
      if (
        mapping.channelSlug === currentAdGroup.channelSlug &&
        mapping.canonicalAdGroupKey === currentAdGroup.canonicalAdGroupKey
      ) {
        continue;
      }
      const row: MetaStaleAdGroupCleanupRow = {
        date: input.adDate,
        channelSlug: mapping.channelSlug,
        canonicalAdGroupKey: mapping.canonicalAdGroupKey,
      };
      input.aggregate.set(staleAdGroupCleanupKey(row), row);
    }
  }
}

function toPerformanceRow(row: AggregatedRow): MetaSpendPerformanceRow {
  return {
    date: row.date,
    channelSlug: row.channelSlug,
    countryCode: row.countryCode,
    productSlug: row.productSlug,
    adSpend: centsToMoney(row.spendCents),
    impressions: row.impressions,
    clicks: row.clicks,
  };
}

function toAdGroupPerformanceRow(
  row: AggregatedAdGroupRow,
): MetaAdGroupSpendPerformanceRow {
  return {
    date: row.date,
    channelSlug: row.channelSlug,
    canonicalAdGroupKey: row.canonicalAdGroupKey,
    adSpend: centsToMoney(row.spendCents),
    impressions: row.impressions,
    clicks: row.clicks,
  };
}

function bucketKey(bucket: MatchedBucket): string {
  return `${bucket.channelSlug}|${bucket.countryCode}|${bucket.productSlug}`;
}

function adGroupKey(adGroup: MatchedAdGroup): string {
  return `${adGroup.channelSlug}|${adGroup.canonicalAdGroupKey}`;
}

function isSameAdGroup(left: MatchedAdGroup, right: MatchedAdGroup): boolean {
  return (
    left.channelSlug === right.channelSlug &&
    left.canonicalAdGroupKey === right.canonicalAdGroupKey
  );
}

function staleAdGroupCleanupKey(row: MetaStaleAdGroupCleanupRow): string {
  return `${row.date}|${row.channelSlug}|${row.canonicalAdGroupKey}`;
}

function parseMoneyCents(value: string, field: string, adId: string): number {
  const parsed = Number.parseFloat(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(
      `Meta ad ${adId} has non-numeric ${field} metric ${JSON.stringify(value)}.`,
    );
  }
  return Math.round(parsed * 100);
}

function parseIntegerMetric(
  value: string | null | undefined,
  field: string,
  adId: string,
): number {
  if (value === undefined || value === null || value.length === 0) return 0;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) {
    throw new Error(
      `Meta ad ${adId} has non-numeric ${field} metric ${JSON.stringify(value)}.`,
    );
  }
  return parsed;
}

function parseOptionalActionMetric(
  value: unknown,
  field: string,
  actionType: string,
  adId: string,
): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value === "string") {
    return parseIntegerMetric(value, field, adId);
  }
  if (!Array.isArray(value)) {
    throw new Error(
      `Meta ad ${adId} has non-array ${field} metric ${JSON.stringify(value)}.`,
    );
  }

  let total = 0;
  let found = false;
  for (const item of value) {
    if (!isRecord(item)) continue;
    if (item["action_type"] !== actionType) continue;
    total += parseActionMetricValue(item["value"], field, adId);
    found = true;
  }
  return found ? total : null;
}

function parseActionMetricValue(
  value: unknown,
  field: string,
  adId: string,
): number {
  if (typeof value === "number") {
    if (Number.isFinite(value)) return Math.trunc(value);
    throw new Error(
      `Meta ad ${adId} has non-numeric ${field} metric ${JSON.stringify(value)}.`,
    );
  }
  if (typeof value === "string") {
    return parseIntegerMetric(value, field, adId);
  }
  throw new Error(
    `Meta ad ${adId} has non-numeric ${field} metric ${JSON.stringify(value)}.`,
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function centsToMoney(cents: number): string {
  return (cents / 100).toFixed(2);
}
