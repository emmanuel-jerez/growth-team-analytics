import { errorCode, errorMessage } from "./route-actions";

export interface AdminLookupOption {
  value: string;
  label: string;
}

export function titleCase(value: string): string {
  if (value.length === 0) return value;
  return `${value.slice(0, 1).toUpperCase()}${value.slice(1)}`;
}

export function formatPacificDateTime(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

export function currentIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function toSlugOption(row: {
  slug: string;
  displayName: string;
}): AdminLookupOption {
  return { value: row.slug, label: row.displayName };
}

export function toCodeOption(row: {
  code: string;
  displayName: string;
}): AdminLookupOption {
  return { value: row.code, label: row.displayName };
}

export function isAdminSchemaReadinessError(
  error: unknown,
  messageFragments: readonly string[],
): boolean {
  const message = errorMessage(error).toLowerCase();
  if (
    message.includes("does not exist") ||
    messageFragments.some((fragment) =>
      message.includes(fragment.toLowerCase()),
    )
  ) {
    return true;
  }

  const code = errorCode(error);
  return code === "42703" || code === "42P01";
}
