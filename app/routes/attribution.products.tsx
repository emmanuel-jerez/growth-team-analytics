import {
  data,
  isRouteErrorResponse,
  useNavigate,
  useNavigation,
  useRouteError,
} from "react-router";
import type { UNSAFE_DataWithResponseInit } from "react-router";

import { AttributionProductsFilters } from "~/components/AttributionProducts/AttributionProductsFilters/AttributionProductsFilters";
import { AttributionProductsHeader } from "~/components/AttributionProducts/AttributionProductsHeader/AttributionProductsHeader";
import { AttributionProductsReportView } from "~/components/AttributionProducts/AttributionProductsReport/AttributionProductsReport";
import { DashboardNav } from "~/components/DashboardNav/DashboardNav";
import { Button } from "~/components/ui/button";
import {
  asAttributionProductsBadRequest,
  fetchAttributionProductsCampaignOptions,
  fetchAttributionProductsReport,
  resolveAttributionProductsRouteSelection,
  resolveSelectedAttributionProductsCampaign,
} from "~/lib/attribution-products/attribution-products-report.server";
import { buildAttributionProductsCampaignOption } from "~/lib/attribution-products/attribution-products-report";
import type {
  AttributionProductsCampaignIdentity,
  AttributionProductsCampaignOption,
  AttributionProductsReport,
} from "~/lib/attribution-products/attribution-products.types";
import { loadAmazonRevenueMonthDescriptors } from "~/lib/months/months.server";
import {
  privateNoStoreHeaders,
  serverTimingHeaders,
  timeServerStep,
  type ServerTimingEntry,
} from "~/lib/routing/server-timing.server";
import type { Route } from "./+types/attribution.products";
import { ViewLevelTabs } from "./attribution/components/ViewLevelTabs/ViewLevelTabs";
import type { AttributionProductsLoaderData } from "./attribution.products.types";

export function meta(_: Route.MetaArgs): Array<{ title: string }> {
  return [{ title: "Attribution Products Report" }];
}

export function headers({
  loaderHeaders,
}: Route.HeadersArgs): Record<string, string> {
  return privateNoStoreHeaders(loaderHeaders);
}

export async function loader({
  request,
}: Route.LoaderArgs): Promise<
  UNSAFE_DataWithResponseInit<AttributionProductsLoaderData>
> {
  const timings: ServerTimingEntry[] = [];
  try {
    const url: URL = new URL(request.url);
    const selection = resolveAttributionProductsRouteSelection(
      url.searchParams,
      new Date(),
    );
    // The month descriptors and the campaign picker share nothing but the
    // request, so neither should wait on the other.
    const [months, campaignResult] = await Promise.all([
      loadAmazonRevenueMonthDescriptors(),
      timeServerStep(
        timings,
        "attr-products-campaigns",
        "Attribution Products campaigns",
        fetchAttributionProductsCampaignOptions({
          since: selection.since,
          until: selection.until,
        }),
      ),
    ]);
    const selectedCampaign: AttributionProductsCampaignIdentity | null =
      resolveSelectedAttributionProductsCampaign({
        requested: selection.campaign,
        options: campaignResult.options,
      });
    const campaignOptions: ReadonlyArray<AttributionProductsCampaignOption> =
      includeSelectedCampaign(campaignResult.options, selectedCampaign);
    const report: AttributionProductsReport | null =
      selectedCampaign === null
        ? null
        : await timeServerStep(
            timings,
            "attr-products-report",
            "Attribution Products report",
            fetchAttributionProductsReport({
              query: {
                campaign: selectedCampaign,
                since: selection.since,
                until: selection.until,
              },
            }),
          );

    return data(
      {
        since: selection.since,
        until: selection.until,
        months,
        selectedCampaign,
        campaignOptions,
        isCampaignListTruncated: campaignResult.isTruncated,
        report,
      },
      { headers: serverTimingHeaders(timings) },
    );
  } catch (error: unknown) {
    const badRequest: Response | null = asAttributionProductsBadRequest(error);
    if (badRequest !== null) throw badRequest;
    throw error;
  }
}

export default function AttributionProductsRoute({
  loaderData,
}: Route.ComponentProps) {
  return <AttributionProductsRouteView loaderData={loaderData} />;
}

export function AttributionProductsRouteView({
  loaderData,
}: {
  loaderData: AttributionProductsLoaderData;
}) {
  const navigation = useNavigation();
  const navigate = useNavigate();
  const isLoading: boolean =
    navigation.state === "loading" &&
    navigation.location?.pathname === "/attribution/products";

  const handleViewChange = (next: string | number | null): void => {
    if (typeof next !== "string" || next === "products") return;
    const params: URLSearchParams = new URLSearchParams({
      range: "custom",
      month: loaderData.since.slice(0, 7),
      from: loaderData.since,
      to: loaderData.until,
    });
    if (next === "adgroups") {
      params.set("level", "adgroups");
    }
    navigate(`/attribution?${params.toString()}`);
  };

  return (
    <main className="min-h-[calc(100vh-64px)] overflow-x-clip bg-background text-foreground">
      <div className="mx-auto max-w-[100rem] px-4 py-8 sm:px-6">
        <DashboardNav />
        <AttributionProductsHeader
          campaignId={loaderData.selectedCampaign?.campaignId ?? null}
          since={loaderData.since}
          until={loaderData.until}
          sourceKind={loaderData.report?.sourceKind ?? null}
        />
        <ViewLevelTabs level="products" onChange={handleViewChange} />
        <AttributionProductsFilters
          key={`${loaderData.since}:${loaderData.until}:${loaderData.selectedCampaign?.advertiserName ?? ""}:${loaderData.selectedCampaign?.campaignId ?? ""}`}
          campaignOptions={loaderData.campaignOptions}
          selectedCampaign={loaderData.selectedCampaign}
          months={loaderData.months}
          since={loaderData.since}
          until={loaderData.until}
          isLoading={isLoading}
          isCampaignListTruncated={loaderData.isCampaignListTruncated}
        />
        <AttributionProductsReportView
          report={loaderData.report}
          isLoading={isLoading}
        />
      </div>
    </main>
  );
}

export function ErrorBoundary() {
  const error: unknown = useRouteError();
  return <AttributionProductsErrorState isBadRequest={isBadRequest(error)} />;
}

export function AttributionProductsErrorState({
  isBadRequest,
}: {
  isBadRequest: boolean;
}) {
  const navigate = useNavigate();
  const handleReset = (): void => {
    navigate("/attribution/products");
  };

  return (
    <main className="min-h-[calc(100vh-64px)] bg-background text-foreground">
      <div className="mx-auto max-w-[100rem] px-4 py-8 sm:px-6">
        <DashboardNav />
        <div
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/5 px-6 py-12 text-center"
        >
          <h1 className="font-heading text-2xl font-semibold">
            {isBadRequest
              ? "The Products report filters are invalid"
              : "The Products report could not be loaded"}
          </h1>
          <p className="mx-auto mt-2 max-w-xl text-sm text-muted-foreground">
            {isBadRequest
              ? "Choose an exact campaign and an inclusive date range of 366 days or fewer."
              : "The report returned an unexpected error. No partial totals are displayed."}
          </p>
          <Button
            type="button"
            onClick={handleReset}
            className="mt-5 cursor-pointer"
          >
            Reset report
          </Button>
        </div>
      </div>
    </main>
  );
}

function includeSelectedCampaign(
  options: ReadonlyArray<AttributionProductsCampaignOption>,
  selected: AttributionProductsCampaignIdentity | null,
): ReadonlyArray<AttributionProductsCampaignOption> {
  if (selected === null) return options;
  if (
    options.some(
      (option) =>
        option.advertiserName === selected.advertiserName &&
        option.campaignId === selected.campaignId,
    )
  ) {
    return options;
  }
  return [buildAttributionProductsCampaignOption(selected), ...options];
}

function isBadRequest(error: unknown): boolean {
  return isRouteErrorResponse(error) && error.status === 400;
}
