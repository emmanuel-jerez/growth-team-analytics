import type {
  WideGridCell,
  WideGridColumn,
  WideGridColumnGroup,
  WideGridRow,
  WideGridSortDirection,
  WideGridSortState,
} from "./WideGrid.types";

/**
 * Sentinel column key for the leading date column. Rows arrive from the loader
 * in ascending date order, so the date sort compares original row position
 * instead of reparsing the already-formatted `date` display string.
 */
export const WIDE_GRID_DATE_SORT_KEY: string = "__date";

const MISSING_DISPLAY: string = "—";

interface IndexedRow {
  row: WideGridRow;
  index: number;
}

/**
 * Direction the first press on a header should produce. Metrics read best
 * largest-first, text labels alphabetically, and the date column already
 * renders oldest-first so its only useful first press is the reverse.
 */
export function initialWideGridSortDirection(
  group: WideGridColumnGroup,
  key: string,
): WideGridSortDirection {
  if (key === WIDE_GRID_DATE_SORT_KEY) return "descending";
  const column: WideGridColumn | undefined = group.columns.find(
    (candidate: WideGridColumn) => candidate.key === key,
  );
  return column?.align === "left" ? "ascending" : "descending";
}

/**
 * Header presses cycle through the column's natural first direction, its
 * reverse, then back to the loader's original ordering. Returning to the
 * unsorted state matters here because that state is chronological, which is
 * the reading order for a daily grid.
 */
export function nextWideGridSortState(
  current: WideGridSortState | null,
  key: string,
  initialDirection: WideGridSortDirection,
): WideGridSortState | null {
  if (current === null || current.key !== key) {
    return { key, direction: initialDirection };
  }
  if (current.direction === initialDirection) {
    return {
      key,
      direction: initialDirection === "ascending" ? "descending" : "ascending",
    };
  }
  return null;
}

export function sortWideGridRows(
  rows: ReadonlyArray<WideGridRow>,
  sort: WideGridSortState | null,
): ReadonlyArray<WideGridRow> {
  if (sort === null) return rows;

  const indexed: ReadonlyArray<IndexedRow> = rows.map(
    (row: WideGridRow, index: number) => ({ row, index }),
  );
  const sorted: Array<IndexedRow> = [...indexed].sort(
    (left: IndexedRow, right: IndexedRow) =>
      compareIndexedRows(left, right, sort),
  );
  return sorted.map((entry: IndexedRow) => entry.row);
}

function compareIndexedRows(
  left: IndexedRow,
  right: IndexedRow,
  sort: WideGridSortState,
): number {
  const comparison: number =
    sort.key === WIDE_GRID_DATE_SORT_KEY
      ? applyDirection(left.index - right.index, sort.direction)
      : compareCells(
          left.row.cells[sort.key],
          right.row.cells[sort.key],
          sort.direction,
        );
  if (comparison !== 0) return comparison;
  return left.index - right.index;
}

function compareCells(
  left: WideGridCell | undefined,
  right: WideGridCell | undefined,
  direction: WideGridSortDirection,
): number {
  const leftValue: number | string | null = sortableValue(left);
  const rightValue: number | string | null = sortableValue(right);

  // Missing metrics sink to the bottom in both directions so flipping the
  // direction never buries the populated days under a block of dashes.
  if (leftValue === null || rightValue === null) {
    if (leftValue === rightValue) return 0;
    return leftValue === null ? 1 : -1;
  }

  const comparison: number =
    typeof leftValue === "string" && typeof rightValue === "string"
      ? leftValue.localeCompare(rightValue)
      : Number(leftValue) - Number(rightValue);
  return applyDirection(comparison, direction);
}

function sortableValue(cell: WideGridCell | undefined): number | string | null {
  if (cell === undefined) return null;
  if (cell.sortValue !== undefined) return cell.sortValue;
  const display: string = cell.display.trim();
  if (display === "" || display === MISSING_DISPLAY) return null;
  return display;
}

function applyDirection(
  comparison: number,
  direction: WideGridSortDirection,
): number {
  return direction === "ascending" ? comparison : -comparison;
}
