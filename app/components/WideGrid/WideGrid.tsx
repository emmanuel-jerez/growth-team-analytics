import clsx from "clsx";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import React from "react";
import { WIDE_GRID_DATE_SORT_KEY } from "./WideGrid.sort";
import type {
  WideGridCell,
  WideGridColumn,
  WideGridColumnGroup,
  WideGridMaxHeight,
  WideGridProps,
  WideGridRow,
  WideGridSortDirection,
  WideGridSortState,
} from "./WideGrid.types";

const PLACEHOLDER: WideGridCell = { display: "—" };

const DATE_COLUMN_CLASS: string = "w-28 min-w-28 max-w-28";
const DAY_COLUMN_CLASS: string = "left-28 w-20 min-w-20 max-w-20";
const STICKY_DATE_CLASS: string = "sticky left-0 z-20 border-r border-border";
const STICKY_DAY_CLASS: string = "sticky z-20 border-r border-border";
const GROUP_HEADER_CLASS: string = "sticky top-0 z-40 bg-card";
const COLUMN_HEADER_BELOW_GROUP_CLASS: string = "sticky top-8 z-40 bg-card";
const COLUMN_HEADER_TOP_CLASS: string = "sticky top-0 z-40 bg-card";
const STICKY_HEADER_COLUMN_CLASS: string = "z-50 bg-card";
const STICKY_BODY_COLUMN_CLASS: string =
  "bg-card transition-colors group-hover:bg-muted";
const HEADER_CELL_CLASS: string =
  "p-2 text-xs font-medium text-muted-foreground";
const SORT_BUTTON_CLASS: string =
  "flex w-full cursor-pointer items-center gap-1 hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none";

const MAX_HEIGHT_CLASS: Readonly<Record<WideGridMaxHeight, string>> = {
  viewport: "min-h-[18rem] max-h-[calc(100vh-18rem)] md:min-h-[24rem]",
  panel: "max-h-[26rem]",
};

function cellFor(row: WideGridRow, key: string): WideGridCell {
  return row.cells[key] ?? PLACEHOLDER;
}

function ariaSortFor(
  sortKey: string,
  sort: WideGridSortState | null,
  isSortable: boolean,
): "ascending" | "descending" | "none" | undefined {
  if (!isSortable) return undefined;
  if (sort === null || sort.key !== sortKey) return "none";
  return sort.direction;
}

function SortIndicator({
  direction,
}: {
  direction: WideGridSortDirection | null;
}) {
  if (direction === null) {
    return <ArrowUpDown className="size-3 shrink-0 opacity-40" aria-hidden />;
  }
  if (direction === "ascending") {
    return <ArrowUp className="size-3 shrink-0" aria-hidden />;
  }
  return <ArrowDown className="size-3 shrink-0" aria-hidden />;
}

/**
 * Renders the header label as a sort control when the grid owner supplied an
 * `onSort`, and as plain text otherwise. Reversing the flex row keeps the label
 * against the right edge for numeric columns so it stays aligned with its
 * values.
 *
 * Sorting fires on click, not pointer-down, which is the drag exception in
 * `rules/frontend-interactions.md` rather than a departure from it. This grid
 * is deliberately wider than its viewport and its header is sticky inside the
 * scroll container, so on touch a horizontal drag to reach the right-hand
 * columns usually starts on a header — pointer-down would sort the table
 * mid-gesture.
 */
function HeaderLabel({
  label,
  sortKey,
  align,
  sort,
  onSort,
}: {
  label: string;
  sortKey: string;
  align: "left" | "right";
  sort: WideGridSortState | null;
  onSort: ((key: string) => void) | undefined;
}) {
  if (onSort === undefined) return label;

  const activeDirection: WideGridSortDirection | null =
    sort !== null && sort.key === sortKey ? sort.direction : null;
  const handleClick = (): void => {
    onSort(sortKey);
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      className={clsx(SORT_BUTTON_CLASS, {
        "flex-row-reverse": align === "right",
      })}
    >
      <span className="truncate">{label}</span>
      <SortIndicator direction={activeDirection} />
    </button>
  );
}

function GroupHeaderRow({
  groups,
  isVisible,
}: {
  groups: ReadonlyArray<WideGridColumnGroup>;
  isVisible: boolean;
}) {
  if (!isVisible) return null;

  return (
    <tr className="border-b border-border">
      <th
        className={clsx(
          HEADER_CELL_CLASS,
          "text-left",
          GROUP_HEADER_CLASS,
          DATE_COLUMN_CLASS,
          STICKY_DATE_CLASS,
          STICKY_HEADER_COLUMN_CLASS,
        )}
      />
      <th
        className={clsx(
          HEADER_CELL_CLASS,
          "text-left",
          GROUP_HEADER_CLASS,
          DAY_COLUMN_CLASS,
          STICKY_DAY_CLASS,
          STICKY_HEADER_COLUMN_CLASS,
        )}
      />
      {groups.map((group: WideGridColumnGroup) => (
        <th
          key={group.id}
          colSpan={group.columns.length}
          className={clsx(
            "border-l border-border p-2 text-center text-xs font-semibold tracking-wide text-foreground uppercase",
            GROUP_HEADER_CLASS,
          )}
        >
          {group.label}
        </th>
      ))}
    </tr>
  );
}

function DateCell({ row }: { row: WideGridRow }) {
  return (
    <td
      className={clsx(
        "p-2 text-sm tabular-nums whitespace-nowrap",
        DATE_COLUMN_CLASS,
        STICKY_DATE_CLASS,
        STICKY_BODY_COLUMN_CLASS,
      )}
    >
      {row.date}
    </td>
  );
}

function DowCell({ row }: { row: WideGridRow }) {
  return (
    <td
      className={clsx(
        "p-2 text-sm whitespace-nowrap",
        DAY_COLUMN_CLASS,
        STICKY_DAY_CLASS,
        STICKY_BODY_COLUMN_CLASS,
      )}
    >
      {row.dayOfWeek.slice(0, 3)}
    </td>
  );
}

export function WideGrid({
  groups,
  rows,
  totals,
  maxHeight = "viewport",
  showGroupLabels = true,
  sort = null,
  onSort,
}: WideGridProps) {
  const isSortable: boolean = onSort !== undefined;
  const columnHeaderClass: string = showGroupLabels
    ? COLUMN_HEADER_BELOW_GROUP_CLASS
    : COLUMN_HEADER_TOP_CLASS;
  const allColumns: ReadonlyArray<{
    group: WideGridColumnGroup;
    column: WideGridColumn;
  }> = React.useMemo(
    () =>
      groups.flatMap((group: WideGridColumnGroup) =>
        group.columns.map((column: WideGridColumn) => ({ group, column })),
      ),
    [groups],
  );

  return (
    <div
      className={clsx(
        "relative overflow-auto rounded-lg border border-border",
        MAX_HEIGHT_CLASS[maxHeight],
      )}
    >
      <table className="w-max min-w-full border-separate border-spacing-0 text-sm">
        <thead>
          <GroupHeaderRow groups={groups} isVisible={showGroupLabels} />

          {/* Column header row */}
          <tr className="border-b border-border">
            <th
              aria-sort={ariaSortFor(WIDE_GRID_DATE_SORT_KEY, sort, isSortable)}
              className={clsx(
                HEADER_CELL_CLASS,
                "text-left",
                columnHeaderClass,
                DATE_COLUMN_CLASS,
                STICKY_DATE_CLASS,
                STICKY_HEADER_COLUMN_CLASS,
              )}
            >
              <HeaderLabel
                label="Date"
                sortKey={WIDE_GRID_DATE_SORT_KEY}
                align="left"
                sort={sort}
                onSort={onSort}
              />
            </th>
            <th
              className={clsx(
                HEADER_CELL_CLASS,
                "text-left",
                columnHeaderClass,
                DAY_COLUMN_CLASS,
                STICKY_DAY_CLASS,
                STICKY_HEADER_COLUMN_CLASS,
              )}
            >
              Day
            </th>
            {allColumns.map(
              ({
                group,
                column,
              }: {
                group: WideGridColumnGroup;
                column: WideGridColumn;
              }) => {
                const isFirstInGroup: boolean =
                  group.columns[0]?.key === column.key;
                return (
                  <th
                    key={`${group.id}-${column.key}`}
                    aria-sort={ariaSortFor(column.key, sort, isSortable)}
                    className={clsx(HEADER_CELL_CLASS, columnHeaderClass, {
                      "text-right": column.align === "right",
                      "border-l border-border": isFirstInGroup,
                    })}
                  >
                    <HeaderLabel
                      label={column.label}
                      sortKey={column.key}
                      align={column.align}
                      sort={sort}
                      onSort={onSort}
                    />
                  </th>
                );
              },
            )}
          </tr>
        </thead>

        <tbody>
          {rows.map((row: WideGridRow) => (
            <tr
              key={row.date}
              className={clsx("group border-b border-border", {
                "opacity-60": row.isPending,
              })}
            >
              <DateCell row={row} />
              <DowCell row={row} />
              {allColumns.map(
                ({
                  group,
                  column,
                }: {
                  group: WideGridColumnGroup;
                  column: WideGridColumn;
                }) => {
                  const cell: WideGridCell = cellFor(row, column.key);
                  const isFirstInGroup: boolean =
                    group.columns[0]?.key === column.key;
                  return (
                    <td
                      key={`${group.id}-${column.key}`}
                      className={clsx(
                        "p-2 text-sm tabular-nums whitespace-nowrap",
                        "transition-colors group-hover:bg-muted/50",
                        {
                          "text-right": column.align === "right",
                          "border-l border-border": isFirstInGroup,
                          [cell.toneClass ?? ""]: cell.toneClass !== undefined,
                        },
                      )}
                    >
                      {cell.display}
                    </td>
                  );
                },
              )}
            </tr>
          ))}
        </tbody>

        {totals !== null && (
          <tfoot className="sticky bottom-0 z-30 bg-card border-t-2 border-border">
            <tr className="font-semibold">
              <td
                className={clsx(
                  "p-2 text-sm",
                  DATE_COLUMN_CLASS,
                  STICKY_DATE_CLASS,
                  "bg-card",
                  STICKY_HEADER_COLUMN_CLASS,
                )}
              >
                Total
              </td>
              <td
                className={clsx(
                  "p-2",
                  DAY_COLUMN_CLASS,
                  STICKY_DAY_CLASS,
                  "bg-card",
                  STICKY_HEADER_COLUMN_CLASS,
                )}
              />
              {allColumns.map(
                ({
                  group,
                  column,
                }: {
                  group: WideGridColumnGroup;
                  column: WideGridColumn;
                }) => {
                  const cell: WideGridCell = cellFor(totals, column.key);
                  const isFirstInGroup: boolean =
                    group.columns[0]?.key === column.key;
                  return (
                    <td
                      key={`${group.id}-${column.key}`}
                      className={clsx(
                        "p-2 text-sm tabular-nums whitespace-nowrap",
                        {
                          "text-right": column.align === "right",
                          "border-l border-border": isFirstInGroup,
                          [cell.toneClass ?? ""]: cell.toneClass !== undefined,
                        },
                      )}
                    >
                      {cell.display}
                    </td>
                  );
                },
              )}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
