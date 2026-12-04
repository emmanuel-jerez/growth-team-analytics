/**
 * Agent tool: `channel_targets` lookup with the `NULLS NOT DISTINCT`
 * fallback semantics (invariant 4) — a NULL `product_slug` row is the
 * all-products fallback for its `(channel, country)`.
 *
 * Read-only. Auth: `Authorization: Bearer` with a dedicated agent tools
 * consumer token; see `docs/agent-tools.md`. Query params (all optional):
 * `channel`, `country`, `product`, `date` (ISO, defaults to today UTC).
 * Passing `product` requires `channel` and `country` and adds a `resolved`
 * target applying the fallback.
 */

import { requireAgentToolsAuth } from "~/lib/agent-tools/auth.server";
import { fetchChannelTargetsLookup } from "~/lib/agent-tools/channel-targets.server";
import { parseIsoDate } from "~/lib/agent-tools/date-range";
import { agentToolError, agentToolSuccess } from "~/lib/agent-tools/responses";
import { validateSlugFilters } from "~/lib/agent-tools/slug-filters.server";

const PUBLIC_FAILURE_ERROR = "channel targets lookup failed";

export async function loader({
  request,
}: {
  request: Request;
}): Promise<Response> {
  const unauthorized: Response | null = requireAgentToolsAuth(request);
  if (unauthorized !== null) return unauthorized;

  const searchParams: URLSearchParams = new URL(request.url).searchParams;
  const dateParam: string | null = searchParams.get("date");
  const asOfDate: string | null =
    dateParam === null
      ? new Date().toISOString().slice(0, 10)
      : parseIsoDate(dateParam);
  if (asOfDate === null) {
    return agentToolError("date must be a valid ISO date (YYYY-MM-DD)", 400);
  }

  const channelSlug: string | undefined = optionalParam(
    searchParams,
    "channel",
  );
  const countryCode: string | undefined = optionalParam(
    searchParams,
    "country",
  );
  const productSlug: string | undefined = optionalParam(
    searchParams,
    "product",
  );
  if (
    productSlug !== undefined &&
    (channelSlug === undefined || countryCode === undefined)
  ) {
    return agentToolError(
      "product lookups require channel and country as well",
      400,
    );
  }

  const filters = { channelSlug, countryCode, productSlug };

  try {
    const validation = await validateSlugFilters(filters);
    if (!validation.ok) return agentToolError(validation.error, 400);

    return agentToolSuccess(await fetchChannelTargetsLookup(asOfDate, filters));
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
  console.error(`[agent-tools/channel-targets] failed: ${message}`);
}
