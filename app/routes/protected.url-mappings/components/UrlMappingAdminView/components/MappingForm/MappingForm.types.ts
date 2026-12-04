import type { DestinationUrlMapping } from "~/lib/db/db.types";

import type {
  UrlMappingAdminActionData,
  UrlMappingAdminLoaderData,
} from "../../../../../protected.url-mappings.types";

export interface MappingFormProps {
  title: string;
  mode: "create" | "update";
  mapping: DestinationUrlMapping | null;
  data: UrlMappingAdminLoaderData;
  actionData: UrlMappingAdminActionData | undefined;
  isSubmitting: boolean;
}

export interface MappingFormValues {
  destinationUrl: string;
  channelSlug: string;
  countryCode: string;
  productSlug: string;
  label: string;
  notes: string;
}

export interface MappingFormReadiness {
  isComplete: boolean;
  isDirty: boolean;
  canSubmit: boolean;
}
