import type { ShouldRevalidateFunctionArgs } from "react-router";

import { shouldRevalidateForClientOnlyParams } from "~/lib/routing/client-only-params";

const CLIENT_ONLY_SEARCH_PARAMS: ReadonlySet<string> = new Set([
  "adgroup",
  "layout",
  "tables",
]);

export function shouldRevalidateAttributionRoute(
  args: ShouldRevalidateFunctionArgs,
): boolean {
  return shouldRevalidateForClientOnlyParams(args, {
    clientOnlyParams: CLIENT_ONLY_SEARCH_PARAMS,
  });
}
