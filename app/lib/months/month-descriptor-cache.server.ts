import type { MonthDescriptor } from "./months.types";

interface MonthDescriptorCacheEntry {
  expiresAt: number;
  months: ReadonlyArray<MonthDescriptor>;
}

export const MONTH_DESCRIPTOR_CACHE_TTL_MS = 5 * 60 * 1000;

let amazonRevenueMonthDescriptorCache: MonthDescriptorCacheEntry | null = null;

export function readAmazonRevenueMonthDescriptorCache(
  now: number,
): ReadonlyArray<MonthDescriptor> | null {
  if (
    amazonRevenueMonthDescriptorCache !== null &&
    amazonRevenueMonthDescriptorCache.expiresAt > now
  ) {
    return amazonRevenueMonthDescriptorCache.months;
  }

  return null;
}

export function writeAmazonRevenueMonthDescriptorCache(
  months: ReadonlyArray<MonthDescriptor>,
  now: number,
): void {
  amazonRevenueMonthDescriptorCache = {
    expiresAt: now + MONTH_DESCRIPTOR_CACHE_TTL_MS,
    months,
  };
}

export function invalidateAmazonRevenueMonthDescriptorCache(): void {
  amazonRevenueMonthDescriptorCache = null;
}
