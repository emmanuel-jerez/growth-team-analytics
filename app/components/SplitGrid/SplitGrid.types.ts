import type {
  WideGridColumnGroup,
  WideGridRow,
} from "~/components/WideGrid/WideGrid.types";

export interface SplitGridProps {
  groups: ReadonlyArray<WideGridColumnGroup>;
  rows: ReadonlyArray<WideGridRow>;
  totals: WideGridRow | null;
}
