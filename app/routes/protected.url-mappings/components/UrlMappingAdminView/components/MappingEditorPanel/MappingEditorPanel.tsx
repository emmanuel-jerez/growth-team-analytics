import { FilterBar } from "../FilterBar/FilterBar";
import { MappingWorkspace } from "../MappingWorkspace/MappingWorkspace";
import { MappingsTable } from "../MappingsTable/MappingsTable";
import type { MappingEditorPanelProps } from "./MappingEditorPanel.types";

export function MappingEditorPanel({
  isVisible,
  data,
  actionData,
  isSubmitting,
}: MappingEditorPanelProps) {
  if (!isVisible) return null;

  return (
    <>
      <FilterBar filters={data.filters} options={data} />
      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_420px]">
        <MappingsTable
          mappings={data.mappings}
          selectedId={data.selectedMapping?.id ?? null}
          filters={data.filters}
        />
        <MappingWorkspace
          data={data}
          actionData={actionData}
          isSubmitting={isSubmitting}
        />
      </div>
    </>
  );
}
