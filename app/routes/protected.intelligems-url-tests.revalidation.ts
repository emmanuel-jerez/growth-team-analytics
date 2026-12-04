import type { ShouldRevalidateFunctionArgs } from "react-router";

import { shouldRevalidateForClientOnlyParams } from "~/lib/routing/client-only-params";

// The loader reads the whole comparison and the whole rollout dry-run
// regardless of these two params — narrowing happens in the view via
// filterIntelligemsUrlComparison — so changing a filter needs no server work.
// Keep this set in sync with decodeIntelligemsUrlTestReviewFilters in
// protected.intelligems-url-tests.filters.ts.
const CLIENT_ONLY_SEARCH_PARAMS: ReadonlySet<string> = new Set(["q", "status"]);

export function shouldRevalidateIntelligemsUrlTestsRoute(
  args: ShouldRevalidateFunctionArgs,
): boolean {
  return shouldRevalidateForClientOnlyParams(args, {
    clientOnlyParams: CLIENT_ONLY_SEARCH_PARAMS,
    // The filter bar is a `<Form method="get">`, which React Router reports as
    // a submission. Without this the guard would never fire on this route.
    treatGetSubmissionsAsNavigation: true,
  });
}
