import clsx from "clsx";
import { Link } from "react-router";

import { metaUrlCoverageFiltersToSearchParams } from "~/lib/meta-url-coverage/coverage-review";

import { urlMappingFiltersToSearchParams } from "../../../../../protected.url-mappings.filters";
import type { UrlMappingFilters } from "../../../../../protected.url-mappings.types";
import type {
  AdminViewTabProps,
  AdminViewTabsProps,
} from "./AdminViewTabs.types";

export function AdminViewTabs({
  filters,
  coverageFilters,
}: AdminViewTabsProps) {
  return (
    <nav
      aria-label="URL mapping admin views"
      className="mt-6 flex flex-wrap gap-1 border-b"
    >
      <AdminViewTab
        label="Mappings editor"
        view="mappings"
        filters={filters}
        coverageFilters={coverageFilters}
      />
      <AdminViewTab
        label="Coverage review"
        view="coverage"
        filters={filters}
        coverageFilters={coverageFilters}
      />
    </nav>
  );
}

function AdminViewTab({
  label,
  view,
  filters,
  coverageFilters,
}: AdminViewTabProps) {
  const isActive = filters.view === view;

  return (
    <Link
      to={{ search: viewTabSearch(view, filters, coverageFilters) }}
      aria-current={isActive ? "page" : undefined}
      className={clsx(
        "-mb-px inline-flex h-10 cursor-pointer items-center border-b-2 px-3 text-sm font-medium",
        isActive
          ? "border-foreground text-foreground"
          : "border-transparent text-muted-foreground hover:border-border hover:text-foreground",
      )}
    >
      {label}
    </Link>
  );
}

function viewTabSearch(
  view: UrlMappingFilters["view"],
  filters: UrlMappingFilters,
  coverageFilters: AdminViewTabsProps["coverageFilters"],
): string {
  const params = urlMappingFiltersToSearchParams({ ...filters, view });
  const coverageParams = metaUrlCoverageFiltersToSearchParams(coverageFilters);
  for (const [key, value] of coverageParams) {
    params.set(key, value);
  }
  return `?${params.toString()}`;
}
