import { Check, ExternalLink, TriangleAlert } from "lucide-react";
import clsx from "clsx";
import React from "react";
import { Link, useFetcher } from "react-router";

import { Button } from "~/components/ui/button";
import {
  formatDateShort,
  formatNullableInteger,
  formatPreciseCurrency,
} from "~/lib/formatting/metrics";
import {
  metaUrlCoverageCurrentStateDescription,
  metaUrlCoverageFiltersToSearchParams,
} from "~/lib/meta-url-coverage/coverage-review";
import type {
  MetaUrlCoverageDecisionStep,
  MetaUrlCoverageDiagnosticDetail,
  MetaUrlCoverageReviewDetail,
} from "~/lib/meta-url-coverage/meta-url-coverage.types";
import type { CoverageAdSearchLoaderData } from "~/routes/protected.url-mappings.coverage-ad-search.types";

import type { CoverageReviewPageProps } from "./CoverageReviewPage.types";

export function CoverageReviewPage({
  detail,
  error,
  filters,
  selectedKey,
}: CoverageReviewPageProps) {
  if (detail === null || selectedKey === null) {
    return <ReviewUnavailableState error={error} filters={filters} />;
  }

  return (
    <div className="grid gap-5 text-sm">
      <JudgementSummary detail={detail} />
      <MatchEvidence detail={detail} />
      <CurrentStateCheck detail={detail} />
      <MappingContext detail={detail} />
      <EvidenceDetail detail={detail} />
      <AdjustmentsAndImpact detail={detail} />
      <InvestigationLinks
        detail={detail}
        filters={filters}
        selectedKey={selectedKey}
      />
    </div>
  );
}

function ReviewUnavailableState({
  error,
  filters,
}: {
  error: string | null;
  filters: CoverageReviewPageProps["filters"];
}) {
  const backParams = metaUrlCoverageFiltersToSearchParams(filters);
  backParams.set("view", "coverage");

  return (
    <div className="grid gap-4 rounded-md border p-4">
      <div
        role="alert"
        className="rounded-md border border-rose-300 bg-rose-50 p-3 text-sm text-rose-950 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-100"
      >
        {error ?? "Coverage evidence is unavailable for this selection."}
      </div>
      <div>
        <Link
          to={{
            pathname: "/admin/url-mappings",
            search: backParams.toString(),
          }}
          className="inline-flex h-9 cursor-pointer items-center justify-center rounded-md border px-3 text-sm font-medium hover:bg-muted"
        >
          Back to coverage review
        </Link>
      </div>
    </div>
  );
}

function JudgementSummary({ detail }: { detail: MetaUrlCoverageReviewDetail }) {
  const { row } = detail;
  const affectedAdCount = detail.isDiagnosticLimitReached
    ? detail.adIdCount
    : row.adCount;
  return (
    <EvidenceSection title="Judgement summary">
      <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto_auto_auto] md:items-start">
        <div>
          <div className="font-medium break-all">{row.displayUrl}</div>
          <div className="mt-1 text-xs text-muted-foreground">
            {formatDateShort(row.firstDate)} to {formatDateShort(row.lastDate)}{" "}
            / {affectedAdCount} ads / {formatPreciseCurrency(row.adSpend)}
          </div>
        </div>
        <SummaryMetric label="Status" value={row.statusLabel} />
        <SummaryMetric
          label="Clicks"
          value={formatNullableInteger(row.clicks)}
        />
        <SummaryMetric
          label="Impressions"
          value={formatNullableInteger(row.impressions)}
        />
      </div>
      <PartialSummaryNotice isVisible={detail.isDiagnosticLimitReached} />
      <HistoricalSummaryLimitNotice
        isVisible={detail.isHistoricalSummaryTruncated}
      />
      <div className="mt-4 grid gap-2">
        {detail.decisionChecklist.map((step) => (
          <DecisionStep key={step.label} step={step} />
        ))}
      </div>
      <ReviewReasons reasons={row.reviewReasons} />
    </EvidenceSection>
  );
}

function PartialSummaryNotice({ isVisible }: { isVisible: boolean }) {
  if (!isVisible) return null;
  return (
    <p className="mt-3 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
      All affected ads are counted. Spend, clicks, and impressions reflect the
      first 500 evidence rows; narrow the coverage window for complete metrics.
    </p>
  );
}

function HistoricalSummaryLimitNotice({ isVisible }: { isVisible: boolean }) {
  if (!isVisible) return null;
  return (
    <p className="mt-3 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
      Historical evidence exceeds the 10,000-row review summary limit. Narrow
      the coverage window before acting on its status, candidates, mapping
      context, or Attribution impact.
    </p>
  );
}

function MatchEvidence({ detail }: { detail: MetaUrlCoverageReviewDetail }) {
  const rawUrl = detail.row.rawDestinationUrlSample;
  return (
    <EvidenceSection title="Match evidence">
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="grid gap-2 rounded-md border bg-muted/20 p-3">
          <div className="text-xs font-medium uppercase text-muted-foreground">
            URL normalization
          </div>
          <EvidenceValue
            label="Normalized"
            value={detail.row.normalizedDestinationUrl ?? "No normalized URL"}
          />
          <EvidenceValue label="Raw sample" value={rawUrl ?? "No raw URL"} />
        </div>
        <CandidateList detail={detail} />
      </div>
    </EvidenceSection>
  );
}

function CandidateList({ detail }: { detail: MetaUrlCoverageReviewDetail }) {
  return (
    <div className="grid gap-3">
      <div>
        <div className="text-xs font-medium uppercase text-muted-foreground">
          Product candidates
        </div>
        <div className="mt-2 grid gap-2">
          {detail.productMatchCandidates.length === 0 ? (
            <EmptyEvidence label="No persisted product candidates." />
          ) : (
            detail.productMatchCandidates.map((candidate) => (
              <Link
                key={candidate.mappingId}
                to={`/admin/url-mappings?id=${encodeURIComponent(candidate.mappingId)}`}
                className="cursor-pointer rounded-md border p-2 hover:bg-muted"
              >
                <div className="font-medium">{candidate.label}</div>
                <div className="mt-1 text-xs text-muted-foreground">
                  {candidate.channelSlug} / {candidate.countryCode} /{" "}
                  {candidate.productSlug}
                </div>
              </Link>
            ))
          )}
        </div>
      </div>
      <div>
        <div className="text-xs font-medium uppercase text-muted-foreground">
          Ad-group candidates
        </div>
        <div className="mt-2 grid gap-2">
          {detail.adGroupMatchCandidates.length === 0 ? (
            <EmptyEvidence label="No persisted ad-group candidates." />
          ) : (
            detail.adGroupMatchCandidates.map((candidate) => (
              <div
                key={`${candidate.canonicalAdGroupKey}-${candidate.effectiveFrom}`}
                className="rounded-md border p-2"
              >
                <div className="break-all font-mono text-xs font-medium">
                  {candidate.canonicalAdGroupKey}
                </div>
                <div className="mt-1 text-xs text-muted-foreground">
                  {candidate.campaignName} / {candidate.adGroupName} / effective{" "}
                  {formatDateShort(candidate.effectiveFrom)}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

function CurrentStateCheck({
  detail,
}: {
  detail: MetaUrlCoverageReviewDetail;
}) {
  const draftUrl =
    detail.row.normalizedDestinationUrl ?? detail.row.rawDestinationUrlSample;
  return (
    <EvidenceSection title="Current-state check">
      <div className="rounded-md border bg-muted/20 p-3">
        <div className="font-medium">
          Would now resolve as{" "}
          {detail.currentMatch.matchStatus.replaceAll("_", " ")}
        </div>
        <p className="mt-1 text-muted-foreground">
          {detail.currentMatch.reviewReason}
        </p>
        <p className="mt-2 text-xs text-muted-foreground">
          {metaUrlCoverageCurrentStateDescription({
            currentMatchStatus: detail.currentMatch.matchStatus,
            historicalMatchStatuses: detail.historicalMatchStatuses,
            isHistoricalSummaryTruncated: detail.isHistoricalSummaryTruncated,
          })}
        </p>
        <CurrentStateAction detail={detail} draftUrl={draftUrl} />
      </div>
    </EvidenceSection>
  );
}

function CurrentStateAction({
  detail,
  draftUrl,
}: {
  detail: MetaUrlCoverageReviewDetail;
  draftUrl: string | null;
}) {
  const mappingId = detail.currentMatch.productMatchCandidates[0]?.mappingId;
  if (mappingId !== undefined) {
    return (
      <Link
        to={`/admin/url-mappings?id=${encodeURIComponent(mappingId)}`}
        className="mt-3 inline-flex cursor-pointer items-center gap-1 text-sm font-medium underline-offset-4 hover:underline"
      >
        Open current mapping <ExternalLink className="size-3" />
      </Link>
    );
  }
  if (draftUrl === null) return null;
  return (
    <Link
      to={`/admin/url-mappings?mode=create&draftUrl=${encodeURIComponent(draftUrl)}`}
      className="mt-3 inline-flex cursor-pointer items-center gap-1 text-sm font-medium underline-offset-4 hover:underline"
    >
      Create mapping <ExternalLink className="size-3" />
    </Link>
  );
}

function MappingContext({ detail }: { detail: MetaUrlCoverageReviewDetail }) {
  const mapping = detail.mapping;
  if (mapping === null) {
    return (
      <EvidenceSection title="Mapping context">
        <EmptyEvidence label="No current mapping record is available for the strongest persisted candidate." />
      </EvidenceSection>
    );
  }
  return (
    <EvidenceSection title="Mapping context">
      <div className="grid gap-3 lg:grid-cols-2">
        <div className="rounded-md border p-3">
          <div className="font-medium">{mapping.label}</div>
          <div className="mt-1 break-all text-xs text-muted-foreground">
            {mapping.destinationUrl}
          </div>
          <div className="mt-2 text-xs text-muted-foreground">
            {mapping.status} / v{mapping.version} / {mapping.channelSlug} /{" "}
            {mapping.countryCode} / {mapping.productSlug}
          </div>
          <div className="mt-2 text-xs text-muted-foreground">
            Updated by {mapping.updatedByEmail ?? "Unknown actor"} /{" "}
            {formatDateShort(mapping.updatedAt)}
          </div>
          {mapping.notes === null ? null : (
            <p className="mt-2 text-sm">{mapping.notes}</p>
          )}
        </div>
        <div className="grid gap-2">
          <div className="text-xs font-medium uppercase text-muted-foreground">
            Recent snapshots
          </div>
          {mapping.snapshots.length === 0 ? (
            <EmptyEvidence label="No snapshots recorded." />
          ) : (
            mapping.snapshots.map((snapshot) => (
              <div key={snapshot.id} className="rounded-md border p-2 text-xs">
                <div className="font-medium">
                  v{snapshot.mappingVersion} / {snapshot.operation}
                </div>
                <div className="mt-1 text-muted-foreground">
                  {snapshot.actorEmail ?? "Unknown actor"} /{" "}
                  {formatDateShort(snapshot.createdAt)}
                </div>
                {snapshot.reason === null ? null : (
                  <div className="mt-1">{snapshot.reason}</div>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </EvidenceSection>
  );
}

function EvidenceDetail({ detail }: { detail: MetaUrlCoverageReviewDetail }) {
  return (
    <EvidenceSection title="Evidence detail">
      <div
        aria-label="Scrollable evidence detail"
        className="max-h-[32rem] overflow-auto rounded-md border"
      >
        <table className="w-full min-w-[900px] text-left text-xs">
          <thead className="sticky top-0 z-10 border-b bg-muted/60 uppercase text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">Date / ad</th>
              <th className="px-3 py-2 font-medium">Campaign / ad set</th>
              <th className="px-3 py-2 font-medium">URL evidence</th>
              <th className="px-3 py-2 font-medium">Metrics</th>
              <th className="px-3 py-2 font-medium">Ingest result</th>
            </tr>
          </thead>
          <tbody>
            {detail.diagnostics.map((diagnostic) => (
              <DiagnosticRow
                key={`${diagnostic.ingestRunId}-${diagnostic.date}-${diagnostic.adId}-${diagnostic.destinationUrlIndex}`}
                diagnostic={diagnostic}
              />
            ))}
          </tbody>
        </table>
      </div>
      {detail.isDiagnosticLimitReached ? (
        <p className="mt-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          Showing the first 500 matching per-ad diagnostic rows. Narrow the
          coverage window for complete evidence.
        </p>
      ) : null}
      <RunHistory detail={detail} />
    </EvidenceSection>
  );
}

function DiagnosticRow({
  diagnostic,
}: {
  diagnostic: MetaUrlCoverageDiagnosticDetail;
}) {
  return (
    <tr className="border-t align-top">
      <td className="px-3 py-2">
        <div>{formatDateShort(diagnostic.date)}</div>
        <div className="mt-1 font-mono text-muted-foreground">
          {diagnostic.adId}
        </div>
        <div className="mt-1">{diagnostic.adName}</div>
      </td>
      <td className="px-3 py-2">
        <div>{diagnostic.campaignName}</div>
        <div className="mt-1 text-muted-foreground">
          {diagnostic.adSetName} / {diagnostic.adSetId}
        </div>
      </td>
      <td className="px-3 py-2">
        <div className="max-w-64 break-all">
          {diagnostic.rawDestinationUrlSample ?? "No raw URL"}
        </div>
        <div className="mt-1 text-muted-foreground">
          Candidate {diagnostic.destinationUrlIndex + 1} of{" "}
          {diagnostic.destinationUrlCount}
        </div>
      </td>
      <td className="px-3 py-2">
        <div>{formatPreciseCurrency(Number(diagnostic.adSpend))}</div>
        <div className="mt-1 text-muted-foreground">
          {formatNullableInteger(diagnostic.impressions)} impr /{" "}
          {formatNullableInteger(diagnostic.clicks)} clicks
        </div>
        <div className="mt-1 text-muted-foreground">
          {formatNullableInteger(diagnostic.outboundClicks)} outbound /{" "}
          {formatNullableInteger(diagnostic.landingPageViews)} LPV
        </div>
      </td>
      <td className="px-3 py-2">
        <div className="font-medium">
          {diagnostic.matchStatus.replaceAll("_", " ")}
        </div>
        <div className="mt-1 max-w-72 text-muted-foreground">
          {diagnostic.reviewReason}
        </div>
      </td>
    </tr>
  );
}

function RunHistory({ detail }: { detail: MetaUrlCoverageReviewDetail }) {
  return (
    <div className="mt-4">
      <div className="text-xs font-medium uppercase text-muted-foreground">
        Run-over-run history
      </div>
      <div className="mt-2 grid gap-2">
        {detail.runHistory.length === 0 ? (
          <EmptyEvidence label="No succeeded ingest runs recorded for this URL in the selected window." />
        ) : (
          detail.runHistory.map((entry) => (
            <div
              key={entry.ingestRunId}
              className="flex flex-col gap-1 rounded-md border p-2 text-xs sm:flex-row sm:items-center sm:justify-between"
            >
              <div>
                <span className="font-medium">
                  {formatDateShort(entry.firstDate)} to{" "}
                  {formatDateShort(entry.lastDate)}
                </span>
                <span className="ml-2 text-muted-foreground">
                  {entry.matchStatuses.join(", ").replaceAll("_", " ")}
                </span>
              </div>
              <div className="text-muted-foreground">
                {entry.diagnosticCount} diagnostics /{" "}
                {formatPreciseCurrency(entry.adSpend)}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

function AdjustmentsAndImpact({
  detail,
}: {
  detail: MetaUrlCoverageReviewDetail;
}) {
  return (
    <EvidenceSection title="Adjustments and impact">
      <div className="grid gap-4 lg:grid-cols-2">
        <div>
          <div className="text-xs font-medium uppercase text-muted-foreground">
            Overlapping exceptions
          </div>
          <div className="mt-2 grid gap-2">
            {detail.row.exceptions.length === 0 ? (
              <EmptyEvidence label="No active exceptions overlap this evidence." />
            ) : (
              detail.row.exceptions.map((exception) => (
                <div
                  key={exception.id}
                  className="rounded-md border p-2 text-xs"
                >
                  <div className="font-medium">
                    {exception.resolutionType} /{" "}
                    {formatPreciseCurrency(exception.adSpend)}
                  </div>
                  <div className="mt-1">{exception.reason}</div>
                  <div className="mt-1 text-muted-foreground">
                    {exception.createdByEmail ?? "Unknown actor"} /{" "}
                    {formatDateShort(exception.createdAt)}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
        <div>
          <div className="text-xs font-medium uppercase text-muted-foreground">
            Downstream Attribution revenue (BRB-inclusive)
          </div>
          <div className="mt-2 grid gap-2">
            {detail.attributionImpact.length === 0 ? (
              <EmptyEvidence
                label={`No matched ad-group revenue; ${formatPreciseCurrency(detail.row.adSpend)} remains outside Attribution.`}
              />
            ) : (
              detail.attributionImpact.map((impact) => (
                <div
                  key={impact.canonicalAdGroupKey}
                  className="rounded-md border p-2 text-xs"
                >
                  <div className="break-all font-mono">
                    {impact.canonicalAdGroupKey}
                  </div>
                  <div className="mt-1 font-medium">
                    {formatPreciseCurrency(impact.revenueWithBrb)}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </EvidenceSection>
  );
}

function InvestigationLinks({
  detail,
  filters,
  selectedKey,
}: {
  detail: MetaUrlCoverageReviewDetail;
  filters: CoverageReviewPageProps["filters"];
  selectedKey: string;
}) {
  return (
    <EvidenceSection title="Investigate elsewhere">
      <p className="text-muted-foreground">{detail.guidance}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {detail.investigationLinks.map((link) => (
          <InvestigationLinkButton key={link.href} {...link} />
        ))}
      </div>
      <AdsManagerInvestigation
        adIdCount={detail.adIdCount}
        filters={filters}
        selectedKey={selectedKey}
      />
    </EvidenceSection>
  );
}

function AdsManagerInvestigation({
  adIdCount,
  filters,
  selectedKey,
}: {
  adIdCount: number;
  filters: CoverageReviewPageProps["filters"];
  selectedKey: string;
}) {
  const [isAdListOpen, setIsAdListOpen] = React.useState(false);
  const [adQuery, setAdQuery] = React.useState("");
  const adSearchFetcher = useFetcher<CoverageAdSearchLoaderData>();
  const requestedAdSearchUrlRef = React.useRef<string | null>(null);
  const adSearch = adQuery.trim();
  const adCountLabel = `${adIdCount} affected ad${adIdCount === 1 ? "" : "s"}`;

  React.useEffect(() => {
    if (adSearch.length < 3) {
      requestedAdSearchUrlRef.current = null;
      return;
    }
    const params = metaUrlCoverageFiltersToSearchParams(filters);
    params.set("coverageRow", selectedKey);
    params.set("coverageAdSearch", adSearch);
    const searchUrl = `/admin/url-mappings/coverage-ad-search?${params.toString()}`;
    if (requestedAdSearchUrlRef.current === searchUrl) return;
    requestedAdSearchUrlRef.current = searchUrl;
    adSearchFetcher.load(searchUrl);
  }, [adSearch, adSearchFetcher, filters, selectedKey]);

  const matchingAdIds =
    adSearchFetcher.data?.success === true &&
    adSearchFetcher.data.data.adIdSearch === adSearch
      ? adSearchFetcher.data.data.adIds
      : [];
  const isSearchTruncated: boolean =
    adSearchFetcher.data?.success === true &&
    adSearchFetcher.data.data.adIdSearch === adSearch &&
    adSearchFetcher.data.data.isTruncated;
  const isSearching = adSearch.length >= 3 && adSearchFetcher.state !== "idle";

  if (adIdCount === 0) return null;

  return (
    <div className="mt-4 rounded-md border bg-muted/20 p-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="text-xs font-medium uppercase text-muted-foreground">
            Meta Ads Manager
          </div>
          <div className="mt-1 font-medium">{adCountLabel}</div>
          <p className="mt-1 max-w-2xl text-xs text-muted-foreground">
            Start in Ads Manager to review this landing URL’s affected ads. Use
            the ad ID list only when you need to open a specific creative,
            setting, or history.
          </p>
        </div>
        <a
          href="https://www.facebook.com/adsmanager/manage/ads"
          target="_blank"
          rel="noreferrer"
          className="inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-primary px-2.5 text-sm font-medium text-primary-foreground hover:bg-primary/80"
        >
          Open Ads Manager <ExternalLink className="size-3.5" />
        </a>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setIsAdListOpen((isOpen): boolean => !isOpen)}
          aria-expanded={isAdListOpen}
          aria-controls="coverage-review-ad-id-list"
          className="cursor-pointer"
        >
          {isAdListOpen ? "Hide" : "Find a specific ad"}
        </Button>
      </div>
      <AdIdList
        adIds={matchingAdIds}
        totalAdCount={adIdCount}
        adQuery={adQuery}
        isVisible={isAdListOpen}
        isSearching={isSearching}
        isTruncated={isSearchTruncated}
        onAdQueryChange={setAdQuery}
      />
    </div>
  );
}

function AdIdList({
  adIds,
  adQuery,
  isVisible,
  isSearching,
  isTruncated,
  onAdQueryChange,
  totalAdCount,
}: {
  adIds: readonly string[];
  totalAdCount: number;
  adQuery: string;
  isVisible: boolean;
  isSearching: boolean;
  isTruncated: boolean;
  onAdQueryChange: React.Dispatch<React.SetStateAction<string>>;
}) {
  if (!isVisible) return null;
  const normalizedQuery = adQuery.trim();
  const hasSearchQuery = normalizedQuery.length >= 3;
  return (
    <div id="coverage-review-ad-id-list" className="mt-3 border-t pt-3">
      <label
        htmlFor="coverage-review-ad-search"
        className="text-xs font-medium text-muted-foreground"
      >
        Search affected ad IDs
      </label>
      <input
        id="coverage-review-ad-search"
        type="search"
        value={adQuery}
        onChange={(event) => onAdQueryChange(event.target.value)}
        placeholder="Paste or type an ad ID"
        className="mt-1 h-8 w-full rounded-md border bg-background px-2 text-sm sm:max-w-md"
      />
      <div className="mt-2 max-h-48 overflow-y-auto rounded-md border bg-background">
        {!hasSearchQuery ? (
          <p className="p-3 text-xs text-muted-foreground">
            Type at least 3 characters to search {totalAdCount} affected ads.
          </p>
        ) : isSearching ? (
          <p className="p-3 text-xs text-muted-foreground">Searching ads…</p>
        ) : adIds.length === 0 ? (
          <p className="p-3 text-xs text-muted-foreground">
            No affected ad ID matches that search.
          </p>
        ) : (
          <ul className="divide-y">
            {adIds.map((adId) => (
              <li
                key={adId}
                className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
              >
                <span className="min-w-0 truncate font-mono">{adId}</span>
                <a
                  href={metaAdsManagerAdUrl(adId)}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`Open ad ${adId} in Meta Ads Manager`}
                  className="shrink-0 cursor-pointer font-medium text-primary underline-offset-4 hover:underline"
                >
                  Open ad
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>
      <SearchResultLimitNotice isVisible={isTruncated} />
    </div>
  );
}

function SearchResultLimitNotice({ isVisible }: { isVisible: boolean }) {
  if (!isVisible) return null;
  return (
    <p className="mt-2 text-xs text-muted-foreground">
      Showing the first 50 matches. Paste more of the ad ID to refine the list.
    </p>
  );
}

function metaAdsManagerAdUrl(adId: string): string {
  return `https://www.facebook.com/adsmanager/manage/ads?selected_ad_ids=${encodeURIComponent(adId)}`;
}

function InvestigationLinkButton({
  label,
  href,
}: {
  label: string;
  href: string;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex w-full max-w-full cursor-pointer items-center gap-1 rounded-md border px-3 py-2 text-sm font-medium hover:bg-muted sm:w-auto"
    >
      <span className="break-all">{label}</span>
      <ExternalLink className="size-3 shrink-0" />
    </a>
  );
}

function EvidenceSection({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-md border p-4">
      <h4 className="text-sm font-semibold">{title}</h4>
      <div className="mt-3">{children}</div>
    </section>
  );
}

function SummaryMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border bg-muted/20 px-3 py-2">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 font-medium">{value}</div>
    </div>
  );
}

function DecisionStep({ step }: { step: MetaUrlCoverageDecisionStep }) {
  return (
    <div className="flex items-start gap-2 rounded-md border p-2">
      <span
        className={clsx("mt-0.5", {
          "text-emerald-600": step.passed,
          "text-amber-600": !step.passed,
        })}
      >
        {step.passed ? (
          <Check className="size-4" />
        ) : (
          <TriangleAlert className="size-4" />
        )}
      </span>
      <div>
        <div className="font-medium">{step.label}</div>
        <div className="mt-1 text-xs text-muted-foreground">{step.detail}</div>
      </div>
    </div>
  );
}

function ReviewReasons({ reasons }: { reasons: readonly string[] }) {
  if (reasons.length === 0) return null;
  return (
    <div className="mt-3 rounded-md bg-muted/40 p-3 text-xs">
      <div className="font-medium">Stored review reasons</div>
      <ul className="mt-2 list-disc space-y-1 pl-4 text-muted-foreground">
        {reasons.map((reason) => (
          <li key={reason}>{reason}</li>
        ))}
      </ul>
    </div>
  );
}

function EvidenceValue({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 break-all text-xs">{value}</div>
    </div>
  );
}

function EmptyEvidence({ label }: { label: string }) {
  return (
    <div className="rounded-md border border-dashed p-2 text-xs text-muted-foreground">
      {label}
    </div>
  );
}
