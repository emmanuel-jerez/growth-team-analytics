import type {
  UrlMappingAdminActionData,
  UrlMappingAdminLoaderData,
} from "../../../../../protected.url-mappings.types";

export interface MappingWorkspaceProps {
  data: UrlMappingAdminLoaderData;
  actionData: UrlMappingAdminActionData | undefined;
  isSubmitting: boolean;
}
