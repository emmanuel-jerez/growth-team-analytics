import type {
  UrlMappingAdminLoaderData,
  UrlMappingFilters,
} from "../../../../../protected.url-mappings.types";

export interface FilterBarProps {
  filters: UrlMappingFilters;
  options: Pick<
    UrlMappingAdminLoaderData,
    "channels" | "countries" | "products"
  >;
}
