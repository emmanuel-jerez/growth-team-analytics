export interface DateRangeMonthOption {
  value: string;
  label: string;
  since: string;
  until: string;
}

export interface DateRangeOption {
  value: string;
  label: string;
}

export interface DateRangeFieldNames {
  range: string;
  month: string;
  from: string;
  to: string;
}

export interface DateRangeFieldsState {
  range: string;
  month: string;
  from: string;
  to: string;
}

export interface DateRangeFieldsProps {
  monthOptions: ReadonlyArray<DateRangeMonthOption>;
  initialState: DateRangeFieldsState;
  names?: Partial<DateRangeFieldNames>;
  leadingRangeOptions?: ReadonlyArray<DateRangeOption>;
  hasError?: boolean;
  onStateChange?: (state: DateRangeFieldsState) => void;
}
