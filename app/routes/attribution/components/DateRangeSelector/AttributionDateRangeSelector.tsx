import { CalendarRange, Search } from "lucide-react";
import React from "react";

import {
  DateRangeFields,
  monthDescriptorOptions,
  readDateRangeSubmission,
} from "~/components/DateRangeFields/DateRangeFields";
import type {
  DateRangeFieldsState,
  DateRangeMonthOption,
} from "~/components/DateRangeFields/DateRangeFields.types";
import { Button } from "~/components/ui/button";
import { monthYm } from "~/lib/months/months";
import { resolveMonthValueForDate } from "../../../attribution.model";
import type {
  AttributionDateRangeSelection,
  AttributionDateRangeSelectorProps,
} from "./AttributionDateRangeSelector.types";

export function AttributionDateRangeSelector({
  months,
  activeMonthYm,
  reportingScope,
  onApply,
}: AttributionDateRangeSelectorProps) {
  return (
    <AttributionDateRangeSelectorForm
      key={`${reportingScope.range}:${activeMonthYm}:${reportingScope.since}:${reportingScope.until}`}
      months={months}
      activeMonthYm={activeMonthYm}
      reportingScope={reportingScope}
      onApply={onApply}
    />
  );
}

function AttributionDateRangeSelectorForm({
  months,
  activeMonthYm,
  reportingScope,
  onApply,
}: AttributionDateRangeSelectorProps) {
  const monthOptions: ReadonlyArray<DateRangeMonthOption> =
    monthDescriptorOptions(months);
  const defaultMonth: string = months[months.length - 1]?.key ?? "";
  const initialMonth: string = resolveInitialMonth(
    months,
    activeMonthYm,
    reportingScope,
    defaultMonth,
  );
  const initialMonthRange: { from: string; to: string } = monthRangeForValue(
    months,
    initialMonth,
  );
  const [error, setError] = React.useState<string | null>(null);

  const handleStateChange = (): void => {
    setError(null);
  };

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const submission: DateRangeFieldsState = readDateRangeSubmission(
      new FormData(event.currentTarget),
    );
    const range: AttributionDateRangeSelection["range"] = decodeRange(
      submission.range,
    );

    if (
      range === "custom" &&
      (submission.from === "" ||
        submission.to === "" ||
        submission.from > submission.to)
    ) {
      setError("Choose a valid custom date range.");
      return;
    }

    const selection: AttributionDateRangeSelection = {
      range,
      month:
        range === "custom"
          ? (resolveMonthValueForDate(months, submission.from) ??
            submission.month)
          : submission.month,
      from: submission.from,
      to: submission.to,
    };
    onApply(selection);
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="mb-6 flex flex-wrap items-end gap-3 rounded-md border border-border bg-card px-4 py-3"
    >
      <div className="grid min-h-9 place-items-center text-muted-foreground">
        <CalendarRange className="size-4" aria-hidden />
      </div>
      <DateRangeFields
        monthOptions={monthOptions}
        initialState={{
          range: reportingScope.range,
          month: initialMonth,
          from:
            reportingScope.range === "custom"
              ? reportingScope.since
              : initialMonthRange.from,
          to:
            reportingScope.range === "custom"
              ? reportingScope.until
              : initialMonthRange.to,
        }}
        hasError={error !== null}
        onStateChange={handleStateChange}
      />
      <Button type="submit" className="cursor-pointer">
        <Search data-icon="inline-start" />
        Apply
      </Button>
      {error !== null ? (
        <p className="basis-full text-xs font-medium text-destructive">
          {error}
        </p>
      ) : null}
    </form>
  );
}

function decodeRange(value: string): AttributionDateRangeSelection["range"] {
  if (value === "month" || value === "custom") return value;
  return "month";
}

function hasMonthValue(
  months: AttributionDateRangeSelectorProps["months"],
  value: string,
): boolean {
  return months.some((option) => monthYm(option) === value);
}

function resolveInitialMonth(
  months: AttributionDateRangeSelectorProps["months"],
  activeMonthYm: string,
  reportingScope: AttributionDateRangeSelectorProps["reportingScope"],
  defaultMonth: string,
): string {
  if (reportingScope.range === "custom") {
    const customMonth: string | null = resolveMonthValueForDate(
      months,
      reportingScope.since,
    );
    if (customMonth !== null) return customMonth;
  }
  return hasMonthValue(months, activeMonthYm) ? activeMonthYm : defaultMonth;
}

function monthRangeForValue(
  months: AttributionDateRangeSelectorProps["months"],
  value: string,
): { from: string; to: string } {
  const month = months.find((option) => monthYm(option) === value);
  if (month === undefined) {
    return { from: "", to: "" };
  }
  return { from: month.since, to: month.until };
}
