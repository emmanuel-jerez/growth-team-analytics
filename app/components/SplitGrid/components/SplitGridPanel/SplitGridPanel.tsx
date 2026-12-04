import React from "react";
import { WideGrid } from "~/components/WideGrid/WideGrid";
import {
  initialWideGridSortDirection,
  nextWideGridSortState,
  sortWideGridRows,
} from "~/components/WideGrid/WideGrid.sort";
import type {
  WideGridColumnGroup,
  WideGridRow,
  WideGridSortState,
} from "~/components/WideGrid/WideGrid.types";
import type { SplitGridPanelProps } from "./SplitGridPanel.types";

/**
 * One column group rendered as a standalone table. Sort state is component
 * state rather than URL state: it is a transient reading aid, and keeping it
 * local is what makes each panel independent of its siblings.
 */
export function SplitGridPanel({ group, rows, totals }: SplitGridPanelProps) {
  const [sort, setSort] = React.useState<WideGridSortState | null>(null);

  const groups: ReadonlyArray<WideGridColumnGroup> = React.useMemo(
    () => [group],
    [group],
  );
  const sortedRows: ReadonlyArray<WideGridRow> = React.useMemo(
    () => sortWideGridRows(rows, sort),
    [rows, sort],
  );

  const handleSort = (key: string): void => {
    setSort((current: WideGridSortState | null) =>
      nextWideGridSortState(
        current,
        key,
        initialWideGridSortDirection(group, key),
      ),
    );
  };

  // The heading lives outside the scroll container so it stays visible when a
  // wide table is scrolled sideways, which the in-table group label cannot do.
  const headingId: string = `split-grid-panel-${group.id}`;

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <h3
        id={headingId}
        className="text-xs font-semibold tracking-wide text-foreground uppercase"
      >
        {group.label}
      </h3>
      <WideGrid
        groups={groups}
        rows={sortedRows}
        totals={totals}
        maxHeight="panel"
        showGroupLabels={false}
        sort={sort}
        onSort={handleSort}
      />
    </section>
  );
}
