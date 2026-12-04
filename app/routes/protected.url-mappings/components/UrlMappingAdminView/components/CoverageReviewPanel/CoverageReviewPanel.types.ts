import type { AdminLookupOption } from "~/lib/admin/route-helpers";

import type {
  UrlMappingAdminLoaderData,
  UrlMappingFilters,
} from "../../../../../protected.url-mappings.types";

export interface CoverageReviewPanelProps {
  isVisible: boolean;
  review: UrlMappingAdminLoaderData["coverageReview"];
  mappingFilters: UrlMappingFilters;
  products: AdminLookupOption[];
  canMutate: boolean;
}
