import { MappingForm } from "../MappingForm/MappingForm";
import { SnapshotsPanel } from "../SnapshotsPanel/SnapshotsPanel";
import type { MappingWorkspaceProps } from "./MappingWorkspace.types";

const MAPPING_WORKSPACE_ID = "url-mapping-workspace";

export function MappingWorkspace({
  data,
  actionData,
  isSubmitting,
}: MappingWorkspaceProps) {
  const formKey =
    data.selectedMapping === null
      ? createMappingFormKey(actionData, data.filters.draftUrl)
      : `${data.selectedMapping.id}:${data.selectedMapping.version}`;

  return (
    <aside
      id={MAPPING_WORKSPACE_ID}
      className="grid scroll-mt-4 gap-6 xl:sticky xl:top-4 xl:self-start"
    >
      <MappingForm
        key={formKey}
        title={
          data.selectedMapping === null ? "Create mapping" : "Edit mapping"
        }
        mode={data.selectedMapping === null ? "create" : "update"}
        mapping={data.selectedMapping}
        data={data}
        actionData={actionData}
        isSubmitting={isSubmitting}
      />
      <SnapshotsPanel
        mapping={data.selectedMapping}
        snapshots={data.snapshots}
        isSubmitting={isSubmitting}
        canMutate={data.canMutate}
      />
    </aside>
  );
}

function createMappingFormKey(
  actionData: MappingWorkspaceProps["actionData"],
  draftUrl: string,
): string {
  if (actionData?.status === "success" && actionData.kind === "mapping") {
    return `create:${actionData.mappingId}`;
  }
  return `create:${draftUrl}`;
}
