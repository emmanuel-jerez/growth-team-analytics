import { asc, between } from "drizzle-orm";

import { db } from "~/lib/db";
import { dailySummary } from "~/lib/db/schema";
import { SOURCE } from "~/lib/ingest/amazon-ingest.types";
import {
  formatLastUpdatedLabel,
  getLastSuccessfulIngestRun,
} from "~/lib/ingest/last-ingest-run.server";
import { CURRENT_MONTH_KEY } from "~/lib/months/months";
import { loadAmazonRevenueMonthDescriptors } from "~/lib/months/months.server";
import {
  timeServerStep,
  type ServerTimingEntry,
} from "~/lib/routing/server-timing.server";
import { markPendingRows } from "~/lib/time/marketplace-date.server";
import { buildMonthData, toAmazonDailyRevenueRow } from "./home.model";
import type { AmazonRevenueLoaderData } from "./home.types";

interface AmazonRevenueLoaderOptions {
  timings?: ServerTimingEntry[];
}

export async function loadAmazonRevenueDashboardData(
  options: AmazonRevenueLoaderOptions = {},
): Promise<AmazonRevenueLoaderData> {
  const { timings } = options;
  const configuredMonths = await timeServerStep(
    timings,
    "home-months",
    "Amazon revenue month descriptors",
    loadAmazonRevenueMonthDescriptors(),
  );
  const firstMonth = configuredMonths[0];
  const lastMonth = configuredMonths[configuredMonths.length - 1];

  if (firstMonth === undefined || lastMonth === undefined) {
    return {
      months: [],
      activeMonthKey: CURRENT_MONTH_KEY,
      lastUpdatedLabel: null,
    };
  }

  const [dbRows, lastRun] = await Promise.all([
    timeServerStep(
      timings,
      "home-daily-summary",
      "Amazon revenue daily summary",
      db
        .select({
          date: dailySummary.date,
          dayOfWeek: dailySummary.dayOfWeek,
          totalAmazonRevenue: dailySummary.totalAmazonRevenue,
        })
        .from(dailySummary)
        .where(between(dailySummary.date, firstMonth.since, lastMonth.until))
        .orderBy(asc(dailySummary.date)),
    ),
    timeServerStep(
      timings,
      "home-last-run",
      "Amazon last successful ingest",
      getLastSuccessfulIngestRun(SOURCE),
    ),
  ]);

  const months = await timeServerStep(
    timings,
    "home-model",
    "Amazon revenue model shaping",
    Promise.resolve().then(() => {
      const rawRows = dbRows.map(toAmazonDailyRevenueRow);
      const allRows = markPendingRows(rawRows, new Date());

      return configuredMonths.map((month) => buildMonthData(month, allRows));
    }),
  );

  return {
    months,
    activeMonthKey: lastMonth.key,
    lastUpdatedLabel: formatLastUpdatedLabel(lastRun),
  };
}
