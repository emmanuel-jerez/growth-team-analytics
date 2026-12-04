import React from "react";

import {
  formatMonthYear,
  monthYear,
  monthYm,
  type MonthDescriptor,
} from "~/lib/months/months";
import type {
  DateRangeFieldNames,
  DateRangeFieldsProps,
  DateRangeFieldsState,
  DateRangeMonthOption,
} from "./DateRangeFields.types";

const DEFAULT_FIELD_NAMES: DateRangeFieldNames = {
  range: "range",
  month: "month",
  from: "from",
  to: "to",
};

/**
 * Standard date-picker interaction for this app: a Range select
 * (Month | Custom, plus optional leading options) that swaps between a month
 * dropdown and a From/To pair. In month mode the resolved month window is
 * submitted through hidden inputs under the `from`/`to` field names, so
 * consumers that only read a from/to window need no loader changes.
 */
export function DateRangeFields({
  monthOptions,
  initialState,
  names,
  leadingRangeOptions = [],
  hasError = false,
  onStateChange,
}: DateRangeFieldsProps) {
  const fieldNames: DateRangeFieldNames = { ...DEFAULT_FIELD_NAMES, ...names };
  const [range, setRange] = React.useState(initialState.range);
  const [month, setMonth] = React.useState(initialState.month);
  const [from, setFrom] = React.useState(initialState.from);
  const [to, setTo] = React.useState(initialState.to);

  const monthWindow: { from: string; to: string } = monthWindowForValue(
    monthOptions,
    month,
  );

  const emitState = (next: DateRangeFieldsState): void => {
    onStateChange?.(resolveDateRangeState(monthOptions, next));
  };

  const handleRangeChange = (
    event: React.ChangeEvent<HTMLSelectElement>,
  ): void => {
    const nextRange: string = event.currentTarget.value;
    let nextFrom: string = from;
    let nextTo: string = to;
    if (nextRange === "custom" && range !== "custom") {
      nextFrom = monthWindow.from;
      nextTo = monthWindow.to;
      setFrom(nextFrom);
      setTo(nextTo);
    }
    setRange(nextRange);
    emitState({ range: nextRange, month, from: nextFrom, to: nextTo });
  };

  const handleMonthChange = (
    event: React.ChangeEvent<HTMLSelectElement>,
  ): void => {
    const nextMonth: string = event.currentTarget.value;
    setMonth(nextMonth);
    emitState({ range, month: nextMonth, from, to });
  };

  const handleFromChange = (
    event: React.ChangeEvent<HTMLInputElement>,
  ): void => {
    const nextFrom: string = event.currentTarget.value;
    const nextMonth: string =
      monthValueForDate(monthOptions, nextFrom) ?? month;
    setFrom(nextFrom);
    setMonth(nextMonth);
    emitState({ range, month: nextMonth, from: nextFrom, to });
  };

  const handleToChange = (event: React.ChangeEvent<HTMLInputElement>): void => {
    const nextTo: string = event.currentTarget.value;
    setTo(nextTo);
    emitState({ range, month, from, to: nextTo });
  };

  return (
    <>
      <label className="grid gap-1 text-sm font-medium">
        <span className="text-xs text-muted-foreground">Range</span>
        <select
          name={fieldNames.range}
          value={range}
          onChange={handleRangeChange}
          className="h-9 min-w-32 cursor-pointer rounded-md border border-input bg-background px-3 text-sm"
        >
          {leadingRangeOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
          <option value="month">Month</option>
          <option value="custom">Custom</option>
        </select>
      </label>
      <MonthField
        isVisible={range === "month"}
        fieldNames={fieldNames}
        monthOptions={monthOptions}
        month={month}
        monthWindow={monthWindow}
        onChange={handleMonthChange}
      />
      <CustomWindowFields
        isVisible={range === "custom"}
        fieldNames={fieldNames}
        month={month}
        from={from}
        to={to}
        hasError={hasError}
        onFromChange={handleFromChange}
        onToChange={handleToChange}
      />
    </>
  );
}

function MonthField({
  isVisible,
  fieldNames,
  monthOptions,
  month,
  monthWindow,
  onChange,
}: {
  isVisible: boolean;
  fieldNames: DateRangeFieldNames;
  monthOptions: ReadonlyArray<DateRangeMonthOption>;
  month: string;
  monthWindow: { from: string; to: string };
  onChange: (event: React.ChangeEvent<HTMLSelectElement>) => void;
}) {
  if (!isVisible) return null;
  return (
    <>
      <label className="grid gap-1 text-sm font-medium">
        <span className="text-xs text-muted-foreground">Month</span>
        <select
          name={fieldNames.month}
          value={month}
          onChange={onChange}
          className="h-9 min-w-40 cursor-pointer rounded-md border border-input bg-background px-3 text-sm"
        >
          {monthOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      <input type="hidden" name={fieldNames.from} value={monthWindow.from} />
      <input type="hidden" name={fieldNames.to} value={monthWindow.to} />
    </>
  );
}

function CustomWindowFields({
  isVisible,
  fieldNames,
  month,
  from,
  to,
  hasError,
  onFromChange,
  onToChange,
}: {
  isVisible: boolean;
  fieldNames: DateRangeFieldNames;
  month: string;
  from: string;
  to: string;
  hasError: boolean;
  onFromChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  onToChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
}) {
  if (!isVisible) return null;
  return (
    <>
      <input type="hidden" name={fieldNames.month} value={month} />
      <label className="grid gap-1 text-sm font-medium">
        <span className="text-xs text-muted-foreground">From</span>
        <input
          type="date"
          name={fieldNames.from}
          value={from}
          onChange={onFromChange}
          required
          aria-invalid={hasError}
          className="h-9 min-w-38 rounded-md border border-input bg-background px-3 text-sm"
        />
      </label>
      <label className="grid gap-1 text-sm font-medium">
        <span className="text-xs text-muted-foreground">To</span>
        <input
          type="date"
          name={fieldNames.to}
          value={to}
          onChange={onToChange}
          required
          aria-invalid={hasError}
          className="h-9 min-w-38 rounded-md border border-input bg-background px-3 text-sm"
        />
      </label>
    </>
  );
}

/**
 * Map `MonthDescriptor`s to picker month options. Labels stay bare month
 * names while the list covers one year and gain the year ("August 2026")
 * once the list spans several, so repeated names stay unambiguous.
 */
export function monthDescriptorOptions(
  months: ReadonlyArray<MonthDescriptor>,
): ReadonlyArray<DateRangeMonthOption> {
  const years = new Set(months.map((month) => monthYear(month)));
  return months.map((month) => ({
    value: monthYm(month),
    label: years.size > 1 ? formatMonthYear(month) : month.label,
    since: month.since,
    until: month.until,
  }));
}

/**
 * Resolve the state a picker should open with for an already-resolved
 * from/to window: month mode when the window exactly matches a month option,
 * custom mode otherwise.
 */
export function dateRangeStateForWindow(
  monthOptions: ReadonlyArray<DateRangeMonthOption>,
  from: string,
  to: string,
): DateRangeFieldsState {
  const matched: DateRangeMonthOption | undefined = monthOptions.find(
    (option) => option.since === from && option.until === to,
  );
  if (matched !== undefined) {
    return { range: "month", month: matched.value, from, to };
  }
  const fallbackMonth: string =
    monthValueForDate(monthOptions, from) ??
    monthOptions[monthOptions.length - 1]?.value ??
    "";
  return { range: "custom", month: fallbackMonth, from, to };
}

/**
 * Read the four picker fields back out of a submitted form. Every mode
 * submits all four names (month mode via hidden from/to, custom mode via a
 * hidden month synced to the From date), so callers get a full state.
 */
export function readDateRangeSubmission(
  formData: FormData,
  names?: Partial<DateRangeFieldNames>,
): DateRangeFieldsState {
  const fieldNames: DateRangeFieldNames = { ...DEFAULT_FIELD_NAMES, ...names };
  return {
    range: readFormString(formData, fieldNames.range),
    month: readFormString(formData, fieldNames.month),
    from: readFormString(formData, fieldNames.from),
    to: readFormString(formData, fieldNames.to),
  };
}

export function monthValueForDate(
  monthOptions: ReadonlyArray<DateRangeMonthOption>,
  isoDate: string,
): string | null {
  if (isoDate === "") return null;
  const option: DateRangeMonthOption | undefined = monthOptions.find(
    (candidate) => candidate.since <= isoDate && isoDate <= candidate.until,
  );
  return option?.value ?? null;
}

function monthWindowForValue(
  monthOptions: ReadonlyArray<DateRangeMonthOption>,
  value: string,
): { from: string; to: string } {
  const option: DateRangeMonthOption | undefined = monthOptions.find(
    (candidate) => candidate.value === value,
  );
  if (option === undefined) return { from: "", to: "" };
  return { from: option.since, to: option.until };
}

function resolveDateRangeState(
  monthOptions: ReadonlyArray<DateRangeMonthOption>,
  state: DateRangeFieldsState,
): DateRangeFieldsState {
  if (state.range !== "month") return state;
  const window: { from: string; to: string } = monthWindowForValue(
    monthOptions,
    state.month,
  );
  return { ...state, from: window.from, to: window.to };
}

function readFormString(formData: FormData, name: string): string {
  const value: FormDataEntryValue | null = formData.get(name);
  return typeof value === "string" ? value : "";
}
