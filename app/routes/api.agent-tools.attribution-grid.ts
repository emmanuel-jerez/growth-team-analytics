/**
 * Agent tool: attribution grid slice — BRB-inclusive revenue, ad spend, and
 * computed ROAS per `(channel, country, product)` cell over a date range.
 * Revenue reads go through `daily_attribution_revenue` (invariant 8).
 *
 * Read-only. Auth: `Authorization: Bearer` with a dedicated agent tools
 * consumer token; see `docs/agent-tools.md`. Query params: `since`, `until`
 * (ISO dates, at most 92 days), optional `channel`, `country`, `product` slug
 * filters.
 */

import {
  ATTRIBUTION_GRID_MAX_DAYS,
  fetchAttributionGridSlice,
} from "~/lib/agent-tools/attribution-grid.server";
import { requireAgentToolsAuth } from "~/lib/agent-tools/auth.server";
import { parseAgentToolDateRange } from "~/lib/agent-tools/date-range";
import { agentToolError, agentToolSuccess } from "~/lib/agent-tools/responses";
import { validateSlugFilters } from "~/lib/agent-tools/slug-filters.server";

const PUBLIC_FAILURE_ERROR = "attribution grid lookup failed";

export async function loader({
  request,
}: {
  request: Request;
}): Promise<Response> {
  const unauthorized: Response | null = requireAgentToolsAuth(request);
  if (unauthorized !== null) return unauthorized;

  const searchParams: URLSearchParams = new URL(request.url).searchParams;
  const rangeResult = parseAgentToolDateRange(
    searchParams,
    ATTRIBUTION_GRID_MAX_DAYS,
  );
  if (!rangeResult.ok) return agentToolError(rangeResult.error, 400);

  const filters = {
    channelSlug: optionalParam(searchParams, "channel"),
    countryCode: optionalParam(searchParams, "country"),
    productSlug: optionalParam(searchParams, "product"),
  };

  try {
    const validation = await validateSlugFilters(filters);
    if (!validation.ok) return agentToolError(validation.error, 400);

    return agentToolSuccess(
      await fetchAttributionGridSlice(rangeResult.range, filters),
    );
  } catch (error: unknown) {
    logRouteError(error);
    return agentToolError(PUBLIC_FAILURE_ERROR, 500);
  }
}

function optionalParam(
  searchParams: URLSearchParams,
  name: string,
): string | undefined {
  const value: string | null = searchParams.get(name);
  if (value === null || value.trim() === "") return undefined;
  return value;
}

function logRouteError(error: unknown): void {
  const message: string =
    error instanceof Error ? error.message : String(error);
  console.error(`[agent-tools/attribution-grid] failed: ${message}`);
}
