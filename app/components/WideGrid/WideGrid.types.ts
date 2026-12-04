export interface WideGridColumn {
  key: string;
  label: string;
  align: "left" | "right";
}

export interface WideGridColumnGroup {
  id: string;
  label: string;
  columns: ReadonlyArray<WideGridColumn>;
}

export interface WideGridCell {
  display: string;
  toneClass?: string;
  /**
   * Raw comparable value behind `display`, used only for sorting. `null` means
   * the underlying metric is missing, which always sorts last. When omitted the
   * sorter falls back to comparing `display` as text, which is correct for
   * label columns such as notes and wrong for formatted numbers — numeric
   * columns must set this.
   */
  sortValue?: number | null;
}

export interface WideGridRow {
  date: string;
  dayOfWeek: string;
  isWeekend: boolean;
  isPending: boolean;
  cells: Readonly<Record<string, WideGridCell>>;
}

export type WideGridSortDirection = "ascending" | "descending";

export interface WideGridSortState {
  key: string;
  direction: WideGridSortDirection;
}

/**
 * `viewport` fills the remaining page height for the single combined grid.
 * `panel` caps each stacked per-table panel so a screenful still shows more
 * than one table.
 */
export type WideGridMaxHeight = "viewport" | "panel";

export interface WideGridProps {
  groups: ReadonlyArray<WideGridColumnGroup>;
  rows: ReadonlyArray<WideGridRow>;
  totals: WideGridRow | null;
  maxHeight?: WideGridMaxHeight;
  /**
   * The spanning group-label row only earns its space when several groups are
   * appended together. Set this to `false` when the caller already labels the
   * grid outside the scroll container — the centred label would otherwise sit
   * off-screen whenever the table scrolls horizontally.
   */
  showGroupLabels?: boolean;
  /**
   * Omit `onSort` to render inert headers. Passing it turns the date column and
   * every metric column header into a sort control reporting back to the owner
   * of this grid instance only. The day-of-week column stays inert: its values
   * only sort alphabetically, which says nothing useful about a weekday.
   */
  sort?: WideGridSortState | null;
  onSort?: (key: string) => void;
}
