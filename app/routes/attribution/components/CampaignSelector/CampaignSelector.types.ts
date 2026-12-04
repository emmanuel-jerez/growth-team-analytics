import type { TableToggleOption } from "~/components/TableToggleChips/TableToggleChips.types";

export interface CampaignSelectorProps {
  options: ReadonlyArray<TableToggleOption>;
  activeId: string;
  onSelect: (id: string) => void;
}
