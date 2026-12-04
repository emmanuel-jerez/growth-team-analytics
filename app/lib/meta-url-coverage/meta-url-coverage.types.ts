import type {
  MetaUrlCoverageAdGroupMatchCandidate,
  MetaUrlCoverageCurrentMatch,
  MetaUrlCoverageMatchStatus,
  MetaUrlCoverageProductMatchCandidate,
} from "../ingest/meta-url-matched-spend.types";

export type MetaUrlCoverageReviewStatus =
  | "all"
  | "mapped"
  | "intentionally_separate"
  | "product_mapped_only"
  | "unmapped"
  | "needs_review";

export interface MetaUrlCoverageReviewStatusOption {
  value: MetaUrlCoverageReviewStatus;
  label: string;
}

export interface MetaUrlCoverageReviewFilters {
  from: string;
  to: string;
  status: MetaUrlCoverageReviewStatus;
  search: string;
}

export interface MetaUrlCoverageDiagnosticReviewInput {
  ingestRunId: string;
  date: string;
  normalizedDestinationUrl: string | null;
  rawDestinationUrlSample: string | null;
  campaignName: string;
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
  reviewReason: string;
  runStartedAt: Date | string;
}

export interface MetaUrlCoverageAttributionRevenueSummary {
  canonicalAdGroupKey: string;
  channelSlug: string | null;
  countryCode: string | null;
  productSlug: string | null;
  revenueWithBrb: number;
}

export type MetaUrlMappingExceptionResolutionType =
  "reviewed" | "override" | "exclude";

export interface MetaUrlCoverageExceptionInput {
  id: string;
  resolutionType: MetaUrlMappingExceptionResolutionType;
  normalizedDestinationUrl: string | null;
  campaignName: string | null;
  adSetName: string | null;
  adId: string | null;
  startsOn: string;
  endsOn: string;
  overrideProductSlug: string | null;
  overrideCanonicalAdGroupKey: string | null;
  reason: string;
  createdByEmail: string | null;
  createdAt: Date | string;
}

export interface MetaUrlCoverageExceptionSummary {
  id: string;
  resolutionType: MetaUrlMappingExceptionResolutionType;
  reason: string;
  createdByEmail: string | null;
  createdAt: string;
  adSpend: number;
  firstDate: string;
  lastDate: string;
  adIds: string[];
  campaignNames: string[];
  adSetNames: string[];
  overrideProductSlug: string | null;
  overrideCanonicalAdGroupKey: string | null;
}

export interface MetaUrlCoverageReviewRow {
  key: string;
  normalizedDestinationUrl: string | null;
  rawDestinationUrlSample: string | null;
  displayUrl: string;
  status: Exclude<MetaUrlCoverageReviewStatus, "all">;
  statusLabel: string;
  reviewReasons: string[];
  firstDate: string;
  lastDate: string;
  adSpend: number;
  impressions: number;
  clicks: number;
  outboundClicks: number | null;
  landingPageViews: number | null;
  adCount: number;
  adIds: string[];
  campaignNames: string[];
  adSetNames: string[];
  adNames: string[];
  matchedChannelSlugs: string[];
  matchedCountryCodes: string[];
  matchedProductSlugs: string[];
  matchedCanonicalAdGroupKeys: string[];
  exceptionCount: number;
  adjustedExceptionCount: number;
  excludedAdSpend: number;
  exceptions: MetaUrlCoverageExceptionSummary[];
  latestRunStartedAt: string;
}

export interface MetaUrlCoverageReviewTotals {
  urlCount: number;
  adSpend: number;
  impressions: number;
  clicks: number;
  outboundClicks: number | null;
  landingPageViews: number | null;
  mappedCount: number;
  intentionallySeparateCount: number;
  productMappedOnlyCount: number;
  unmappedCount: number;
  needsReviewCount: number;
  exceptionCount: number;
  adjustedExceptionCount: number;
  excludedAdSpend: number;
}

export type MetaUrlCoverageAlertSeverity = "warning" | "critical";

export type MetaUrlCoverageAlertCode =
  | "no_diagnostics"
  | "unmapped_urls"
  | "ambiguous_urls"
  | "needs_review_urls"
  | "product_mapped_only_urls"
  | "ambiguous_ad_group_urls"
  | "truncated_review";

export interface MetaUrlCoverageAlert {
  code: MetaUrlCoverageAlertCode;
  severity: MetaUrlCoverageAlertSeverity;
  title: string;
  message: string;
  count: number;
}

export interface MetaUrlCoverageAlertSummary {
  status: "clear" | "warning";
  warnings: MetaUrlCoverageAlert[];
  totalWarningCount: number;
}

export interface MetaUrlCoverageReview {
  filters: MetaUrlCoverageReviewFilters;
  rows: MetaUrlCoverageReviewRow[];
  totals: MetaUrlCoverageReviewTotals;
  coverageAlert: MetaUrlCoverageAlertSummary;
  hasDiagnostics: boolean;
  isTruncated: boolean;
  isDiagnosticLimitReached: boolean;
  isRowLimitReached: boolean;
  displayedRowLimit: number;
  latestRunStartedAt: string | null;
  statusOptions: MetaUrlCoverageReviewStatusOption[];
}

export interface MetaUrlCoverageDiagnosticDetail extends MetaUrlCoverageDiagnosticReviewInput {
  destinationUrlIndex: number;
  destinationUrlCount: number;
  campaignId: string;
  adSetId: string;
  productMatchCandidates: MetaUrlCoverageProductMatchCandidate[];
  adGroupMatchCandidates: MetaUrlCoverageAdGroupMatchCandidate[];
}

export interface MetaUrlCoverageDecisionStep {
  label: string;
  passed: boolean;
  detail: string;
}

export interface MetaUrlCoverageMappingSnapshotDetail {
  id: string;
  mappingVersion: number;
  operation: string;
  actorEmail: string | null;
  reason: string | null;
  createdAt: string;
}

export interface MetaUrlCoverageMappingDetail {
  id: string;
  destinationUrl: string;
  channelSlug: string;
  countryCode: string;
  productSlug: string;
  label: string;
  notes: string | null;
  status: string;
  version: number;
  updatedByEmail: string | null;
  updatedAt: string;
  snapshots: MetaUrlCoverageMappingSnapshotDetail[];
}

export interface MetaUrlCoverageRunHistoryEntry {
  ingestRunId: string;
  startedAt: string;
  firstDate: string;
  lastDate: string;
  matchStatuses: MetaUrlCoverageMatchStatus[];
  diagnosticCount: number;
  adSpend: number;
}

export interface MetaUrlCoverageImpactEntry {
  canonicalAdGroupKey: string;
  revenueWithBrb: number;
}

export interface MetaUrlCoverageInvestigationLink {
  label: string;
  href: string;
}

export interface MetaUrlCoverageReviewDetail {
  key: string;
  row: MetaUrlCoverageReviewRow;
  decisionChecklist: MetaUrlCoverageDecisionStep[];
  diagnostics: MetaUrlCoverageDiagnosticDetail[];
  isDiagnosticLimitReached: boolean;
  isHistoricalSummaryTruncated: boolean;
  historicalMatchStatuses: MetaUrlCoverageMatchStatus[];
  productMatchCandidates: MetaUrlCoverageProductMatchCandidate[];
  adGroupMatchCandidates: MetaUrlCoverageAdGroupMatchCandidate[];
  mapping: MetaUrlCoverageMappingDetail | null;
  runHistory: MetaUrlCoverageRunHistoryEntry[];
  attributionImpact: MetaUrlCoverageImpactEntry[];
  currentMatch: MetaUrlCoverageCurrentMatch;
  adIdCount: number;
  investigationLinks: MetaUrlCoverageInvestigationLink[];
  guidance: string;
}
