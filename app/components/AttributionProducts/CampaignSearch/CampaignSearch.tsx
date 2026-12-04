import React from "react";
import { Search } from "lucide-react";

import { CampaignSearchResults } from "./components/CampaignSearchResults";
import type { CampaignSearchProps } from "./CampaignSearch.types";

const MAX_SEARCH_RESULTS = 8;

export function CampaignSearch({
  options,
  selectedKey,
  disabled,
  onSelect,
}: CampaignSearchProps) {
  const resultsId: string = React.useId();
  const [query, setQuery] = React.useState("");
  const [isOpen, setIsOpen] = React.useState(false);
  const matches: ReadonlyArray<CampaignSearchProps["options"][number]> =
    React.useMemo(() => matchingCampaigns(options, query), [options, query]);
  const hasQuery: boolean = query.trim() !== "";
  const showsResults: boolean = isOpen && hasQuery && !disabled;

  const handleQueryChange = (
    event: React.ChangeEvent<HTMLInputElement>,
  ): void => {
    setQuery(event.currentTarget.value);
    setIsOpen(true);
  };

  const handleFocus = (): void => {
    setIsOpen(true);
  };

  const handleBlur = (event: React.FocusEvent<HTMLDivElement>): void => {
    const nextTarget: EventTarget | null = event.relatedTarget;
    if (
      nextTarget instanceof Node &&
      event.currentTarget.contains(nextTarget)
    ) {
      return;
    }
    setIsOpen(false);
  };

  const handleSelect = (key: string): void => {
    setQuery("");
    setIsOpen(false);
    onSelect(key);
  };

  return (
    <div
      className="relative grid min-w-0 flex-1 basis-72 gap-1 text-sm font-medium"
      onBlur={handleBlur}
    >
      <label
        htmlFor={`${resultsId}-input`}
        className="text-xs text-muted-foreground"
      >
        Search campaigns
      </label>
      <div className="relative">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <input
          id={`${resultsId}-input`}
          type="search"
          value={query}
          onChange={handleQueryChange}
          onFocus={handleFocus}
          disabled={disabled}
          placeholder="Search campaign ID or advertiser"
          autoComplete="off"
          role="combobox"
          aria-autocomplete="list"
          aria-controls={resultsId}
          aria-expanded={showsResults}
          className="h-9 w-full min-w-0 rounded-md border border-input bg-background pr-3 pl-9 text-sm disabled:cursor-not-allowed disabled:opacity-60"
        />
      </div>
      <CampaignSearchResults
        id={resultsId}
        isVisible={showsResults}
        options={matches}
        selectedKey={selectedKey}
        onSelect={handleSelect}
      />
    </div>
  );
}

function matchingCampaigns(
  options: CampaignSearchProps["options"],
  query: string,
): ReadonlyArray<CampaignSearchProps["options"][number]> {
  const normalizedQuery: string = query.trim().toLocaleLowerCase();
  if (normalizedQuery === "") return [];

  return options
    .filter((option) =>
      `${option.campaignId} ${option.advertiserName}`
        .toLocaleLowerCase()
        .includes(normalizedQuery),
    )
    .slice(0, MAX_SEARCH_RESULTS);
}
