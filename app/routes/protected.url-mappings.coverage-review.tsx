import { ArrowLeft } from "lucide-react";
import { Link } from "react-router";

import { DashboardNav } from "~/components/DashboardNav/DashboardNav";
import {
  decodeMetaUrlCoverageFilters,
  metaUrlCoverageFiltersToSearchParams,
  readMetaUrlCoverageRowKey,
} from "~/lib/meta-url-coverage/coverage-review";
import { loadMetaUrlCoverageReviewDetail } from "~/lib/meta-url-coverage/coverage-review.server";
import { privateNoStoreHeaders } from "~/lib/routing/server-timing.server";

import type { Route } from "./+types/protected.url-mappings.coverage-review";
import { CoverageReviewPage } from "./protected.url-mappings.coverage-review/components/CoverageReviewPage/CoverageReviewPage";
import type { CoverageReviewPageLoaderData } from "./protected.url-mappings.coverage-review.types";

export function meta(_: Route.MetaArgs): Array<{ title: string }> {
  return [{ title: "Coverage review · URL mappings" }];
}

export function headers({
  loaderHeaders,
}: Route.HeadersArgs): Record<string, string> {
  return privateNoStoreHeaders(loaderHeaders);
}

export async function loader(
  args: Route.LoaderArgs,
): Promise<CoverageReviewPageLoaderData> {
  const url = new URL(args.request.url);
  const filters = decodeMetaUrlCoverageFilters(url.searchParams);
  const selectedKey = readMetaUrlCoverageRowKey(url.searchParams);
  if (selectedKey === null) {
    return {
      detail: null,
      error: "Choose a coverage row before requesting review evidence.",
      filters,
      selectedKey: null,
    };
  }

  try {
    const detail = await loadMetaUrlCoverageReviewDetail({
      filters,
      key: selectedKey,
    });
    if (detail === null) {
      return {
        detail: null,
        error: "The selected URL has no review evidence in this date window.",
        filters,
        selectedKey,
      };
    }
    return { detail, error: null, filters, selectedKey };
  } catch {
    return {
      detail: null,
      error:
        "Coverage evidence is temporarily unavailable. Try a narrower date window.",
      filters,
      selectedKey,
    };
  }
}

export { CoverageReviewPage };

export default function CoverageReviewRoute({
  loaderData,
}: Route.ComponentProps) {
  const backParams = metaUrlCoverageFiltersToSearchParams(loaderData.filters);
  backParams.set("view", "coverage");
  const backSearch = backParams.toString();
  const reviewUrl = loaderData.detail?.row.displayUrl;

  return (
    <main className="mx-auto w-full max-w-[1500px] px-4 pb-12 sm:px-6 lg:px-8">
      <DashboardNav />
      <div className="mt-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <p className="text-sm font-medium text-muted-foreground">
            Meta destination URL coverage
          </p>
          <h1 className="mt-1 text-2xl font-semibold">Coverage evidence</h1>
          {reviewUrl === undefined ? null : (
            <p className="mt-2 break-all text-sm text-muted-foreground">
              {reviewUrl}
            </p>
          )}
        </div>
        <Link
          to={{ pathname: "/admin/url-mappings", search: backSearch }}
          className="inline-flex h-9 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-md border px-3 text-sm font-medium hover:bg-muted"
        >
          <ArrowLeft className="size-4" />
          Back to coverage review
        </Link>
      </div>
      <div className="mt-6">
        <CoverageReviewPage {...loaderData} />
      </div>
    </main>
  );
}
