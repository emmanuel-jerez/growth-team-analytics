import clsx from "clsx";
import {
  AlertTriangle,
  CalendarDays,
  Filter,
  Plus,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import React from "react";
import { Form, Link } from "react-router";

import { AdminSelect } from "~/components/admin/AdminRouteHelpers/AdminRouteHelpers";
import {
  DateRangeFields,
  dateRangeStateForWindow,
  monthDescriptorOptions,
} from "~/components/DateRangeFields/DateRangeFields";
import type { DateRangeMonthOption } from "~/components/DateRangeFields/DateRangeFields.types";
import { MetricSummaryGrid } from "~/components/MetricSummaryGrid/MetricSummaryGrid";
import { Button } from "~/components/ui/button";
import { formatPacificDateTime } from "~/lib/admin/route-helpers";
import {
  formatCompactCurrency,
  formatDateShort,
  formatNullableInteger,
  formatPreciseCurrency,
} from "~/lib/formatting/metrics";
import { metaUrlCoverageFiltersToSearchParams } from "~/lib/meta-url-coverage/coverage-review";
import {
  buildMonthDescriptorsForDateRange,
  MONTHS_2026,
} from "~/lib/months/months";
import type {
  MetaUrlCoverageAlert,
  MetaUrlCoverageReviewRow,
  MetaUrlCoverageReviewStatus,
} from "~/lib/meta-url-coverage/meta-url-coverage.types";

import type { UrlMappingFilters } from "../../../../../protected.url-mappings.types";
import type { CoverageReviewPanelProps } from "./CoverageReviewPanel.types";

const MAPPING_WORKSPACE_HASH = "#url-mapping-workspace";

export function CoverageReviewPanel({
  isVisible,
  review,
  mappingFilters,
  products,
  canMutate,
}: CoverageReviewPanelProps) {
  const productLabelBySlug = React.useMemo((): ReadonlyMap<string, string> => {
    return new Map(
      products.map((product): [string, string] => [
        product.value,
        product.label,
      ]),
    );
  }, [products]);

  if (!isVisible) return null;

  return (
    <section className="mt-6">
      <CoverageHeader review={review} />
      <CoverageFilterForm review={review} mappingFilters={mappingFilters} />
      <CoverageSummary review={review} />
      <CoverageAlertBanner review={review} />
      <CoverageNotice review={review} />
      <CoverageTable
        rows={review.rows}
        coverageFilters={review.filters}
        productLabelBySlug={productLabelBySlug}
        products={products}
        canMutate={canMutate}
      />
    </section>
  );
}

function CoverageHeader({
  review,
}: {
  review: CoverageReviewPanelProps["review"];
}) {
  return (
    <div className="flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
      <div>
        <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
          <ShieldCheck className="size-4" />
          Coverage review
        </div>
        <h2 className="mt-1 text-xl font-semibold">
          Meta destination URL coverage
        </h2>
      </div>
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <CalendarDays className="size-4" />
        {formatDateShort(review.filters.from)} to{" "}
        {formatDateShort(review.filters.to)}
      </div>
    </div>
  );
}

function CoverageFilterForm({
  review,
  mappingFilters,
}: {
  review: CoverageReviewPanelProps["review"];
  mappingFilters: UrlMappingFilters;
}) {
  const monthOptions: ReadonlyArray<DateRangeMonthOption> =
    coverageMonthOptions(review);

  return (
    <Form method="get" className="mt-3 flex flex-wrap items-end gap-3">
      <PreservedMappingFilterInputs filters={mappingFilters} />
      <DateRangeFields
        key={`${review.filters.from}:${review.filters.to}`}
        monthOptions={monthOptions}
        initialState={dateRangeStateForWindow(
          monthOptions,
          review.filters.from,
          review.filters.to,
        )}
        names={{
          range: "coverageRange",
          month: "coverageMonth",
          from: "coverageFrom",
          to: "coverageTo",
        }}
      />
      <AdminSelect
        name="coverageStatus"
        defaultValue={review.filters.status}
        label="Coverage status"
      >
        {review.statusOptions.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </AdminSelect>
      <label className="relative block min-w-60 flex-1 self-end">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <input
          name="coverageQ"
          defaultValue={review.filters.search}
          className="h-9 w-full rounded-md border bg-background pl-9 pr-3 text-sm"
          placeholder="Search URL, campaign, ad, product, or reason"
        />
      </label>
      <Button type="submit" className="cursor-pointer self-end">
        <Filter />
        Filter
      </Button>
    </Form>
  );
}

function coverageMonthOptions(
  review: CoverageReviewPanelProps["review"],
): ReadonlyArray<DateRangeMonthOption> {
  const epoch: string = MONTHS_2026[0]?.since ?? review.filters.from;
  const firstDate: string =
    review.filters.from < epoch ? review.filters.from : epoch;
  const latestRunDate: string = review.latestRunStartedAt?.slice(0, 10) ?? "";
  const lastDate: string =
    latestRunDate > review.filters.to ? latestRunDate : review.filters.to;

  return monthDescriptorOptions(
    buildMonthDescriptorsForDateRange(firstDate, lastDate),
  );
}

function PreservedMappingFilterInputs({
  filters,
}: {
  filters: UrlMappingFilters;
}) {
  return (
    <>
      {filters.view === "coverage" ? (
        <input type="hidden" name="view" value="coverage" />
      ) : null}
      <input type="hidden" name="q" value={filters.search} />
      <input type="hidden" name="status" value={filters.status} />
      <input type="hidden" name="channel" value={filters.channel} />
      <input type="hidden" name="country" value={filters.country} />
      <input type="hidden" name="product" value={filters.product} />
      <input type="hidden" name="mode" value={filters.mode} />
      {filters.selectedId === null ? null : (
        <input type="hidden" name="id" value={filters.selectedId} />
      )}
      {filters.draftUrl.length === 0 ? null : (
        <input type="hidden" name="draftUrl" value={filters.draftUrl} />
      )}
    </>
  );
}

function CoverageSummary({
  review,
}: {
  review: CoverageReviewPanelProps["review"];
}) {
  return (
    <MetricSummaryGrid as="dl" metricCount={9} className="mt-4">
      <SummaryMetric
        label="URLs matched"
        value={String(review.totals.urlCount)}
      />
      <SummaryMetric
        label="Diagnostic spend"
        value={formatCompactCurrency(review.totals.adSpend)}
      />
      <SummaryMetric label="Mapped" value={String(review.totals.mappedCount)} />
      <SummaryMetric
        label="Product only"
        value={String(review.totals.productMappedOnlyCount)}
      />
      <SummaryMetric
        label="Separate"
        value={String(review.totals.intentionallySeparateCount)}
      />
      <SummaryMetric
        label="Needs work"
        value={String(
          review.totals.unmappedCount + review.totals.needsReviewCount,
        )}
      />
      <SummaryMetric
        label="Exceptions"
        value={String(review.totals.exceptionCount)}
      />
      <SummaryMetric
        label="Adjusted"
        value={String(review.totals.adjustedExceptionCount)}
      />
      <SummaryMetric
        label="Excluded"
        value={formatCompactCurrency(review.totals.excludedAdSpend)}
      />
    </MetricSummaryGrid>
  );
}

function CoverageAlertBanner({
  review,
}: {
  review: CoverageReviewPanelProps["review"];
}) {
  if (review.coverageAlert.status === "clear") return null;

  return (
    <div
      role="alert"
      className="mt-3 rounded-md border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-950 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-100"
    >
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 size-4 shrink-0" />
        <div className="min-w-0">
          <div className="font-semibold">Coverage warnings need review</div>
          <div className="mt-2 grid gap-2 lg:grid-cols-2">
            {review.coverageAlert.warnings.map(
              (warning: MetaUrlCoverageAlert) => (
                <CoverageAlertItem key={warning.code} warning={warning} />
              ),
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function CoverageAlertItem({ warning }: { warning: MetaUrlCoverageAlert }) {
  return (
    <div>
      <div className="font-medium">
        {warning.title}: {warning.count}
      </div>
      <p className="text-rose-900 dark:text-rose-100">{warning.message}</p>
    </div>
  );
}

function CoverageNotice({
  review,
}: {
  review: CoverageReviewPanelProps["review"];
}) {
  const messages: string[] = [];
  if (review.latestRunStartedAt !== null) {
    messages.push(
      `Latest Meta URL spend run: ${formatPacificDateTime(
        review.latestRunStartedAt,
      )}`,
    );
  }
  if (review.isDiagnosticLimitReached) {
    messages.push(
      "Diagnostic row limit reached before all matching data loaded; narrow the date range or search for complete totals.",
    );
  } else if (review.isRowLimitReached) {
    messages.push(
      `Showing first ${review.displayedRowLimit} of ${review.totals.urlCount} URL rows; summary totals include all matching URL rows.`,
    );
  }

  if (messages.length === 0) return null;

  return (
    <div className="mt-3 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
      {messages.map((message) => (
        <p key={message}>{message}</p>
      ))}
    </div>
  );
}

function SummaryMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-md border bg-background px-3 py-2">
      <dt className="text-xs font-medium uppercase text-muted-foreground">
        {label}
      </dt>
      <dd className="mt-1 text-xl font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

function CoverageTable({
  rows,
  coverageFilters,
  productLabelBySlug,
  products,
  canMutate,
}: {
  rows: readonly MetaUrlCoverageReviewRow[];
  coverageFilters: CoverageReviewPanelProps["review"]["filters"];
  productLabelBySlug: ReadonlyMap<string, string>;
  products: CoverageReviewPanelProps["products"];
  canMutate: boolean;
}) {
  if (rows.length === 0) {
    return (
      <div className="mt-4 rounded-md border px-4 py-6 text-sm text-muted-foreground">
        No Meta URL coverage diagnostics match this window.
      </div>
    );
  }

  return (
    <div className="mt-4 overflow-x-auto rounded-md border">
      <table className="w-full table-fixed text-left text-sm md:min-w-[1120px] md:table-auto">
        <thead className="border-b bg-muted/60 text-xs uppercase text-muted-foreground">
          <tr>
            <th className="px-3 py-2 font-medium">Destination URL</th>
            <th className="hidden px-3 py-2 font-medium md:table-cell">
              Status
            </th>
            <th className="hidden px-3 py-2 font-medium lg:table-cell">
              Bucket
            </th>
            <th className="hidden px-3 py-2 font-medium lg:table-cell">
              Spend
            </th>
            <th className="hidden px-3 py-2 font-medium xl:table-cell">
              Activity
            </th>
            <th className="hidden px-3 py-2 font-medium xl:table-cell">
              Campaign
            </th>
            <th className="sticky right-0 z-20 w-36 border-l bg-muted px-4 py-2 text-center font-medium">
              Action
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <CoverageTableRow
              key={row.key}
              row={row}
              coverageFilters={coverageFilters}
              productLabelBySlug={productLabelBySlug}
              products={products}
              canMutate={canMutate}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CoverageTableRow({
  row,
  coverageFilters,
  productLabelBySlug,
  products,
  canMutate,
}: {
  row: MetaUrlCoverageReviewRow;
  coverageFilters: CoverageReviewPanelProps["review"]["filters"];
  productLabelBySlug: ReadonlyMap<string, string>;
  products: CoverageReviewPanelProps["products"];
  canMutate: boolean;
}) {
  return (
    <tr className="group border-t align-top hover:bg-muted/50">
      <td className="min-w-0 max-w-[430px] px-3 py-3">
        <div className="truncate font-medium">{row.displayUrl}</div>
        <div className="mt-1 text-xs text-muted-foreground">
          {formatDateWindow(row)} / {row.adCount} ads
        </div>
        <ExceptionLabel row={row} />
        <ExceptionDetails
          row={row}
          productLabelBySlug={productLabelBySlug}
          canMutate={canMutate}
        />
        <div className="mt-2 md:hidden">
          <CoverageStatusBadge
            status={row.status}
            label={row.statusLabel}
            reviewReasons={row.reviewReasons}
          />
        </div>
      </td>
      <td className="hidden px-3 py-3 md:table-cell">
        <CoverageStatusBadge
          status={row.status}
          label={row.statusLabel}
          reviewReasons={row.reviewReasons}
        />
      </td>
      <td className="hidden px-3 py-3 lg:table-cell">
        <div className="font-medium">
          {productBucketLabel(row, productLabelBySlug)}
        </div>
        <div className="mt-1 max-w-[260px] truncate font-mono text-xs text-muted-foreground">
          {previewList(row.matchedCanonicalAdGroupKeys, "No ad-group bucket")}
        </div>
      </td>
      <td className="hidden px-3 py-3 lg:table-cell">
        <div className="font-medium">{formatPreciseCurrency(row.adSpend)}</div>
        <div className="text-xs text-muted-foreground">
          {formatNullableInteger(row.impressions)} impressions
        </div>
      </td>
      <td className="hidden px-3 py-3 text-muted-foreground xl:table-cell">
        <div>{formatNullableInteger(row.clicks)} clicks</div>
        <div className="text-xs">
          {formatNullableInteger(row.outboundClicks)} outbound /{" "}
          {formatNullableInteger(row.landingPageViews)} LP views
        </div>
      </td>
      <td className="hidden max-w-[260px] px-3 py-3 xl:table-cell">
        <div className="truncate">{previewList(row.campaignNames, "None")}</div>
        <div className="mt-1 truncate text-xs text-muted-foreground">
          {previewList(row.adSetNames, "No ad set")}
        </div>
      </td>
      <td className="sticky right-0 z-10 w-36 border-l bg-background px-4 py-3 shadow-[-8px_0_10px_-10px_rgba(0,0,0,0.45)] group-hover:bg-muted">
        <CoverageReviewLink row={row} coverageFilters={coverageFilters} />
        <CoverageCreateLink row={row} coverageFilters={coverageFilters} />
        <ExceptionResolver
          row={row}
          products={products}
          canMutate={canMutate}
        />
      </td>
    </tr>
  );
}

function ExceptionLabel({ row }: { row: MetaUrlCoverageReviewRow }) {
  if (row.exceptionCount === 0) return null;
  const label =
    row.adjustedExceptionCount > 0
      ? `Adjusted by ${row.adjustedExceptionCount} exception${
          row.adjustedExceptionCount === 1 ? "" : "s"
        }`
      : `Contains ${row.exceptionCount} exception${
          row.exceptionCount === 1 ? "" : "s"
        }`;

  return (
    <div className="mt-2 inline-flex rounded-md border border-orange-300 bg-orange-50 px-2 py-1 text-xs font-medium text-orange-950 dark:border-orange-800 dark:bg-orange-950 dark:text-orange-100">
      {label}
    </div>
  );
}

function ExceptionDetails({
  row,
  productLabelBySlug,
  canMutate,
}: {
  row: MetaUrlCoverageReviewRow;
  productLabelBySlug: ReadonlyMap<string, string>;
  canMutate: boolean;
}) {
  if (row.exceptions.length === 0) return null;

  return (
    <div className="mt-2 grid gap-2 text-xs text-muted-foreground">
      {row.exceptions.map((exception) => (
        <div key={exception.id} className="rounded-md border bg-muted/30 p-2">
          <div className="font-medium text-foreground">
            {exceptionTypeLabel(exception.resolutionType)} /{" "}
            {formatPreciseCurrency(exception.adSpend)}
          </div>
          <div>{exception.reason}</div>
          <div>
            {formatDateShort(exception.firstDate)} to{" "}
            {formatDateShort(exception.lastDate)} /{" "}
            {previewList(exception.adIds, "No ad ID", 3)}
          </div>
          <ExceptionOverrideDetail
            productLabelBySlug={productLabelBySlug}
            productSlug={exception.overrideProductSlug}
            canonicalAdGroupKey={exception.overrideCanonicalAdGroupKey}
          />
          <div>
            {exception.createdByEmail ?? "Unknown actor"} /{" "}
            {formatPacificDateTime(exception.createdAt)}
          </div>
          <ArchiveExceptionForm
            exceptionId={exception.id}
            canMutate={canMutate}
          />
        </div>
      ))}
    </div>
  );
}

function ExceptionOverrideDetail({
  productLabelBySlug,
  productSlug,
  canonicalAdGroupKey,
}: {
  productLabelBySlug: ReadonlyMap<string, string>;
  productSlug: string | null;
  canonicalAdGroupKey: string | null;
}) {
  if (productSlug === null && canonicalAdGroupKey === null) return null;

  return (
    <div>
      Override:{" "}
      {productSlug === null
        ? "same product"
        : (productLabelBySlug.get(productSlug) ?? productSlug)}
      {canonicalAdGroupKey === null ? "" : ` / ${canonicalAdGroupKey}`}
    </div>
  );
}

function ArchiveExceptionForm({
  exceptionId,
  canMutate,
}: {
  exceptionId: string;
  canMutate: boolean;
}) {
  if (!canMutate) return null;

  return (
    <Form method="post" className="mt-2">
      <input type="hidden" name="intent" value="archive-exception" />
      <input type="hidden" name="exceptionId" value={exceptionId} />
      <button
        type="submit"
        className="cursor-pointer text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
      >
        Archive exception
      </button>
    </Form>
  );
}

function CoverageStatusBadge({
  status,
  label,
  reviewReasons,
}: {
  status: Exclude<MetaUrlCoverageReviewStatus, "all">;
  label: string;
  reviewReasons: readonly string[];
}) {
  const tooltip = coverageStatusTooltip(reviewReasons);
  const tooltipId = React.useId();
  return (
    <span className="group/status-tooltip relative inline-flex">
      <span
        tabIndex={tooltip === undefined ? undefined : 0}
        aria-describedby={tooltip === undefined ? undefined : tooltipId}
        aria-label={tooltip === undefined ? label : `${label}: ${tooltip}`}
        className={clsx(
          "inline-flex h-6 items-center whitespace-nowrap rounded-md border px-2 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
          tooltip === undefined ? null : "cursor-help",
          coverageStatusClass(status),
        )}
      >
        {label}
      </span>
      <CoverageStatusTooltip
        id={tooltipId}
        isVisible={tooltip !== undefined}
        reasons={reviewReasons}
      />
    </span>
  );
}

function CoverageStatusTooltip({
  id,
  isVisible,
  reasons,
}: {
  id: string;
  isVisible: boolean;
  reasons: readonly string[];
}) {
  if (!isVisible) return null;

  return (
    <span
      id={id}
      role="tooltip"
      className="pointer-events-none invisible absolute left-0 top-full z-50 mt-2 block w-80 max-w-[calc(100vw-2rem)] rounded-md border border-neutral-950 bg-neutral-950 px-3 py-2 text-xs leading-5 text-white opacity-0 shadow-xl transition-opacity duration-150 group-hover/status-tooltip:visible group-hover/status-tooltip:opacity-100 group-focus-within/status-tooltip:visible group-focus-within/status-tooltip:opacity-100 dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-950"
    >
      {reasons.map((reason) => (
        <span key={reason} className="block">
          {reason}
        </span>
      ))}
    </span>
  );
}

function CoverageReviewLink({
  row,
  coverageFilters,
}: {
  row: MetaUrlCoverageReviewRow;
  coverageFilters: CoverageReviewPanelProps["review"]["filters"];
}) {
  const params = metaUrlCoverageFiltersToSearchParams(coverageFilters);
  params.set("coverageRow", row.key);

  return (
    <Link
      to={{
        pathname: "/admin/url-mappings/coverage-review",
        search: params.toString(),
      }}
      className="inline-flex h-8 min-w-24 cursor-pointer items-center justify-center gap-1.5 rounded-md border px-3 text-sm font-medium hover:bg-muted"
    >
      <Search className="size-4" />
      Review
    </Link>
  );
}

function CoverageCreateLink({
  row,
  coverageFilters,
}: {
  row: MetaUrlCoverageReviewRow;
  coverageFilters: CoverageReviewPanelProps["review"]["filters"];
}) {
  if (row.status !== "unmapped") return null;
  const url = row.normalizedDestinationUrl ?? row.rawDestinationUrlSample;
  if (url === null) return null;
  const params = metaUrlCoverageFiltersToSearchParams(coverageFilters);
  params.set("mode", "create");
  params.set("draftUrl", url);

  return (
    <Link
      to={{
        search: `?${params.toString()}`,
        hash: MAPPING_WORKSPACE_HASH,
      }}
      className="mt-2 inline-flex h-8 min-w-24 cursor-pointer items-center justify-center gap-1.5 rounded-md border px-3 text-sm font-medium hover:bg-muted"
    >
      <Plus className="size-4" />
      Create
    </Link>
  );
}

function ExceptionResolver({
  row,
  products,
  canMutate,
}: {
  row: MetaUrlCoverageReviewRow;
  products: CoverageReviewPanelProps["products"];
  canMutate: boolean;
}) {
  const [isModalOpen, setIsModalOpen] = React.useState(false);
  const dialogId = React.useId();
  const titleId = React.useId();
  const url = row.normalizedDestinationUrl ?? row.rawDestinationUrlSample;
  if (!canMutate || url === null) return null;

  const campaignName = singleValue(row.campaignNames);
  const adSetName = singleValue(row.adSetNames);
  const adId = singleValue(row.adIds);
  const usesBroadScope =
    campaignName === null || adSetName === null || adId === null;

  return (
    <div className="mt-2">
      <button
        type="button"
        aria-label="Resolve with exception"
        aria-haspopup="dialog"
        aria-expanded={isModalOpen}
        aria-controls={isModalOpen ? dialogId : undefined}
        onClick={() => setIsModalOpen(true)}
        className="inline-flex h-8 min-w-24 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md border px-3 text-sm font-medium hover:bg-muted"
      >
        <Plus className="size-4" />
        Exception
      </button>
      <ExceptionResolverModal
        isVisible={isModalOpen}
        dialogId={dialogId}
        titleId={titleId}
        row={row}
        url={url}
        campaignName={campaignName}
        adSetName={adSetName}
        adId={adId}
        usesBroadScope={usesBroadScope}
        products={products}
        onClose={() => setIsModalOpen(false)}
      />
    </div>
  );
}

function ExceptionResolverModal({
  isVisible,
  dialogId,
  titleId,
  row,
  url,
  campaignName,
  adSetName,
  adId,
  usesBroadScope,
  products,
  onClose,
}: {
  isVisible: boolean;
  dialogId: string;
  titleId: string;
  row: MetaUrlCoverageReviewRow;
  url: string;
  campaignName: string | null;
  adSetName: string | null;
  adId: string | null;
  usesBroadScope: boolean;
  products: CoverageReviewPanelProps["products"];
  onClose: () => void;
}) {
  if (!isVisible) return null;

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-background/80 px-4 py-6 backdrop-blur-sm">
      <div
        id={dialogId}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="max-h-full w-full max-w-2xl overflow-y-auto rounded-md border bg-background shadow-lg"
      >
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b bg-background px-4 py-3">
          <div className="min-w-0">
            <h3 id={titleId} className="text-base font-semibold">
              Resolve with exception
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {formatDateWindow(row)} / {formatPreciseCurrency(row.adSpend)}
            </p>
          </div>
          <button
            type="button"
            aria-label="Close exception resolver"
            onClick={onClose}
            className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md hover:bg-muted"
          >
            <X className="size-4" />
          </button>
        </div>
        <Form method="post" className="grid gap-4 p-4 text-sm">
          <input type="hidden" name="intent" value="create-exception" />
          <input type="hidden" name="normalizedDestinationUrl" value={url} />
          <HiddenOptionalInput name="campaignName" value={campaignName} />
          <HiddenOptionalInput name="adSetName" value={adSetName} />
          <HiddenOptionalInput name="adId" value={adId} />
          <input type="hidden" name="startsOn" value={row.firstDate} />
          <input type="hidden" name="endsOn" value={row.lastDate} />
          <div className="grid gap-2 rounded-md border bg-muted/30 p-3 text-xs text-muted-foreground">
            <div className="break-all font-medium text-foreground">{url}</div>
            <div>{previewList(row.adIds, "No ad ID", 2)}</div>
            <div>
              {previewList(row.campaignNames, "No campaign", 1)} /{" "}
              {previewList(row.adSetNames, "No ad set", 1)}
            </div>
          </div>
          <BroadScopeWarning isVisible={usesBroadScope} />
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 font-medium text-muted-foreground">
              Resolution
              <select
                name="resolutionType"
                defaultValue="reviewed"
                className="h-9 rounded-md border bg-background px-2 text-sm text-foreground"
              >
                <option value="reviewed">Reviewed</option>
                <option value="override">Override</option>
                <option value="exclude">Exclude</option>
              </select>
            </label>
            <label className="grid gap-1 font-medium text-muted-foreground">
              Override product
              <select
                name="overrideProductSlug"
                defaultValue=""
                className="h-9 rounded-md border bg-background px-2 text-sm text-foreground"
              >
                <option value="">No product override</option>
                {products.map((product) => (
                  <option key={product.value} value={product.value}>
                    {product.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="grid gap-1 font-medium text-muted-foreground">
            Override ad-group key
            <input
              name="overrideCanonicalAdGroupKey"
              className="h-9 rounded-md border bg-background px-2 text-sm text-foreground"
              placeholder="Optional canonical key"
            />
          </label>
          <label className="grid gap-1 font-medium text-muted-foreground">
            Reason
            <textarea
              name="reason"
              required
              rows={3}
              className="rounded-md border bg-background px-2 py-2 text-sm text-foreground"
              placeholder="Why this evidence is resolved"
            />
          </label>
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              className="h-9 cursor-pointer"
            >
              Cancel
            </Button>
            <Button type="submit" className="h-9 cursor-pointer">
              Save exception
            </Button>
          </div>
        </Form>
      </div>
    </div>
  );
}

function HiddenOptionalInput({
  name,
  value,
}: {
  name: string;
  value: string | null;
}) {
  if (value === null) return null;
  return <input type="hidden" name={name} value={value} />;
}

function BroadScopeWarning({ isVisible }: { isVisible: boolean }) {
  if (!isVisible) return null;

  return (
    <div className="rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
      This row includes multiple campaigns, ad sets, or ads. The exception will
      use the URL and date window, so review the affected evidence first.
    </div>
  );
}

function singleValue(values: readonly string[]): string | null {
  return values.length === 1 ? (values[0] ?? null) : null;
}

function productBucketLabel(
  row: MetaUrlCoverageReviewRow,
  productLabelBySlug: ReadonlyMap<string, string>,
): string {
  if (row.matchedProductSlugs.length === 0) return "No product bucket";
  return row.matchedProductSlugs
    .map((slug: string): string => productLabelBySlug.get(slug) ?? slug)
    .join(", ");
}

function coverageStatusClass(
  status: Exclude<MetaUrlCoverageReviewStatus, "all">,
): string {
  switch (status) {
    case "mapped":
      return "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-200";
    case "intentionally_separate":
      return "border-violet-300 bg-violet-50 text-violet-900 dark:border-violet-900 dark:bg-violet-950 dark:text-violet-200";
    case "product_mapped_only":
      return "border-sky-300 bg-sky-50 text-sky-900 dark:border-sky-900 dark:bg-sky-950 dark:text-sky-200";
    case "unmapped":
      return "border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-200";
    case "needs_review":
      return "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200";
  }
}

function exceptionTypeLabel(
  resolutionType: MetaUrlCoverageReviewRow["exceptions"][number]["resolutionType"],
): string {
  switch (resolutionType) {
    case "reviewed":
      return "Reviewed";
    case "override":
      return "Override";
    case "exclude":
      return "Exclude";
  }
}

function formatDateWindow(row: MetaUrlCoverageReviewRow): string {
  if (row.firstDate === row.lastDate) return formatDateShort(row.firstDate);
  return `${formatDateShort(row.firstDate)}-${formatDateShort(row.lastDate)}`;
}

function coverageStatusTooltip(
  reviewReasons: readonly string[],
): string | undefined {
  if (reviewReasons.length === 0) return undefined;
  return reviewReasons.join("\n");
}

function previewList(
  values: readonly string[],
  emptyLabel: string,
  limit = 2,
): string {
  if (values.length === 0) return emptyLabel;
  const shown = values.slice(0, limit).join(", ");
  const remaining = values.length - limit;
  if (remaining <= 0) return shown;
  return `${shown} +${remaining}`;
}
