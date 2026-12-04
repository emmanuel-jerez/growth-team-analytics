const MISSING_DISPLAY: string = "—";

const currencyFmt: Intl.NumberFormat = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

const compactCurrencyFmt: Intl.NumberFormat = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  notation: "compact",
  maximumFractionDigits: 1,
});

const preciseCurrencyFmt: Intl.NumberFormat = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const integerFmt: Intl.NumberFormat = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 0,
});

export function parseNullableNumber(value: string | null): number | null {
  if (value === null) return null;
  const parsed: number = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function addNullableToPresentTotal(
  current: number | null,
  addition: number | null,
): number | null {
  if (addition === null) return current;
  return (current ?? 0) + addition;
}

export function divideNullableMetric(
  numerator: number | null,
  denominator: number | null,
): number | null {
  if (numerator === null || denominator === null || denominator <= 0) {
    return null;
  }
  return numerator / denominator;
}

export function formatMissingNumber(): string {
  return MISSING_DISPLAY;
}

export function formatNullableCurrency(value: number | null): string {
  if (value === null) return formatMissingNumber();
  return currencyFmt.format(value);
}

export function formatCurrency(value: number): string {
  return currencyFmt.format(value);
}

export function formatCompactCurrency(value: number): string {
  return compactCurrencyFmt.format(value);
}

export function formatNullablePreciseCurrency(value: number | null): string {
  if (value === null) return formatMissingNumber();
  return preciseCurrencyFmt.format(value);
}

export function formatPreciseCurrency(value: number): string {
  return preciseCurrencyFmt.format(value);
}

export function formatNullableRatio(value: number | null): string {
  if (value === null) return formatMissingNumber();
  if (!Number.isFinite(value)) return formatMissingNumber();
  return value.toFixed(2);
}

export function formatNullableInteger(value: number | null): string {
  if (value === null) return formatMissingNumber();
  return integerFmt.format(value);
}

export function formatCount(
  value: number,
  singular: string,
  plural: string,
): string {
  return `${value} ${value === 1 ? singular : plural}`;
}

export function formatDateShort(iso: string): string {
  const parts: ReadonlyArray<string> = iso.split("-");
  if (parts.length !== 3) return iso;
  const month: string | undefined = parts[1];
  const day: string | undefined = parts[2];
  if (month === undefined || day === undefined) return iso;
  return `${parseInt(month, 10)}/${parseInt(day, 10)}`;
}
