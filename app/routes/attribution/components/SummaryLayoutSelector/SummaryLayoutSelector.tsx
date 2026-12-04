import clsx from "clsx";
import type {
  SummaryLayoutOption,
  SummaryLayoutSelectorProps,
} from "./SummaryLayoutSelector.types";

const LAYOUT_OPTIONS: ReadonlyArray<SummaryLayoutOption> = [
  {
    id: "combined",
    label: "Combined",
    title: "Show every selected table as one wide grid",
  },
  {
    id: "split",
    label: "Individual",
    title: "Show each selected table on its own, with sortable columns",
  },
];

export function SummaryLayoutSelector({
  layout,
  onSelect,
}: SummaryLayoutSelectorProps) {
  return (
    <div
      role="group"
      aria-label="Daily performance layout"
      className="flex min-h-7 flex-wrap items-center gap-2"
    >
      <span className="mr-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
        Layout
      </span>
      {LAYOUT_OPTIONS.map((option: SummaryLayoutOption) => {
        const active: boolean = option.id === layout;
        const handlePointerDown = (): void => {
          onSelect(option.id);
        };

        return (
          <button
            key={option.id}
            type="button"
            aria-pressed={active}
            title={option.title}
            onPointerDown={handlePointerDown}
            className={clsx(
              "inline-flex h-7 cursor-pointer items-center rounded-full border px-3 text-xs font-medium whitespace-nowrap transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none",
              {
                "border-primary bg-primary text-primary-foreground hover:bg-primary/90":
                  active,
                "border-border bg-transparent text-muted-foreground hover:bg-muted hover:text-foreground":
                  !active,
              },
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
