import type { WideGridColumnGroup } from "~/components/WideGrid/WideGrid.types";
import { SplitGridPanel } from "./components/SplitGridPanel/SplitGridPanel";
import type { SplitGridProps } from "./SplitGrid.types";

/**
 * Renders the same rows as `WideGrid`, but as one standalone table per column
 * group instead of a single grid with every group appended side by side. Each
 * panel owns its own sort state, so sorting one table never reorders another.
 */
export function SplitGrid({ groups, rows, totals }: SplitGridProps) {
  return (
    <div className="flex flex-col gap-6">
      {groups.map((group: WideGridColumnGroup) => (
        <SplitGridPanel
          key={group.id}
          group={group}
          rows={rows}
          totals={totals}
        />
      ))}
    </div>
  );
}
