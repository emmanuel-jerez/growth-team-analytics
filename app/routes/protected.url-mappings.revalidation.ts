import type { ShouldRevalidateFunctionArgs } from "react-router";

import { shouldRevalidateForClientOnlyParams } from "~/lib/routing/client-only-params";

// Keep this set in sync with overlayClientOnlyUrlMappingFilters in
// protected.url-mappings.filters.ts: a param may only be client-only when the
// loader fetches no data from it and the view re-derives it from the URL.
// `id` stays server-side: the loader materializes the selected mapping and
// its snapshots (revert history) from it. `view` stays server-side: the
// loader gates the coverage-review queries on it.
const CLIENT_ONLY_SEARCH_PARAMS: ReadonlySet<string> = new Set([
  "mode",
  "draftUrl",
]);

export function shouldRevalidateUrlMappingsRoute(
  args: ShouldRevalidateFunctionArgs,
): boolean {
  return shouldRevalidateForClientOnlyParams(args, {
    clientOnlyParams: CLIENT_ONLY_SEARCH_PARAMS,
    // Suppress only navigations that land in create mode. Leaving create mode
    // (e.g. browser Back after a create-form post) must revalidate: the
    // create-mode loader snapshot carries selectedMapping: null, and only a
    // loader run rematerializes the list view's default selection.
    canSuppress: (nextUrl: URL): boolean =>
      nextUrl.searchParams.get("mode") === "create",
  });
}
