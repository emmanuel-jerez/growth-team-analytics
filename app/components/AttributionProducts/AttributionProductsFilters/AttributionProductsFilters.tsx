import React from "react";
import { Search } from "lucide-react";
import { Form } from "react-router";

import { CampaignSearch } from "~/components/AttributionProducts/CampaignSearch/CampaignSearch";
import {
  DateRangeFields,
  dateRangeStateForWindow,
  monthDescriptorOptions,
} from "~/components/DateRangeFields/DateRangeFields";
import type {
  DateRangeFieldsState,
  DateRangeMonthOption,
} from "~/components/DateRangeFields/DateRangeFields.types";
import { Button } from "~/components/ui/button";
import type { AttributionProductsCampaignOption } from "~/lib/attribution-products/attribution-products.types";
import type { AttributionProductsFiltersProps } from "./AttributionProductsFilters.types";

export function AttributionProductsFilters({
  campaignOptions,
  selectedCampaign,
  months,
  since,
  until,
  isLoading,
  isCampaignListTruncated,
}: AttributionProductsFiltersProps) {
  const initialSelectedKey: string =
    campaignOptions.find(
      (option) =>
        option.advertiserName === selectedCampaign?.advertiserName &&
        option.campaignId === selectedCampaign.campaignId,
    )?.key ?? "";
  const monthOptions: ReadonlyArray<DateRangeMonthOption> =
    monthDescriptorOptions(months);
  const initialDateRangeState: DateRangeFieldsState = dateRangeStateForWindow(
    monthOptions,
    since,
    until,
  );
  const campaignFormRef = React.useRef<HTMLFormElement>(null);
  const dateFormRef = React.useRef<HTMLFormElement>(null);
  const [selectedKey, setSelectedKey] = React.useState(initialSelectedKey);
  const [dateRangeState, setDateRangeState] = React.useState(
    initialDateRangeState,
  );
  const [campaignAutoApplyRequest, setCampaignAutoApplyRequest] =
    React.useState(0);
  const [dateAutoApplyRequest, setDateAutoApplyRequest] = React.useState(0);

  React.useEffect(() => {
    if (campaignAutoApplyRequest === 0) return;
    campaignFormRef.current?.requestSubmit();
  }, [campaignAutoApplyRequest]);

  React.useEffect(() => {
    if (dateAutoApplyRequest === 0) return;
    dateFormRef.current?.requestSubmit();
  }, [dateAutoApplyRequest]);

  const handleCampaignChange = (
    event: React.ChangeEvent<HTMLSelectElement>,
  ): void => {
    setSelectedKey(event.currentTarget.value);
    setCampaignAutoApplyRequest((request: number): number => request + 1);
  };

  const handleCampaignSearchSelect = (key: string): void => {
    setSelectedKey(key);
    setCampaignAutoApplyRequest((request: number): number => request + 1);
  };

  const handleDateRangeChange = (state: DateRangeFieldsState): void => {
    setDateRangeState(state);
    if (state.range !== "custom") {
      setDateAutoApplyRequest((request: number): number => request + 1);
    }
  };

  return (
    <div className="mb-6 flex flex-wrap items-end gap-3 rounded-lg border border-border bg-card px-4 py-4">
      <Form
        ref={campaignFormRef}
        method="get"
        aria-label="Campaign filters"
        className="contents"
      >
        <label className="grid min-w-0 flex-1 basis-72 gap-1 text-sm font-medium">
          <span className="text-xs text-muted-foreground">Campaign</span>
          <select
            name="campaign"
            value={selectedKey}
            onChange={handleCampaignChange}
            disabled={campaignOptions.length === 0}
            className="h-9 min-w-0 cursor-pointer rounded-md border border-input bg-background px-3 text-sm disabled:cursor-not-allowed disabled:opacity-60"
          >
            {campaignOptions.length === 0 ? (
              <option value="">No campaigns in this window</option>
            ) : null}
            {campaignOptions.map(
              (option: AttributionProductsCampaignOption) => (
                <option key={option.key} value={option.key}>
                  {option.campaignId} — {option.advertiserName}
                </option>
              ),
            )}
          </select>
          {isCampaignListTruncated ? (
            <span className="text-xs text-amber-600 dark:text-amber-400">
              Showing the first 500 exact campaign identities.
            </span>
          ) : null}
        </label>
        <CampaignSearch
          options={campaignOptions}
          selectedKey={selectedKey}
          disabled={campaignOptions.length === 0 || isLoading}
          onSelect={handleCampaignSearchSelect}
        />
        <AppliedDateRangeInputs state={initialDateRangeState} />
      </Form>
      <Form
        ref={dateFormRef}
        method="get"
        aria-label="Date filters"
        className="contents"
      >
        <input type="hidden" name="campaign" value={selectedKey} />
        <DateRangeFields
          monthOptions={monthOptions}
          initialState={initialDateRangeState}
          onStateChange={handleDateRangeChange}
        />
        <CustomRangeApplyButton
          isVisible={dateRangeState.range === "custom"}
          isLoading={isLoading}
        />
      </Form>
    </div>
  );
}

function AppliedDateRangeInputs({ state }: { state: DateRangeFieldsState }) {
  return (
    <>
      <input type="hidden" name="range" value={state.range} />
      <input type="hidden" name="month" value={state.month} />
      <input type="hidden" name="from" value={state.from} />
      <input type="hidden" name="to" value={state.to} />
    </>
  );
}

function CustomRangeApplyButton({
  isVisible,
  isLoading,
}: {
  isVisible: boolean;
  isLoading: boolean;
}) {
  if (!isVisible) return null;
  return (
    <Button
      type="submit"
      disabled={isLoading}
      className="cursor-pointer disabled:cursor-not-allowed"
    >
      <Search data-icon="inline-start" />
      {isLoading ? "Loading…" : "Apply"}
    </Button>
  );
}
