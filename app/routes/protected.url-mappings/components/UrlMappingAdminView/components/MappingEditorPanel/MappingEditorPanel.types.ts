import type {
  UrlMappingAdminActionData,
  UrlMappingAdminLoaderData,
} from "../../../../../protected.url-mappings.types";

export interface MappingEditorPanelProps {
  isVisible: boolean;
  data: UrlMappingAdminLoaderData;
  actionData: UrlMappingAdminActionData | undefined;
  isSubmitting: boolean;
}
