import type { Database } from "../db";
import type {
  DestinationUrlMapping,
  MetaAdGroupUrlMapping,
} from "../db/db.types";
import type {
  AssertProdSafetyInput,
  IngestWindow,
} from "./amazon-ingest.types";
import type {
  MetaAdCreative,
  MetaAdInsightsRow,
  MetaRetryEvent,
  ResolvedMetaEnv,
} from "./meta-marketing-client.types";
import type { IngestSource } from "./ingest.types";

export const META_ADS_SOURCE: IngestSource = "meta_ads";

export interface MetaSpendPerformanceRow {
  date: string;
  channelSlug: string;
  countryCode: string;
  productSlug: string;
  adSpend: string;
  impressions: number;
  clicks: number;
}

export interface MetaAdGroupSpendPerformanceRow {
  date: string;
  channelSlug: string;
  canonicalAdGroupKey: string;
  adSpend: string;
  impressions: number;
  clicks: number;
}

export interface MetaStaleAdGroupCleanupRow {
  date: string;
  channelSlug: string;
  canonicalAdGroupKey: string;
}

export type MetaUrlCoverageMatchStatus =
  "matched" | "unmapped" | "ambiguous" | "product_only" | "ad_group_matched";

export interface MetaUrlCoverageProductMatchCandidate {
  mappingId: string;
  channelSlug: string;
  countryCode: string;
  productSlug: string;
  label: string;
}

export interface MetaUrlCoverageAdGroupMatchCandidate {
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

/** Current mapping result for a persisted coverage URL checked against live mappings. */
export interface MetaUrlCoverageCurrentMatch {
  matchStatus: MetaUrlCoverageMatchStatus;
  reviewReason: string;
  productMatchCandidates: MetaUrlCoverageProductMatchCandidate[];
  adGroupMatchCandidates: MetaUrlCoverageAdGroupMatchCandidate[];
  matchedCanonicalAdGroupKey: string | null;
}

export interface MetaUrlCoverageDiagnosticRow {
  date: string;
  normalizedDestinationUrl: string | null;
  rawDestinationUrlSample: string | null;
  destinationUrlIndex: number;
  destinationUrlCount: number;
  campaignId: string;
  campaignName: string;
  adSetId: string;
  adSetName: string;
  adId: string;
  adName: string;
  adSpend: string;
  impressions: number;
  clicks: number;
  outboundClicks: number | null;
  landingPageViews: number | null;
  matchStatus: MetaUrlCoverageMatchStatus;
  matchedChannelSlug: string | null;
  matchedCountryCode: string | null;
  matchedProductSlug: string | null;
  matchedCanonicalAdGroupKey: string | null;
  productMatchCandidates: MetaUrlCoverageProductMatchCandidate[];
  adGroupMatchCandidates: MetaUrlCoverageAdGroupMatchCandidate[];
  reviewReason: string;
}

export interface MetaSpendIngestStats {
  adsRead: number;
  spendBearingAds: number;
  matchedAds: number;
  unmappedSpendBearingAds: number;
  ambiguousSpendBearingAds: number;
  adGroupMatchedAds: number;
  adGroupUnmappedSpendBearingAds: number;
  adGroupAmbiguousSpendBearingAds: number;
  creativeCacheHits: number;
  creativeCacheMisses: number;
  creativeUpstreamCalls: number;
  creativeRetries: number;
  unresolvedCreativeAds: number;
}

export interface MetaCreativeCacheEntry {
  adId: string;
  creatives: MetaAdCreative[];
  fetchedAt: Date;
}

export type FetchMetaAdInsights = (
  window: IngestWindow,
) => Promise<MetaAdInsightsRow[]>;

export type FetchMetaAdCreatives = (adId: string) => Promise<MetaAdCreative[]>;

export interface StartIngestRunInput {
  source: IngestSource;
  windowStart: string;
  windowEnd: string;
}

export interface CommitMetaSpendSuccessInput {
  runId: string;
  rows: MetaSpendPerformanceRow[];
  adGroupRows: MetaAdGroupSpendPerformanceRow[];
  staleAdGroupCleanupRows: MetaStaleAdGroupCleanupRow[];
  coverageDiagnostics: MetaUrlCoverageDiagnosticRow[];
  sourceAsOf: string | undefined;
}

export interface CommitIngestRunFailureInput {
  runId: string;
  errorMessage: string;
}

export interface MetaSpendIngestDao {
  startRun: (input: StartIngestRunInput) => Promise<{ id: string }>;
  listDestinationUrlMappings: () => Promise<DestinationUrlMapping[]>;
  listMetaAdGroupUrlMappings: () => Promise<MetaAdGroupUrlMapping[]>;
  listFreshCreativeCache: (
    adIds: readonly string[],
    freshAfter: Date,
  ) => Promise<MetaCreativeCacheEntry[]>;
  upsertCreativeCache: (
    entries: readonly MetaCreativeCacheEntry[],
    pruneBefore: Date,
  ) => Promise<void>;
  commitSuccess: (input: CommitMetaSpendSuccessInput) => Promise<{
    rowsWritten: number;
    adGroupRowsWritten: number;
    staleAdGroupCleanupTargets: number;
    coverageDiagnosticsWritten: number;
  }>;
  commitFailure: (input: CommitIngestRunFailureInput) => Promise<void>;
}

export interface RunMetaUrlMatchedSpendIngestInput {
  window: IngestWindow;
  fetchAdInsights: FetchMetaAdInsights;
  fetchAdCreatives: FetchMetaAdCreatives;
  dao: MetaSpendIngestDao;
  logger?: Pick<Console, "log" | "warn">;
  now?: Date;
  forceCreativeRefresh?: boolean;
  creativeRetryCount?: () => number;
}

export interface RunMetaUrlMatchedSpendIngestResult {
  ingestRunId: string;
  status: "succeeded" | "failed";
  rowsWritten: number;
  adGroupRowsWritten: number;
  staleAdGroupCleanupTargets: number;
  coverageDiagnosticsWritten: number;
  stats: MetaSpendIngestStats;
  window: IngestWindow;
}

export class MetaUrlMatchedSpendIngestError extends Error {
  readonly ingestRunId: string;
  override readonly cause: unknown;
  constructor(message: string, ingestRunId: string, cause: unknown) {
    super(message);
    this.name = "MetaUrlMatchedSpendIngestError";
    this.ingestRunId = ingestRunId;
    this.cause = cause;
  }
}

export interface RunMetaUrlMatchedSpendIngestWithDefaultsInput {
  databaseUrl: string;
  target: string;
  unattended: boolean;
  isTty: boolean;
  prompt: (question: string) => Promise<string>;
  now?: Date;
  explicitWindow?: IngestWindow | null;
  logger?: Pick<Console, "log" | "warn">;
  resolveEnv?: () => ResolvedMetaEnv;
  createFetchAdInsights?: (
    env: ResolvedMetaEnv,
    logger: Pick<Console, "log" | "warn">,
  ) => FetchMetaAdInsights;
  createFetchAdCreatives?: (env: ResolvedMetaEnv) => FetchMetaAdCreatives;
  loadDb?: () => Promise<Database>;
  dao?: MetaSpendIngestDao;
  prodHosts?: readonly string[];
  onRetry?: (event: MetaRetryEvent) => void;
  forceCreativeRefresh?: boolean;
}

export type { AssertProdSafetyInput };
