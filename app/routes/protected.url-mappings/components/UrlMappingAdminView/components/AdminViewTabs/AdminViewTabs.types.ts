import type { MetaUrlCoverageReviewFilters } from "~/lib/meta-url-coverage/meta-url-coverage.types";

import type { UrlMappingFilters } from "../../../../../protected.url-mappings.types";

export interface AdminViewTabsProps {
  filters: UrlMappingFilters;
  coverageFilters: MetaUrlCoverageReviewFilters;
}

export interface AdminViewTabProps {
  label: string;
  view: UrlMappingFilters["view"];
  filters: UrlMappingFilters;
  coverageFilters: MetaUrlCoverageReviewFilters;
}
