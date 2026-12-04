import type { DestinationUrlMapping } from "~/lib/db/db.types";

import type { UrlMappingFilters } from "../../../../../protected.url-mappings.types";

export interface MappingsTableProps {
  mappings: DestinationUrlMapping[];
  selectedId: string | null;
  filters: UrlMappingFilters;
}

export type MappingSortDirection = "ascending" | "descending";

export type MappingSortKey =
  "url" | "bucket" | "status" | "updatedAt" | "version";

export interface SortableMappingHeaderProps {
  label: string;
  sortKey: MappingSortKey;
  activeSortKey: MappingSortKey;
  direction: MappingSortDirection;
  className?: string;
  onSort: (sortKey: MappingSortKey) => void;
}

export interface MappingRowProps {
  mapping: DestinationUrlMapping;
  selectedId: string | null;
  filters: UrlMappingFilters;
}
