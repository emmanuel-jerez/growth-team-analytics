const productSalesFormatter: Intl.NumberFormat = new Intl.NumberFormat(
  "en-US",
  {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  },
);

const integerFormatter: Intl.NumberFormat = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 0,
});

const dateFormatter: Intl.DateTimeFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

const dateTimeFormatter: Intl.DateTimeFormat = new Intl.DateTimeFormat(
  "en-US",
  {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/Los_Angeles",
    timeZoneName: "short",
  },
);

export function formatAttributionProductsCurrency(value: number): string {
  return productSalesFormatter.format(value);
}

export function formatAttributionProductsInteger(value: number | null): string {
  if (value === null) return "—";
  return integerFormatter.format(value);
}

export function formatAttributionProductsDate(value: string): string {
  return dateFormatter.format(new Date(`${value}T00:00:00.000Z`));
}

export function formatAttributionProductsDateTime(value: string): string {
  return dateTimeFormatter.format(new Date(value));
}
