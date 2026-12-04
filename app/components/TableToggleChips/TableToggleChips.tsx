import clsx from "clsx";
import type {
  TableToggleChipsProps,
  TableToggleOption,
} from "./TableToggleChips.types";

export function TableToggleChips({
  options,
  selected,
  onToggle,
  onSelectAll,
  onClear,
}: TableToggleChipsProps) {
  const allSelected: boolean = options.every((o: TableToggleOption) =>
    selected.has(o.id),
  );
  const noneSelected: boolean = selected.size === 0;

  return (
    <div
      role="group"
      aria-label="Toggle visible tables"
      className="flex min-h-7 flex-wrap items-center gap-2"
    >
      <span className="mr-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
        Tables
      </span>
      {options.map((option: TableToggleOption) => {
        const active: boolean = selected.has(option.id);
        return (
          <button
            key={option.id}
            type="button"
            aria-pressed={active}
            onMouseDown={() => onToggle(option.id)}
            className={clsx(
              "inline-flex h-7 cursor-pointer items-center rounded-full border px-3 text-xs font-medium whitespace-nowrap transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none",
              {
                "border-primary/50 bg-primary/10 text-foreground hover:bg-primary/15 dark:bg-primary/15 dark:hover:bg-primary/20":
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
      <span className="mx-1 h-5 w-px bg-border" aria-hidden />
      <button
        type="button"
        onMouseDown={onSelectAll}
        disabled={allSelected}
        className={clsx(
          "inline-flex h-7 items-center rounded-md border px-2 text-xs font-semibold transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none",
          {
            "cursor-not-allowed border-border/60 bg-muted/40 text-muted-foreground/60":
              allSelected,
            "cursor-pointer border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground":
              !allSelected,
          },
        )}
      >
        All
      </button>
      <button
        type="button"
        onMouseDown={onClear}
        disabled={noneSelected}
        className={clsx(
          "inline-flex h-7 items-center rounded-md border px-2 text-xs font-semibold transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none",
          {
            "cursor-not-allowed border-border/60 bg-muted/40 text-muted-foreground/60":
              noneSelected,
            "cursor-pointer border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground":
              !noneSelected,
          },
        )}
      >
        None
      </button>
    </div>
  );
}
