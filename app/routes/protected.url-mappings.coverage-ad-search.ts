import { privateNoStoreHeaders } from "~/lib/routing/server-timing.server";
import {
  decodeMetaUrlCoverageFilters,
  readMetaUrlCoverageRowKey,
} from "~/lib/meta-url-coverage/coverage-review";
import { searchMetaUrlCoverageDiagnosticAdIds } from "~/lib/meta-url-coverage/coverage-review.server";

import type { Route } from "./+types/protected.url-mappings.coverage-ad-search";
import type { CoverageAdSearchLoaderData } from "./protected.url-mappings.coverage-ad-search.types";

export function headers({
  loaderHeaders,
}: Route.HeadersArgs): Record<string, string> {
  return privateNoStoreHeaders(loaderHeaders);
}

export async function loader(
  args: Route.LoaderArgs,
): Promise<CoverageAdSearchLoaderData> {
  const url = new URL(args.request.url);
  const key = readMetaUrlCoverageRowKey(url.searchParams);
  const adIdSearch = url.searchParams.get("coverageAdSearch")?.trim() ?? "";
  if (key === null || adIdSearch.length < 3) {
    return {
      success: false,
      error: "Enter at least 3 ad ID characters before searching.",
    };
  }

  try {
    const result = await searchMetaUrlCoverageDiagnosticAdIds(
      decodeMetaUrlCoverageFilters(url.searchParams),
      key,
      adIdSearch,
    );
    return {
      success: true,
      data: {
        ...result,
        adIdSearch,
      },
    };
  } catch {
    return {
      success: false,
      error: "Ad ID search is temporarily unavailable. Try again.",
    };
  }
}
