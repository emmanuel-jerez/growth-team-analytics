import { isNotNull, sql } from "drizzle-orm";
import { db } from "~/lib/db";
import { dailySummary } from "~/lib/db/schema";
import {
  readAmazonRevenueMonthDescriptorCache,
  writeAmazonRevenueMonthDescriptorCache,
} from "./month-descriptor-cache.server";
import { buildMonthDescriptorsForDateRange, MONTHS_2026 } from "./months";
import type { MonthDescriptor } from "./months.types";

interface DailySummaryDateRange {
  firstDate: string | null;
  lastDate: string | null;
}

export async function loadAmazonRevenueMonthDescriptors(): Promise<
  ReadonlyArray<MonthDescriptor>
> {
  const now: number = Date.now();
  const cached: ReadonlyArray<MonthDescriptor> | null =
    readAmazonRevenueMonthDescriptorCache(now);
  if (cached !== null) {
    return cached;
  }

  const [range] = await db
    .select({
      firstDate: sql<string | null>`min(${dailySummary.date})::text`,
      lastDate: sql<string | null>`max(${dailySummary.date})::text`,
    })
    .from(dailySummary)
    .where(isNotNull(dailySummary.totalAmazonRevenue));

  const dateRange: DailySummaryDateRange | undefined = range;
  if (
    dateRange === undefined ||
    dateRange.firstDate === null ||
    dateRange.lastDate === null
  ) {
    writeAmazonRevenueMonthDescriptorCache(MONTHS_2026, now);
    return MONTHS_2026;
  }

  const months = buildMonthDescriptorsForDateRange(
    dateRange.firstDate,
    dateRange.lastDate,
  );

  const descriptors: ReadonlyArray<MonthDescriptor> =
    months.length > 0 ? months : MONTHS_2026;
  writeAmazonRevenueMonthDescriptorCache(descriptors, now);

  return descriptors;
}
