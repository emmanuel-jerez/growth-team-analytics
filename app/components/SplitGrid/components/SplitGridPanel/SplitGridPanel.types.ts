import type {
  WideGridColumnGroup,
  WideGridRow,
} from "~/components/WideGrid/WideGrid.types";

export interface SplitGridPanelProps {
  group: WideGridColumnGroup;
  rows: ReadonlyArray<WideGridRow>;
  totals: WideGridRow | null;
}
