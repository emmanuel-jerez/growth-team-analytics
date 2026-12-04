import {
  addNullableToPresentTotal,
  parseNullableNumber,
} from "../formatting/metrics";

import { buildMetaUrlCoverageReviewAlert } from "./coverage-alerts";
import type {
  MetaUrlCoverageAttributionRevenueSummary,
  MetaUrlCoverageDecisionStep,
  MetaUrlCoverageDiagnosticDetail,
  MetaUrlCoverageDiagnosticReviewInput,
  MetaUrlCoverageExceptionInput,
  MetaUrlCoverageExceptionSummary,
  MetaUrlCoverageInvestigationLink,
  MetaUrlCoverageReview,
  MetaUrlCoverageReviewFilters,
  MetaUrlCoverageReviewRow,
  MetaUrlCoverageReviewStatus,
  MetaUrlCoverageReviewStatusOption,
  MetaUrlCoverageReviewTotals,
} from "./meta-url-coverage.types";

export const META_URL_COVERAGE_STATUS_OPTIONS: MetaUrlCoverageReviewStatusOption[] =
  [
    { value: "all", label: "All coverage" },
    { value: "mapped", label: "Mapped" },
    { value: "intentionally_separate", label: "Intentionally separate" },
    { value: "product_mapped_only", label: "Product mapped only" },
    { value: "unmapped", label: "Unmapped" },
    { value: "needs_review", label: "Needs review" },
  ];

const MAX_REVIEW_ROWS = 200;
const DEFAULT_LOOKBACK_DAYS = 13;
const MISSING_URL_LABEL = "No destination URL detected";
const PRODUCT_ONLY_REVIEW_REASON =
  "Product-level spend is mapped, but no ad-group mapping joins this URL to Attribution revenue for the selected dates.";
const SHARED_TRACKING_CODE_REVIEW_REASON_PREFIX =
  "This destination URL is used by ads with multiple tracking codes";
const STALE_KEY_REVIEW_REASON_PREFIX =
  "Mapped ad-group key has no Attribution revenue in this window";
const SEPARATE_TRAFFIC_REVIEW_REASON =
  "This URL appears to be PR, article, or influencer traffic and should stay separate from the main product campaign unless marketing confirms otherwise.";
const INTENTIONALLY_SEPARATE_REVIEW_REASON =
  "This URL is mapped as separate PR, article, or influencer traffic.";
const TRACKING_CODE_PATTERN = /\b[A-Z]{2,}[A-Z0-9]*\d{3,}\b/gi;
const SEPARATE_TRAFFIC_PATTERN =
  /\b(?:pr|press|article|magazine|us\s*magazine|usmagazine|influencer)\b/i;

interface MetaUrlCoverageAccumulator {
  key: string;
  normalizedDestinationUrl: string | null;
  rawDestinationUrlSample: string | null;
  status: Exclude<MetaUrlCoverageReviewStatus, "all">;
  reviewReasons: Set<string>;
  dates: Set<string>;
  metricKeys: Set<string>;
  adIds: Set<string>;
  campaignNames: Set<string>;
  adSetNames: Set<string>;
  adNames: Set<string>;
  trackingCodes: Set<string>;
  matchedChannelSlugs: Set<string>;
  matchedCountryCodes: Set<string>;
  matchedProductSlugs: Set<string>;
  matchedCanonicalAdGroupKeys: Set<string>;
  matchedAdGroupTuples: Map<string, MatchedAdGroupTuple>;
  exceptionAccumulators: Map<string, MetaUrlCoverageExceptionAccumulator>;
  adSpend: number;
  excludedAdSpend: number;
  impressions: number;
  clicks: number;
  outboundClicks: number | null;
  landingPageViews: number | null;
  latestRunStartedAt: string;
}

interface TotalsMetricAccumulator {
  metricKeys: Set<string>;
  adSpend: number;
  impressions: number;
  clicks: number;
  outboundClicks: number | null;
  landingPageViews: number | null;
}

interface MatchedAdGroupTuple {
  channelSlug: string;
  countryCode: string;
  productSlug: string;
  canonicalAdGroupKey: string;
}

interface MetaUrlCoverageExceptionAccumulator {
  exception: MetaUrlCoverageExceptionInput;
  metricKeys: Set<string>;
  dates: Set<string>;
  adIds: Set<string>;
  campaignNames: Set<string>;
  adSetNames: Set<string>;
  adSpend: number;
}

interface AttributionRevenueContext {
  revenueByTupleKey: ReadonlyMap<
    string,
    MetaUrlCoverageAttributionRevenueSummary
  >;
  revenueByBucketLabel: ReadonlyMap<
    string,
    readonly MetaUrlCoverageAttributionRevenueSummary[]
  >;
}

export function decodeMetaUrlCoverageFilters(
  searchParams: URLSearchParams,
  now: Date = new Date(),
): MetaUrlCoverageReviewFilters {
  const defaultTo: string = isoDateFromDate(now);
  const to: string = readIsoDate(searchParams.get("coverageTo")) ?? defaultTo;
  const defaultFrom: string = addIsoDays(to, -DEFAULT_LOOKBACK_DAYS);
  const from: string =
    readIsoDate(searchParams.get("coverageFrom")) ?? defaultFrom;
  const sorted = sortDateWindow(from, to);

  return {
    from: sorted.from,
    to: sorted.to,
    status: readCoverageStatus(searchParams.get("coverageStatus")),
    search: searchParams.get("coverageQ")?.trim() ?? "",
  };
}

export function metaUrlCoverageFiltersToSearchParams(
  filters: MetaUrlCoverageReviewFilters,
): URLSearchParams {
  const params = new URLSearchParams();
  params.set("coverageFrom", filters.from);
  params.set("coverageTo", filters.to);
  if (filters.status !== "all") params.set("coverageStatus", filters.status);
  if (filters.search.length > 0) params.set("coverageQ", filters.search);
  return params;
}

export function emptyMetaUrlCoverageReview(
  filters: MetaUrlCoverageReviewFilters,
): MetaUrlCoverageReview {
  const totals = emptyTotals();
  return {
    filters,
    rows: [],
    totals,
    coverageAlert: buildMetaUrlCoverageReviewAlert({
      filters,
      totals,
      hasDiagnostics: false,
      isTruncated: false,
      displayedRowLimit: MAX_REVIEW_ROWS,
    }),
    hasDiagnostics: false,
    isTruncated: false,
    isDiagnosticLimitReached: false,
    isRowLimitReached: false,
    displayedRowLimit: MAX_REVIEW_ROWS,
    latestRunStartedAt: null,
    statusOptions: META_URL_COVERAGE_STATUS_OPTIONS,
  };
}

export function buildMetaUrlCoverageReview(input: {
  filters: MetaUrlCoverageReviewFilters;
  diagnostics: readonly MetaUrlCoverageDiagnosticReviewInput[];
  attributionRevenueSummaries?: readonly MetaUrlCoverageAttributionRevenueSummary[];
  exceptions?: readonly MetaUrlCoverageExceptionInput[];
  isTruncated?: boolean;
  hasWindowDiagnostics?: boolean;
}): MetaUrlCoverageReview {
  const search = input.filters.search.toLowerCase();
  const accumulators = new Map<string, MetaUrlCoverageAccumulator>();
  const filteredDiagnostics: MetaUrlCoverageDiagnosticReviewInput[] = [];
  const exceptions = sortExceptionsForMatching(input.exceptions ?? []);
  let latestRunStartedAt: string | null = null;

  for (const diagnostic of input.diagnostics) {
    if (
      search.length > 0 &&
      !diagnosticMatchesSearch(diagnostic, search) &&
      !diagnosticMatchesExceptionSearch(diagnostic, exceptions, search)
    ) {
      continue;
    }

    filteredDiagnostics.push(diagnostic);
    const accumulator = findOrCreateAccumulator(accumulators, diagnostic);
    addDiagnosticToAccumulator(accumulator, diagnostic, exceptions);
    const startedAt: string = isoDateTimeFromValue(diagnostic.runStartedAt);
    if (latestRunStartedAt === null || startedAt > latestRunStartedAt) {
      latestRunStartedAt = startedAt;
    }
  }

  const revenueContext = buildAttributionRevenueContext(
    input.attributionRevenueSummaries ?? [],
  );
  const unfilteredRows: MetaUrlCoverageReviewRow[] = [...accumulators.values()]
    .map((accumulator: MetaUrlCoverageAccumulator): MetaUrlCoverageReviewRow =>
      accumulatorToRow(accumulator, revenueContext),
    )
    .filter((row: MetaUrlCoverageReviewRow): boolean => {
      return (
        input.filters.status === "all" || row.status === input.filters.status
      );
    })
    .sort(compareCoverageRows);

  const rows = unfilteredRows.slice(0, MAX_REVIEW_ROWS);
  const isRowLimitReached: boolean = unfilteredRows.length > rows.length;
  const isDiagnosticLimitReached: boolean = Boolean(input.isTruncated);
  const totals = buildTotals(unfilteredRows, filteredDiagnostics, exceptions);
  const isTruncated = isDiagnosticLimitReached || isRowLimitReached;
  const hasDiagnostics =
    input.hasWindowDiagnostics ?? input.diagnostics.length > 0;

  return {
    filters: input.filters,
    rows,
    totals,
    coverageAlert: buildMetaUrlCoverageReviewAlert({
      filters: input.filters,
      totals,
      hasDiagnostics,
      isTruncated,
      displayedRowLimit: MAX_REVIEW_ROWS,
    }),
    hasDiagnostics,
    isTruncated,
    isDiagnosticLimitReached,
    isRowLimitReached,
    displayedRowLimit: MAX_REVIEW_ROWS,
    latestRunStartedAt,
    statusOptions: META_URL_COVERAGE_STATUS_OPTIONS,
  };
}

export function metaUrlCoverageStatusLabel(
  status: Exclude<MetaUrlCoverageReviewStatus, "all">,
): string {
  switch (status) {
    case "mapped":
      return "Mapped";
    case "intentionally_separate":
      return "Intentionally separate";
    case "product_mapped_only":
      return "Product mapped only";
    case "unmapped":
      return "Unmapped";
    case "needs_review":
      return "Needs review";
  }
}

export function readMetaUrlCoverageRowKey(
  searchParams: URLSearchParams,
): string | null {
  const value = searchParams.get("coverageRow")?.trim() ?? "";
  if (value.length === 0 || value.length > 4_000) return null;
  return value;
}

export function buildMetaUrlCoverageDecisionChecklist(
  diagnostics: readonly MetaUrlCoverageDiagnosticDetail[],
): MetaUrlCoverageDecisionStep[] {
  const hasUrlEvidence = diagnostics.some(
    (diagnostic: MetaUrlCoverageDiagnosticDetail): boolean => {
      return (
        diagnostic.normalizedDestinationUrl !== null ||
        diagnostic.rawDestinationUrlSample !== null
      );
    },
  );
  const diagnosticsWithProduct = diagnostics.filter(
    (diagnostic: MetaUrlCoverageDiagnosticDetail): boolean => {
      return diagnostic.productMatchCandidates.length > 0;
    },
  );
  const diagnosticsWithSingleAdGroup = diagnostics.filter(
    (diagnostic: MetaUrlCoverageDiagnosticDetail): boolean => {
      return diagnostic.adGroupMatchCandidates.length === 1;
    },
  );

  return [
    {
      label: "Destination URL extracted",
      passed: hasUrlEvidence,
      detail: hasUrlEvidence
        ? `${diagnostics.length} persisted diagnostic row${pluralSuffix(diagnostics.length)} carries URL evidence.`
        : "No URL was persisted for this diagnostic row.",
    },
    {
      label: "Product bucket matched",
      passed:
        diagnostics.length > 0 &&
        diagnosticsWithProduct.length === diagnostics.length,
      detail:
        diagnosticsWithProduct.length === diagnostics.length
          ? "Every persisted URL candidate had a product mapping at ingest time."
          : `${diagnosticsWithProduct.length} of ${diagnostics.length} persisted diagnostic row${pluralSuffix(diagnostics.length)} had a product mapping at ingest time.`,
    },
    {
      label: "Ad-group bucket resolved",
      passed:
        diagnostics.length > 0 &&
        diagnosticsWithSingleAdGroup.length === diagnostics.length,
      detail:
        diagnosticsWithSingleAdGroup.length === diagnostics.length
          ? "Every persisted URL candidate resolved to exactly one effective ad-group mapping."
          : `${diagnosticsWithSingleAdGroup.length} of ${diagnostics.length} persisted diagnostic row${pluralSuffix(diagnostics.length)} resolved to exactly one effective ad-group mapping.`,
    },
  ];
}

export function metaUrlCoverageCurrentStateDescription(input: {
  currentMatchStatus: MetaUrlCoverageDiagnosticDetail["matchStatus"];
  historicalMatchStatuses: readonly MetaUrlCoverageDiagnosticDetail["matchStatus"][];
  isHistoricalSummaryTruncated: boolean;
}): string {
  if (input.isHistoricalSummaryTruncated) {
    return "Historical evidence exceeds the review summary limit, so current mappings cannot be compared to the complete ingest-time result. Narrow the coverage window.";
  }
  if (input.historicalMatchStatuses.length !== 1) {
    return "Historical evidence contains multiple ingest-time results. Current mappings are shown for today, not compared to one historical status.";
  }
  const historicalMatchStatus = input.historicalMatchStatuses[0];
  if (historicalMatchStatus === input.currentMatchStatus) {
    return "Current mappings agree with the ingest-time status for this URL.";
  }
  return "Current mappings differ from the ingest-time result; the next ingest run will use this current result.";
}

export function buildMetaUrlCoverageInvestigationLinks(input: {
  rawDestinationUrlSample: string | null;
}): MetaUrlCoverageInvestigationLink[] {
  const links: MetaUrlCoverageInvestigationLink[] = [];
  if (input.rawDestinationUrlSample !== null) {
    links.push({
      label: "Open raw landing URL",
      href: input.rawDestinationUrlSample,
    });
  }
  links.push({
    label: "Open Amazon Attribution console",
    href: "https://advertising.amazon.com/attribution",
  });
  return links;
}

export function metaUrlCoverageReviewGuidance(
  status: Exclude<MetaUrlCoverageReviewStatus, "all">,
): string {
  switch (status) {
    case "unmapped":
      return "Confirm the creative landing URL in Ads Manager, then create or restore the destination URL mapping before the next ingest run.";
    case "product_mapped_only":
      return "The product mapping is present, but Attribution impact needs an effective Meta ad-group URL mapping for this date.";
    case "mapped":
      return "The persisted evidence resolved deterministically. Compare it with the current-state check before changing a mapping.";
    case "intentionally_separate":
      return "Confirm the URL should remain separate from the primary product campaign before changing its reporting bucket.";
    case "needs_review":
      return "Historical evidence has unresolved or conflicting mapping signals. Review the URL, candidates, and current-state check before changing a mapping.";
  }
}

export function parseMetaUrlCoverageProductMatchCandidates(
  value: unknown,
): MetaUrlCoverageDiagnosticDetail["productMatchCandidates"] {
  if (!Array.isArray(value)) return [];
  const candidates: MetaUrlCoverageDiagnosticDetail["productMatchCandidates"] =
    [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    const mappingId = item["mappingId"];
    const channelSlug = item["channelSlug"];
    const countryCode = item["countryCode"];
    const productSlug = item["productSlug"];
    const label = item["label"];
    if (
      typeof mappingId !== "string" ||
      typeof channelSlug !== "string" ||
      typeof countryCode !== "string" ||
      typeof productSlug !== "string" ||
      typeof label !== "string"
    ) {
      continue;
    }
    candidates.push({
      mappingId,
      channelSlug,
      countryCode,
      productSlug,
      label,
    });
  }
  return candidates;
}

export function parseMetaUrlCoverageAdGroupMatchCandidates(
  value: unknown,
): MetaUrlCoverageDiagnosticDetail["adGroupMatchCandidates"] {
  if (!Array.isArray(value)) return [];
  const candidates: MetaUrlCoverageDiagnosticDetail["adGroupMatchCandidates"] =
    [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    const channelSlug = item["channelSlug"];
    const countryCode = item["countryCode"];
    const productSlug = item["productSlug"];
    const canonicalAdGroupKey = item["canonicalAdGroupKey"];
    const campaignName = item["campaignName"];
    const adGroupName = item["adGroupName"];
    const effectiveFrom = item["effectiveFrom"];
    const label = item["label"];
    const uniqueUrlId = item["uniqueUrlId"];
    if (
      typeof channelSlug !== "string" ||
      typeof countryCode !== "string" ||
      typeof productSlug !== "string" ||
      typeof canonicalAdGroupKey !== "string" ||
      typeof campaignName !== "string" ||
      typeof adGroupName !== "string" ||
      typeof effectiveFrom !== "string" ||
      (label !== null && typeof label !== "string") ||
      (uniqueUrlId !== null && typeof uniqueUrlId !== "string")
    ) {
      continue;
    }
    candidates.push({
      channelSlug,
      countryCode,
      productSlug,
      canonicalAdGroupKey,
      campaignName,
      adGroupName,
      effectiveFrom,
      label,
      uniqueUrlId,
    });
  }
  return candidates;
}

function findOrCreateAccumulator(
  accumulators: Map<string, MetaUrlCoverageAccumulator>,
  diagnostic: MetaUrlCoverageDiagnosticReviewInput,
): MetaUrlCoverageAccumulator {
  const key: string = coverageUrlKey(diagnostic);
  const existing: MetaUrlCoverageAccumulator | undefined =
    accumulators.get(key);
  if (existing !== undefined) return existing;

  const created: MetaUrlCoverageAccumulator = {
    key,
    normalizedDestinationUrl: diagnostic.normalizedDestinationUrl,
    rawDestinationUrlSample: diagnostic.rawDestinationUrlSample,
    status: diagnosticStatusToReviewStatus(diagnostic),
    reviewReasons: new Set(),
    dates: new Set(),
    metricKeys: new Set(),
    adIds: new Set(),
    campaignNames: new Set(),
    adSetNames: new Set(),
    adNames: new Set(),
    trackingCodes: new Set(),
    matchedChannelSlugs: new Set(),
    matchedCountryCodes: new Set(),
    matchedProductSlugs: new Set(),
    matchedCanonicalAdGroupKeys: new Set(),
    matchedAdGroupTuples: new Map(),
    exceptionAccumulators: new Map(),
    adSpend: 0,
    excludedAdSpend: 0,
    impressions: 0,
    clicks: 0,
    outboundClicks: null,
    landingPageViews: null,
    latestRunStartedAt: isoDateTimeFromValue(diagnostic.runStartedAt),
  };
  accumulators.set(key, created);
  return created;
}

function addDiagnosticToAccumulator(
  accumulator: MetaUrlCoverageAccumulator,
  diagnostic: MetaUrlCoverageDiagnosticReviewInput,
  exceptions: readonly MetaUrlCoverageExceptionInput[],
): void {
  const exception = findMatchingException(diagnostic, exceptions);
  const adjustedDiagnostic =
    exception === null
      ? diagnostic
      : applyExceptionToDiagnostic(diagnostic, exception);
  const nextStatus: Exclude<MetaUrlCoverageReviewStatus, "all"> =
    diagnosticStatusToReviewStatus(adjustedDiagnostic);
  if (statusPriority(nextStatus) > statusPriority(accumulator.status)) {
    accumulator.status = nextStatus;
  }

  if (exception === null) {
    addNonEmpty(accumulator.reviewReasons, diagnostic.reviewReason);
  } else {
    addExceptionToAccumulator(accumulator, exception, diagnostic);
  }
  addNonEmpty(accumulator.dates, diagnostic.date);
  addNonEmpty(accumulator.adIds, diagnostic.adId);
  addNonEmpty(accumulator.campaignNames, diagnostic.campaignName);
  addNonEmpty(accumulator.adSetNames, diagnostic.adSetName);
  addNonEmpty(accumulator.adNames, diagnostic.adName);
  addTrackingCodes(accumulator.trackingCodes, diagnostic.adName);
  addNullable(
    accumulator.matchedChannelSlugs,
    adjustedDiagnostic.matchedChannelSlug,
  );
  addNullable(
    accumulator.matchedCountryCodes,
    adjustedDiagnostic.matchedCountryCode,
  );
  addNullable(
    accumulator.matchedProductSlugs,
    adjustedDiagnostic.matchedProductSlug,
  );
  addNullable(
    accumulator.matchedCanonicalAdGroupKeys,
    adjustedDiagnostic.matchedCanonicalAdGroupKey,
  );
  addMatchedAdGroupTuple(accumulator.matchedAdGroupTuples, adjustedDiagnostic);

  const startedAt: string = isoDateTimeFromValue(diagnostic.runStartedAt);
  if (startedAt > accumulator.latestRunStartedAt) {
    accumulator.latestRunStartedAt = startedAt;
  }

  const metricKey: string = `${diagnostic.ingestRunId}\0${diagnostic.date}\0${diagnostic.adId}`;
  if (accumulator.metricKeys.has(metricKey)) return;
  accumulator.metricKeys.add(metricKey);

  if (exception?.resolutionType === "exclude") {
    accumulator.excludedAdSpend += parseNullableNumber(diagnostic.adSpend) ?? 0;
    return;
  }

  accumulator.adSpend += parseNullableNumber(diagnostic.adSpend) ?? 0;
  accumulator.impressions += diagnostic.impressions;
  accumulator.clicks += diagnostic.clicks;
  accumulator.outboundClicks = addNullableToPresentTotal(
    accumulator.outboundClicks,
    diagnostic.outboundClicks,
  );
  accumulator.landingPageViews = addNullableToPresentTotal(
    accumulator.landingPageViews,
    diagnostic.landingPageViews,
  );
}

function accumulatorToRow(
  accumulator: MetaUrlCoverageAccumulator,
  revenueContext: AttributionRevenueContext,
): MetaUrlCoverageReviewRow {
  if (isFullyExceptionResolved(accumulator)) {
    accumulator.status = "mapped";
  } else {
    applyDerivedReviewChecks(accumulator, revenueContext);
  }
  const dates: string[] = sortedValues(accumulator.dates);
  const firstDate: string = dates[0] ?? "";
  const lastDate: string = dates[dates.length - 1] ?? firstDate;

  return {
    key: accumulator.key,
    normalizedDestinationUrl: accumulator.normalizedDestinationUrl,
    rawDestinationUrlSample: accumulator.rawDestinationUrlSample,
    displayUrl:
      accumulator.normalizedDestinationUrl ??
      accumulator.rawDestinationUrlSample ??
      MISSING_URL_LABEL,
    status: accumulator.status,
    statusLabel: metaUrlCoverageStatusLabel(accumulator.status),
    reviewReasons: sortedValues(accumulator.reviewReasons),
    firstDate,
    lastDate,
    adSpend: accumulator.adSpend,
    impressions: accumulator.impressions,
    clicks: accumulator.clicks,
    outboundClicks: accumulator.outboundClicks,
    landingPageViews: accumulator.landingPageViews,
    adCount: accumulator.adIds.size,
    adIds: sortedValues(accumulator.adIds),
    campaignNames: sortedValues(accumulator.campaignNames),
    adSetNames: sortedValues(accumulator.adSetNames),
    adNames: sortedValues(accumulator.adNames),
    matchedChannelSlugs: sortedValues(accumulator.matchedChannelSlugs),
    matchedCountryCodes: sortedValues(accumulator.matchedCountryCodes),
    matchedProductSlugs: sortedValues(accumulator.matchedProductSlugs),
    matchedCanonicalAdGroupKeys: sortedValues(
      accumulator.matchedCanonicalAdGroupKeys,
    ),
    exceptionCount: accumulator.exceptionAccumulators.size,
    adjustedExceptionCount: countAdjustedExceptions(accumulator),
    excludedAdSpend: accumulator.excludedAdSpend,
    exceptions: sortedExceptionSummaries(accumulator.exceptionAccumulators),
    latestRunStartedAt: accumulator.latestRunStartedAt,
  };
}

function findMatchingException(
  diagnostic: MetaUrlCoverageDiagnosticReviewInput,
  exceptions: readonly MetaUrlCoverageExceptionInput[],
): MetaUrlCoverageExceptionInput | null {
  for (const exception of exceptions) {
    if (!exceptionMatchesDiagnostic(exception, diagnostic)) continue;
    return exception;
  }
  return null;
}

function sortExceptionsForMatching(
  exceptions: readonly MetaUrlCoverageExceptionInput[],
): MetaUrlCoverageExceptionInput[] {
  return [...exceptions].sort(
    (
      left: MetaUrlCoverageExceptionInput,
      right: MetaUrlCoverageExceptionInput,
    ): number => {
      const specificityDelta =
        exceptionSpecificity(right) - exceptionSpecificity(left);
      if (specificityDelta !== 0) return specificityDelta;
      const dateWindowDelta =
        exceptionDateWindowDays(left) - exceptionDateWindowDays(right);
      if (dateWindowDelta !== 0) return dateWindowDelta;
      return isoDateTimeFromValue(right.createdAt).localeCompare(
        isoDateTimeFromValue(left.createdAt),
      );
    },
  );
}

function exceptionSpecificity(
  exception: MetaUrlCoverageExceptionInput,
): number {
  let specificity = 0;
  if (exception.normalizedDestinationUrl !== null) specificity += 1;
  if (exception.campaignName !== null) specificity += 1;
  if (exception.adSetName !== null) specificity += 1;
  if (exception.adId !== null) specificity += 1;
  return specificity;
}

function exceptionDateWindowDays(
  exception: MetaUrlCoverageExceptionInput,
): number {
  const startsOn = new Date(`${exception.startsOn}T00:00:00.000Z`).getTime();
  const endsOn = new Date(`${exception.endsOn}T00:00:00.000Z`).getTime();
  if (Number.isNaN(startsOn) || Number.isNaN(endsOn))
    return Number.MAX_SAFE_INTEGER;
  return Math.max(1, Math.round((endsOn - startsOn) / 86_400_000) + 1);
}

function exceptionMatchesDiagnostic(
  exception: MetaUrlCoverageExceptionInput,
  diagnostic: MetaUrlCoverageDiagnosticReviewInput,
): boolean {
  if (
    diagnostic.date < exception.startsOn ||
    diagnostic.date > exception.endsOn
  ) {
    return false;
  }
  if (
    exception.normalizedDestinationUrl !== null &&
    exception.normalizedDestinationUrl !== diagnostic.normalizedDestinationUrl
  ) {
    return false;
  }
  if (
    exception.campaignName !== null &&
    exception.campaignName !== diagnostic.campaignName
  ) {
    return false;
  }
  if (
    exception.adSetName !== null &&
    exception.adSetName !== diagnostic.adSetName
  ) {
    return false;
  }
  if (exception.adId !== null && exception.adId !== diagnostic.adId) {
    return false;
  }
  return true;
}

function diagnosticMatchesExceptionSearch(
  diagnostic: MetaUrlCoverageDiagnosticReviewInput,
  exceptions: readonly MetaUrlCoverageExceptionInput[],
  search: string,
): boolean {
  for (const exception of exceptions) {
    if (!exceptionMatchesDiagnostic(exception, diagnostic)) continue;
    if (exception.reason.toLowerCase().includes(search)) return true;
    if (exception.createdByEmail?.toLowerCase().includes(search) === true) {
      return true;
    }
  }
  return false;
}

function applyExceptionToDiagnostic(
  diagnostic: MetaUrlCoverageDiagnosticReviewInput,
  exception: MetaUrlCoverageExceptionInput,
): MetaUrlCoverageDiagnosticReviewInput {
  if (exception.resolutionType === "override") {
    return {
      ...diagnostic,
      matchStatus: "ad_group_matched",
      matchedProductSlug:
        exception.overrideProductSlug ?? diagnostic.matchedProductSlug,
      matchedCanonicalAdGroupKey:
        exception.overrideCanonicalAdGroupKey ??
        diagnostic.matchedCanonicalAdGroupKey,
      reviewReason: exception.reason,
    };
  }

  return {
    ...diagnostic,
    matchStatus:
      diagnostic.matchedProductSlug === null &&
      diagnostic.matchedCanonicalAdGroupKey === null
        ? "matched"
        : diagnostic.matchStatus,
    reviewReason: exception.reason,
  };
}

function addExceptionToAccumulator(
  accumulator: MetaUrlCoverageAccumulator,
  exception: MetaUrlCoverageExceptionInput,
  diagnostic: MetaUrlCoverageDiagnosticReviewInput,
): void {
  accumulator.reviewReasons.add(exceptionReasonLabel(exception));
  const existing = accumulator.exceptionAccumulators.get(exception.id);
  const exceptionAccumulator =
    existing ?? createExceptionAccumulator(exception);
  if (existing === undefined) {
    accumulator.exceptionAccumulators.set(exception.id, exceptionAccumulator);
  }

  const metricKey = `${diagnostic.ingestRunId}\0${diagnostic.date}\0${diagnostic.adId}`;
  if (exceptionAccumulator.metricKeys.has(metricKey)) return;
  exceptionAccumulator.metricKeys.add(metricKey);
  exceptionAccumulator.adSpend += parseNullableNumber(diagnostic.adSpend) ?? 0;
  addNonEmpty(exceptionAccumulator.dates, diagnostic.date);
  addNonEmpty(exceptionAccumulator.adIds, diagnostic.adId);
  addNonEmpty(exceptionAccumulator.campaignNames, diagnostic.campaignName);
  addNonEmpty(exceptionAccumulator.adSetNames, diagnostic.adSetName);
}

function createExceptionAccumulator(
  exception: MetaUrlCoverageExceptionInput,
): MetaUrlCoverageExceptionAccumulator {
  return {
    exception,
    metricKeys: new Set(),
    dates: new Set(),
    adIds: new Set(),
    campaignNames: new Set(),
    adSetNames: new Set(),
    adSpend: 0,
  };
}

function exceptionReasonLabel(
  exception: MetaUrlCoverageExceptionInput,
): string {
  switch (exception.resolutionType) {
    case "reviewed":
      return `Reviewed exception: ${exception.reason}`;
    case "override":
      return `Override exception: ${exception.reason}`;
    case "exclude":
      return `Exclude exception: ${exception.reason}`;
  }
}

function isFullyExceptionResolved(
  accumulator: MetaUrlCoverageAccumulator,
): boolean {
  if (accumulator.exceptionAccumulators.size === 0) return false;
  const coveredMetricKeys = new Set<string>();
  for (const exception of accumulator.exceptionAccumulators.values()) {
    for (const metricKey of exception.metricKeys) {
      coveredMetricKeys.add(metricKey);
    }
  }
  for (const metricKey of accumulator.metricKeys) {
    if (!coveredMetricKeys.has(metricKey)) return false;
  }
  return true;
}

function countAdjustedExceptions(
  accumulator: MetaUrlCoverageAccumulator,
): number {
  let count = 0;
  for (const exception of accumulator.exceptionAccumulators.values()) {
    if (exception.exception.resolutionType !== "reviewed") count += 1;
  }
  return count;
}

function sortedExceptionSummaries(
  accumulators: ReadonlyMap<string, MetaUrlCoverageExceptionAccumulator>,
): MetaUrlCoverageExceptionSummary[] {
  return [...accumulators.values()]
    .map(exceptionAccumulatorToSummary)
    .sort(
      (
        left: MetaUrlCoverageExceptionSummary,
        right: MetaUrlCoverageExceptionSummary,
      ): number => left.createdAt.localeCompare(right.createdAt),
    );
}

function exceptionAccumulatorToSummary(
  accumulator: MetaUrlCoverageExceptionAccumulator,
): MetaUrlCoverageExceptionSummary {
  const dates = sortedValues(accumulator.dates);
  const firstDate = dates[0] ?? accumulator.exception.startsOn;
  return {
    id: accumulator.exception.id,
    resolutionType: accumulator.exception.resolutionType,
    reason: accumulator.exception.reason,
    createdByEmail: accumulator.exception.createdByEmail,
    createdAt: isoDateTimeFromValue(accumulator.exception.createdAt),
    adSpend: accumulator.adSpend,
    firstDate,
    lastDate: dates[dates.length - 1] ?? firstDate,
    adIds: sortedValues(accumulator.adIds),
    campaignNames: sortedValues(accumulator.campaignNames),
    adSetNames: sortedValues(accumulator.adSetNames),
    overrideProductSlug: accumulator.exception.overrideProductSlug,
    overrideCanonicalAdGroupKey:
      accumulator.exception.overrideCanonicalAdGroupKey,
  };
}

function buildTotals(
  rows: readonly MetaUrlCoverageReviewRow[],
  diagnostics: readonly MetaUrlCoverageDiagnosticReviewInput[],
  exceptions: readonly MetaUrlCoverageExceptionInput[],
): MetaUrlCoverageReviewTotals {
  const totals: MetaUrlCoverageReviewTotals = emptyTotals();
  const rowKeys = new Set(rows.map((row) => row.key));
  const metricAccumulator = emptyTotalsMetricAccumulator();

  for (const row of rows) {
    totals.urlCount += 1;

    if (row.status === "mapped") totals.mappedCount += 1;
    if (row.status === "intentionally_separate") {
      totals.intentionallySeparateCount += 1;
    }
    if (row.status === "product_mapped_only") {
      totals.productMappedOnlyCount += 1;
    }
    if (row.status === "unmapped") totals.unmappedCount += 1;
    if (row.status === "needs_review") totals.needsReviewCount += 1;
    totals.exceptionCount += row.exceptionCount;
    totals.adjustedExceptionCount += row.adjustedExceptionCount;
    totals.excludedAdSpend += row.excludedAdSpend;
  }

  for (const diagnostic of diagnostics) {
    if (!rowKeys.has(coverageUrlKey(diagnostic))) continue;
    const exception = findMatchingException(diagnostic, exceptions);
    if (exception?.resolutionType === "exclude") continue;
    addDiagnosticToTotals(metricAccumulator, diagnostic);
  }

  totals.adSpend = metricAccumulator.adSpend;
  totals.impressions = metricAccumulator.impressions;
  totals.clicks = metricAccumulator.clicks;
  totals.outboundClicks = metricAccumulator.outboundClicks;
  totals.landingPageViews = metricAccumulator.landingPageViews;

  return totals;
}

function emptyTotalsMetricAccumulator(): TotalsMetricAccumulator {
  return {
    metricKeys: new Set(),
    adSpend: 0,
    impressions: 0,
    clicks: 0,
    outboundClicks: null,
    landingPageViews: null,
  };
}

function addDiagnosticToTotals(
  accumulator: TotalsMetricAccumulator,
  diagnostic: MetaUrlCoverageDiagnosticReviewInput,
): void {
  const metricKey: string = `${diagnostic.ingestRunId}\0${diagnostic.date}\0${diagnostic.adId}`;
  if (accumulator.metricKeys.has(metricKey)) return;
  accumulator.metricKeys.add(metricKey);

  accumulator.adSpend += parseNullableNumber(diagnostic.adSpend) ?? 0;
  accumulator.impressions += diagnostic.impressions;
  accumulator.clicks += diagnostic.clicks;
  accumulator.outboundClicks = addNullableToPresentTotal(
    accumulator.outboundClicks,
    diagnostic.outboundClicks,
  );
  accumulator.landingPageViews = addNullableToPresentTotal(
    accumulator.landingPageViews,
    diagnostic.landingPageViews,
  );
}

function emptyTotals(): MetaUrlCoverageReviewTotals {
  return {
    urlCount: 0,
    adSpend: 0,
    impressions: 0,
    clicks: 0,
    outboundClicks: null,
    landingPageViews: null,
    mappedCount: 0,
    intentionallySeparateCount: 0,
    productMappedOnlyCount: 0,
    unmappedCount: 0,
    needsReviewCount: 0,
    exceptionCount: 0,
    adjustedExceptionCount: 0,
    excludedAdSpend: 0,
  };
}

function diagnosticStatusToReviewStatus(
  diagnostic: MetaUrlCoverageDiagnosticReviewInput,
): Exclude<MetaUrlCoverageReviewStatus, "all"> {
  if (diagnostic.normalizedDestinationUrl === null) return "needs_review";

  switch (diagnostic.matchStatus) {
    case "ad_group_matched":
    case "matched":
      return "mapped";
    case "product_only":
      return "product_mapped_only";
    case "unmapped":
      return "unmapped";
    case "ambiguous":
      return "needs_review";
  }
}

function applyDerivedReviewChecks(
  accumulator: MetaUrlCoverageAccumulator,
  revenueContext: AttributionRevenueContext,
): void {
  addProductOnlyReviewReason(accumulator);
  applySeparateTrafficCheck(accumulator);
  applyStaleKeyCheck(accumulator, revenueContext);
  applySharedTrackingCodeCheck(accumulator);
}

function addProductOnlyReviewReason(
  accumulator: MetaUrlCoverageAccumulator,
): void {
  if (accumulator.status !== "product_mapped_only") return;
  accumulator.reviewReasons.add(PRODUCT_ONLY_REVIEW_REASON);
}

function applySeparateTrafficCheck(
  accumulator: MetaUrlCoverageAccumulator,
): void {
  if (!hasSeparateTrafficSignal(accumulator)) return;

  if (hasIntentionalSeparateSignal(accumulator)) {
    if (setIntentionallySeparateStatus(accumulator)) {
      accumulator.reviewReasons.add(INTENTIONALLY_SEPARATE_REVIEW_REASON);
      return;
    }
    accumulator.reviewReasons.add(SEPARATE_TRAFFIC_REVIEW_REASON);
    return;
  }

  setStatusIfHigherPriority(accumulator, "needs_review");
  accumulator.reviewReasons.add(SEPARATE_TRAFFIC_REVIEW_REASON);
}

function applyStaleKeyCheck(
  accumulator: MetaUrlCoverageAccumulator,
  revenueContext: AttributionRevenueContext,
): void {
  for (const tuple of accumulator.matchedAdGroupTuples.values()) {
    const currentRevenue = revenueContext.revenueByTupleKey.get(
      matchedAdGroupTupleKey(tuple),
    );
    if (currentRevenue !== undefined && currentRevenue.revenueWithBrb > 0) {
      continue;
    }

    const alternate = findRevenueAlternateForMappedKey(tuple, revenueContext);
    if (alternate === null) continue;

    setStatusIfHigherPriority(accumulator, "needs_review");
    accumulator.reviewReasons.add(
      `${STALE_KEY_REVIEW_REASON_PREFIX}, while ${alternate.canonicalAdGroupKey} has revenue for the same product and ad-group label. Review whether the URL mapping points to a stale campaign key.`,
    );
  }
}

function applySharedTrackingCodeCheck(
  accumulator: MetaUrlCoverageAccumulator,
): void {
  if (accumulator.trackingCodes.size < 2) return;

  const trackingCodes = sortedValues(accumulator.trackingCodes);
  setStatusIfHigherPriority(accumulator, "needs_review");
  accumulator.reviewReasons.add(
    `${SHARED_TRACKING_CODE_REVIEW_REASON_PREFIX} (${trackingCodes.join(
      ", ",
    )}); confirm which reporting bucket should own the spend.`,
  );
}

function setStatusIfHigherPriority(
  accumulator: MetaUrlCoverageAccumulator,
  status: Exclude<MetaUrlCoverageReviewStatus, "all">,
): void {
  if (statusPriority(status) > statusPriority(accumulator.status)) {
    accumulator.status = status;
  }
}

function setIntentionallySeparateStatus(
  accumulator: MetaUrlCoverageAccumulator,
): boolean {
  if (
    accumulator.status === "mapped" ||
    accumulator.status === "product_mapped_only"
  ) {
    accumulator.status = "intentionally_separate";
    return true;
  }
  return false;
}

function findRevenueAlternateForMappedKey(
  tuple: MatchedAdGroupTuple,
  revenueContext: AttributionRevenueContext,
): MetaUrlCoverageAttributionRevenueSummary | null {
  const bucketKey = attributionRevenueBucketKey({
    channelSlug: tuple.channelSlug,
    countryCode: tuple.countryCode,
    productSlug: tuple.productSlug,
    label: canonicalAdGroupLabel(tuple.canonicalAdGroupKey),
  });
  const summaries = revenueContext.revenueByBucketLabel.get(bucketKey) ?? [];
  const alternate = summaries.find(
    (summary: MetaUrlCoverageAttributionRevenueSummary): boolean => {
      return (
        summary.canonicalAdGroupKey !== tuple.canonicalAdGroupKey &&
        summary.revenueWithBrb > 0
      );
    },
  );
  return alternate ?? null;
}

function buildAttributionRevenueContext(
  summaries: readonly MetaUrlCoverageAttributionRevenueSummary[],
): AttributionRevenueContext {
  const revenueByTupleKey = new Map<
    string,
    MetaUrlCoverageAttributionRevenueSummary
  >();
  const revenueByBucketLabel = new Map<
    string,
    MetaUrlCoverageAttributionRevenueSummary[]
  >();

  for (const summary of summaries) {
    if (
      summary.channelSlug === null ||
      summary.countryCode === null ||
      summary.productSlug === null
    ) {
      continue;
    }

    const tupleKey = matchedAdGroupTupleKey({
      channelSlug: summary.channelSlug,
      countryCode: summary.countryCode,
      productSlug: summary.productSlug,
      canonicalAdGroupKey: summary.canonicalAdGroupKey,
    });
    const existing = revenueByTupleKey.get(tupleKey);
    if (
      existing === undefined ||
      summary.revenueWithBrb > existing.revenueWithBrb
    ) {
      revenueByTupleKey.set(tupleKey, summary);
    }

    const bucketKey = attributionRevenueBucketKey({
      channelSlug: summary.channelSlug,
      countryCode: summary.countryCode,
      productSlug: summary.productSlug,
      label: canonicalAdGroupLabel(summary.canonicalAdGroupKey),
    });
    const bucketSummaries = revenueByBucketLabel.get(bucketKey) ?? [];
    bucketSummaries.push(summary);
    revenueByBucketLabel.set(bucketKey, bucketSummaries);
  }

  return { revenueByTupleKey, revenueByBucketLabel };
}

function attributionRevenueBucketKey(input: {
  channelSlug: string;
  countryCode: string;
  productSlug: string;
  label: string;
}): string {
  return [
    input.channelSlug,
    input.countryCode,
    input.productSlug,
    input.label,
  ].join("\0");
}

function canonicalAdGroupLabel(canonicalAdGroupKey: string): string {
  const pipeDelimiterIndex = canonicalAdGroupKey.lastIndexOf("|");
  if (pipeDelimiterIndex !== -1) {
    return canonicalAdGroupKey.slice(pipeDelimiterIndex + 1);
  }

  const legacyDelimiterIndex = canonicalAdGroupKey.lastIndexOf("::");
  if (legacyDelimiterIndex !== -1) {
    return canonicalAdGroupKey.slice(legacyDelimiterIndex + 2);
  }

  return canonicalAdGroupKey;
}

function hasSeparateTrafficSignal(
  accumulator: MetaUrlCoverageAccumulator,
): boolean {
  return accumulatorSignalValues(accumulator).some((value: string): boolean =>
    SEPARATE_TRAFFIC_PATTERN.test(value),
  );
}

function hasIntentionalSeparateSignal(
  accumulator: MetaUrlCoverageAccumulator,
): boolean {
  if (accumulator.matchedProductSlugs.size === 0) return false;
  return [...accumulator.reviewReasons].some((value: string): boolean =>
    isConfirmedSeparateReason(value),
  );
}

function isConfirmedSeparateReason(value: string): boolean {
  const normalized = value.toLowerCase();
  if (
    normalized.includes("not confirmed") ||
    normalized.includes("confirmed not") ||
    normalized.includes("unconfirmed") ||
    /\b(?:not|never|no|do not|don't)\b.{0,40}\bseparate\b/.test(normalized)
  ) {
    return false;
  }
  return (
    normalized.includes("intentionally separate") ||
    normalized.includes("confirmed separate") ||
    (normalized.includes("marketing confirmed") &&
      normalized.includes("separate"))
  );
}

function accumulatorSignalValues(
  accumulator: MetaUrlCoverageAccumulator,
): string[] {
  return [
    accumulator.normalizedDestinationUrl,
    accumulator.rawDestinationUrlSample,
    ...accumulator.reviewReasons,
    ...accumulator.campaignNames,
    ...accumulator.adSetNames,
    ...accumulator.adNames,
    ...accumulator.matchedCanonicalAdGroupKeys,
  ].filter((value: string | null): value is string => value !== null);
}

function statusPriority(
  status: Exclude<MetaUrlCoverageReviewStatus, "all">,
): number {
  switch (status) {
    case "mapped":
      return 1;
    case "intentionally_separate":
      return 2;
    case "product_mapped_only":
      return 3;
    case "unmapped":
      return 4;
    case "needs_review":
      return 5;
  }
}

function compareCoverageRows(
  left: MetaUrlCoverageReviewRow,
  right: MetaUrlCoverageReviewRow,
): number {
  if (left.status !== right.status) {
    return statusPriority(right.status) - statusPriority(left.status);
  }
  if (left.adSpend !== right.adSpend) return right.adSpend - left.adSpend;
  return left.displayUrl.localeCompare(right.displayUrl);
}

function diagnosticMatchesSearch(
  diagnostic: MetaUrlCoverageDiagnosticReviewInput,
  search: string,
): boolean {
  return [
    diagnostic.normalizedDestinationUrl,
    diagnostic.rawDestinationUrlSample,
    diagnostic.campaignName,
    diagnostic.adSetName,
    diagnostic.adName,
    diagnostic.matchedChannelSlug,
    diagnostic.matchedCountryCode,
    diagnostic.matchedProductSlug,
    diagnostic.matchedCanonicalAdGroupKey,
    diagnostic.reviewReason,
  ].some((value: string | null): boolean => {
    return value?.toLowerCase().includes(search) ?? false;
  });
}

function coverageUrlKey(
  diagnostic: MetaUrlCoverageDiagnosticReviewInput,
): string {
  if (diagnostic.normalizedDestinationUrl !== null) {
    return diagnostic.normalizedDestinationUrl;
  }
  if (diagnostic.rawDestinationUrlSample !== null) {
    return `raw:${diagnostic.rawDestinationUrlSample}`;
  }
  return "missing-url";
}

function addNullable(target: Set<string>, value: string | null): void {
  if (value === null) return;
  addNonEmpty(target, value);
}

function addMatchedAdGroupTuple(
  target: Map<string, MatchedAdGroupTuple>,
  diagnostic: MetaUrlCoverageDiagnosticReviewInput,
): void {
  if (
    diagnostic.matchedChannelSlug === null ||
    diagnostic.matchedCountryCode === null ||
    diagnostic.matchedProductSlug === null ||
    diagnostic.matchedCanonicalAdGroupKey === null
  ) {
    return;
  }

  const tuple: MatchedAdGroupTuple = {
    channelSlug: diagnostic.matchedChannelSlug,
    countryCode: diagnostic.matchedCountryCode,
    productSlug: diagnostic.matchedProductSlug,
    canonicalAdGroupKey: diagnostic.matchedCanonicalAdGroupKey,
  };
  target.set(matchedAdGroupTupleKey(tuple), tuple);
}

function matchedAdGroupTupleKey(input: MatchedAdGroupTuple): string {
  return [
    input.channelSlug,
    input.countryCode,
    input.productSlug,
    input.canonicalAdGroupKey,
  ].join("\0");
}

function addTrackingCodes(target: Set<string>, value: string): void {
  for (const match of value.matchAll(TRACKING_CODE_PATTERN)) {
    const trackingCode = match[0]?.toUpperCase();
    if (trackingCode === undefined) continue;
    target.add(trackingCode);
  }
}

function addNonEmpty(target: Set<string>, value: string): void {
  const trimmed = value.trim();
  if (trimmed.length === 0) return;
  target.add(trimmed);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function pluralSuffix(value: number): string {
  return value === 1 ? "" : "s";
}

function sortedValues(values: Set<string>): string[] {
  return [...values].sort((left: string, right: string): number =>
    left.localeCompare(right),
  );
}

function readCoverageStatus(value: string | null): MetaUrlCoverageReviewStatus {
  if (
    value === "mapped" ||
    value === "intentionally_separate" ||
    value === "product_mapped_only" ||
    value === "unmapped" ||
    value === "needs_review"
  ) {
    return value;
  }
  return "all";
}

function readIsoDate(value: string | null): string | null {
  if (value === null) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 10) === value ? value : null;
}

function sortDateWindow(
  from: string,
  to: string,
): { from: string; to: string } {
  if (from <= to) return { from, to };
  return { from: to, to: from };
}

function isoDateFromDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function addIsoDays(iso: string, days: number): string {
  const parsedMs: number = Date.parse(`${iso}T00:00:00.000Z`);
  return new Date(parsedMs + days * 86_400_000).toISOString().slice(0, 10);
}

function isoDateTimeFromValue(value: Date | string): string {
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toISOString();
}
