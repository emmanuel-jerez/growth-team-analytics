export interface TableToggleOption {
  id: string;
  label: string;
}

export interface TableToggleChipsProps {
  options: ReadonlyArray<TableToggleOption>;
  selected: ReadonlySet<string>;
  onToggle: (id: string) => void;
  onSelectAll: () => void;
  onClear: () => void;
}
