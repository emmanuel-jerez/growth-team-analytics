export interface MonthDescriptor {
  key: string;
  label: string;
  since: string;
  until: string;
}

export interface MonthYearGroup {
  year: string;
  months: ReadonlyArray<MonthDescriptor>;
}
