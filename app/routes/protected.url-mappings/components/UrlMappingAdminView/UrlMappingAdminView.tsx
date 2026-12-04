import { useActionData, useNavigation, useSearchParams } from "react-router";

import {
  AdminPageHeader,
  AdminSchemaWarning,
} from "~/components/admin/AdminRouteHelpers/AdminRouteHelpers";
import { DashboardNav } from "~/components/DashboardNav/DashboardNav";

import { overlayClientOnlyUrlMappingFilters } from "../../../protected.url-mappings.filters";
import type { UrlMappingAdminActionData } from "../../../protected.url-mappings.types";
import { ActionBanner } from "./components/ActionBanner/ActionBanner";
import { AdminViewTabs } from "./components/AdminViewTabs/AdminViewTabs";
import { CoverageReviewPanel } from "./components/CoverageReviewPanel/CoverageReviewPanel";
import { MappingEditorPanel } from "./components/MappingEditorPanel/MappingEditorPanel";
import type { UrlMappingAdminViewProps } from "./UrlMappingAdminView.types";

export function UrlMappingAdminView({ loaderData }: UrlMappingAdminViewProps) {
  const actionData = useActionData<UrlMappingAdminActionData>();
  const navigation = useNavigation();
  const [searchParams] = useSearchParams();
  const isSubmitting = navigation.state === "submitting";
  // mode/draftUrl navigations skip the loader (client-only revalidation
  // params), so overlay them from the live URL; a client-only switch into
  // create mode must also drop the loader's stale selected mapping.
  const filters = overlayClientOnlyUrlMappingFilters(
    loaderData.filters,
    searchParams,
  );
  const data: UrlMappingAdminViewProps["loaderData"] = {
    ...loaderData,
    filters,
    selectedMapping:
      filters.mode === "create" ? null : loaderData.selectedMapping,
  };

  return (
    <main className="mx-auto w-full max-w-[1500px] px-4 pb-12 sm:px-6 lg:px-8">
      <DashboardNav />
      <AdminPageHeader
        title="Destination URL mappings"
        canMutate={loaderData.canMutate}
      />
      <AdminSchemaWarning warning={loaderData.schemaWarning} />
      <ActionBanner actionData={actionData} />
      <AdminViewTabs
        filters={data.filters}
        coverageFilters={data.coverageReview.filters}
      />
      <MappingEditorPanel
        isVisible={data.filters.view === "mappings"}
        data={data}
        actionData={actionData}
        isSubmitting={isSubmitting}
      />
      <CoverageReviewPanel
        isVisible={data.filters.view === "coverage"}
        review={data.coverageReview}
        mappingFilters={data.filters}
        products={data.products}
        canMutate={data.canMutate}
      />
    </main>
  );
}
