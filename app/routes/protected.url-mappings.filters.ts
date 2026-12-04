import type { UrlMappingFilters } from "./protected.url-mappings.types";

export const URL_MAPPING_FILTER_STATUSES = [
  "all",
  "active",
  "disabled",
] as const;

export function decodeUrlMappingFilters(
  searchParams: URLSearchParams,
): UrlMappingFilters {
  const statusParam = searchParams.get("status");
  const status = isUrlMappingFilterStatus(statusParam) ? statusParam : "all";
  return {
    view: searchParams.get("view") === "coverage" ? "coverage" : "mappings",
    search: searchParams.get("q")?.trim() ?? "",
    status,
    channel: searchParams.get("channel")?.trim() ?? "",
    country: searchParams.get("country")?.trim() ?? "",
    product: searchParams.get("product")?.trim() ?? "",
    mode: searchParams.get("mode") === "create" ? "create" : "list",
    selectedId: searchParams.get("id"),
    draftUrl: searchParams.get("draftUrl")?.trim() ?? "",
  };
}

// `mode` and `draftUrl` are client-only for revalidation (see
// protected.url-mappings.revalidation.ts), so after a suppressed loader run
// the loader's echoed filters are stale for exactly these two fields. The
// view overlays them from the live URL before rendering.
export function overlayClientOnlyUrlMappingFilters(
  filters: UrlMappingFilters,
  searchParams: URLSearchParams,
): UrlMappingFilters {
  const fresh = decodeUrlMappingFilters(searchParams);
  return { ...filters, mode: fresh.mode, draftUrl: fresh.draftUrl };
}

export function urlMappingFiltersToSearchParams(
  filters: UrlMappingFilters,
): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.view === "coverage") params.set("view", "coverage");
  if (filters.search.length > 0) params.set("q", filters.search);
  if (filters.status !== "all") params.set("status", filters.status);
  if (filters.channel.length > 0) params.set("channel", filters.channel);
  if (filters.country.length > 0) params.set("country", filters.country);
  if (filters.product.length > 0) params.set("product", filters.product);
  if (filters.mode === "create") params.set("mode", "create");
  if (filters.selectedId !== null) params.set("id", filters.selectedId);
  if (filters.draftUrl.length > 0) params.set("draftUrl", filters.draftUrl);
  return params;
}

function isUrlMappingFilterStatus(
  value: string | null,
): value is UrlMappingFilters["status"] {
  return value === "all" || value === "active" || value === "disabled";
}
