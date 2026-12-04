import clsx from "clsx";
import type { TableToggleOption } from "~/components/TableToggleChips/TableToggleChips.types";
import type { CampaignSelectorProps } from "./CampaignSelector.types";

export function CampaignSelector({
  options,
  activeId,
  onSelect,
}: CampaignSelectorProps) {
  return (
    <div
      role="group"
      aria-label="Select campaign"
      className="flex min-h-7 flex-wrap items-center gap-2"
    >
      <span className="mr-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
        Campaign
      </span>
      {options.map((option: TableToggleOption) => {
        const active: boolean = option.id === activeId;
        const handlePointerDown = (): void => {
          onSelect(option.id);
        };

        return (
          <button
            key={option.id}
            type="button"
            aria-pressed={active}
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
