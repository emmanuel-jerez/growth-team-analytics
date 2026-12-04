import clsx from "clsx";
import { Check } from "lucide-react";

import type { AttributionProductsCampaignOption } from "~/lib/attribution-products/attribution-products.types";
import type { CampaignSearchResultsProps } from "./CampaignSearchResults.types";

export function CampaignSearchResults({
  id,
  isVisible,
  options,
  selectedKey,
  onSelect,
}: CampaignSearchResultsProps) {
  if (!isVisible) return null;

  return (
    <div
      id={id}
      role="listbox"
      className="absolute top-full right-0 left-0 z-20 mt-1 max-h-64 overflow-y-auto rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md"
    >
      <EmptyCampaignSearchResults isVisible={options.length === 0} />
      {options.map((option: AttributionProductsCampaignOption) => (
        <CampaignSearchResult
          key={option.key}
          option={option}
          isSelected={option.key === selectedKey}
          onSelect={onSelect}
        />
      ))}
    </div>
  );
}

function EmptyCampaignSearchResults({ isVisible }: { isVisible: boolean }) {
  if (!isVisible) return null;
  return (
    <p className="px-3 py-2 text-sm font-normal text-muted-foreground">
      No matching campaigns.
    </p>
  );
}

function CampaignSearchResult({
  option,
  isSelected,
  onSelect,
}: {
  option: AttributionProductsCampaignOption;
  isSelected: boolean;
  onSelect: (key: string) => void;
}) {
  const handleClick = (): void => {
    onSelect(option.key);
  };

  return (
    <button
      type="button"
      role="option"
      aria-selected={isSelected}
      onClick={handleClick}
      className="flex w-full cursor-pointer items-start gap-2 rounded-sm px-3 py-2 text-left text-sm font-normal hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground focus:outline-none"
    >
      <Check
        aria-hidden="true"
        className={clsx("mt-0.5 size-4 shrink-0", {
          invisible: !isSelected,
        })}
      />
      <span className="min-w-0">
        <span className="block truncate font-medium">{option.campaignId}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {option.advertiserName}
        </span>
      </span>
    </button>
  );
}
