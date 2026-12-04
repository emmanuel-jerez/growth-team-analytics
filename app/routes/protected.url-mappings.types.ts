import type {
  DestinationUrlMapping,
  DestinationUrlMappingSnapshot,
} from "~/lib/db/db.types";
import type { MetaUrlCoverageReview } from "~/lib/meta-url-coverage/meta-url-coverage.types";
import type {
  DestinationUrlMappingConflict,
  DestinationUrlMappingDraft,
} from "~/lib/url-mappings/admin.types";
import type { AdminLookupOption } from "~/lib/admin/route-helpers";

export interface UrlMappingAdminLoaderData {
  mappings: DestinationUrlMapping[];
  selectedMapping: DestinationUrlMapping | null;
  snapshots: DestinationUrlMappingSnapshot[];
  channels: AdminLookupOption[];
  countries: AdminLookupOption[];
  products: AdminLookupOption[];
  filters: UrlMappingFilters;
  coverageReview: MetaUrlCoverageReview;
  canMutate: boolean;
  schemaWarning: string | null;
}

export interface UrlMappingFilters {
  view: "mappings" | "coverage";
  search: string;
  status: "all" | "active" | "disabled";
  channel: string;
  country: string;
  product: string;
  mode: "list" | "create";
  selectedId: string | null;
  draftUrl: string;
}

export type UrlMappingAdminActionData =
  | {
      status: "success";
      kind: "mapping";
      message: string;
      mappingId: string;
    }
  | {
      status: "success";
      kind: "exception";
      message: string;
      exceptionId: string;
    }
  | {
      status: "invalid";
      errors: string[];
      draft: DestinationUrlMappingDraft | null;
    }
  | {
      status: "duplicate";
      message: string;
      existingId: string;
    }
  | {
      status: "conflict";
      message: string;
      conflict: DestinationUrlMappingConflict;
    }
  | {
      status: "not_found";
      message: string;
    }
  | {
      status: "unauthorized";
      message: string;
    };
