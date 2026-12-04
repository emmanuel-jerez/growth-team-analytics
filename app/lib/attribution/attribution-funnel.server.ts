import { and, between, eq, inArray } from "drizzle-orm";
import { db } from "~/lib/db";
import { dailyAdPerformance, dailyAttributionRevenue } from "~/lib/db/schema";
import type { AttributionPlatform } from "~/lib/ingest/attribution-campaign-parser.types";
import type { FunnelDayCell } from "./attribution-funnel.types";

export interface FunnelByProductQueryRow {
  date: string;
  productSlug: string | null;
  clickThroughs: number;
  revenueWithBrb: string | null;
}

export interface AdPerformanceByProductQueryRow {
  date: string;
  productSlug: string;
  adSpend: string | null;
  impressions: number | null;
  clicks: number | null;
}

function toNumber(value: string | null): number {
  if (value === null) return 0;
  const parsed: number = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function toNullableNumber(value: string | null): number | null {
  if (value === null) return null;
  const parsed: number = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function findOrCreateCell(
  byDate: Map<string, Map<string, FunnelDayCell>>,
  date: string,
  productSlug: string,
): FunnelDayCell {
  const dateBucket: Map<string, FunnelDayCell> = byDate.get(date) ?? new Map();
  const existing: FunnelDayCell | undefined = dateBucket.get(productSlug);
  if (existing !== undefined) return existing;

  const created: FunnelDayCell = {
    clickThroughs: 0,
    revenueWithBrb: 0,
    adSpend: null,
    impressions: null,
    adClicks: null,
  };
  dateBucket.set(productSlug, created);
  byDate.set(date, dateBucket);
  return created;
}

function addNullableNumber(
  current: number | null,
  addition: number | null,
): number | null {
  if (addition === null) return current;
  return (current ?? 0) + addition;
}

/**
 * Fetch attribution rows for the window and aggregate to (date, productSlug).
 * Reporting dimensions are written by ingest from the structured campaign-name
 * parser, so dashboard reads can stay index-friendly as the table grows.
 *
 * Note on TikTok: only Instant Experience campaigns are tagged for
 * Attribution. In-feed TikTok flows through MER only and won't show
 * up here — by design.
 */
export async function fetchFunnelByProduct(
  since: string,
  until: string,
  platform: AttributionPlatform,
  productSlugs: ReadonlyArray<string>,
): Promise<Map<string, Map<string, FunnelDayCell>>> {
  if (productSlugs.length === 0) return new Map();

  const rows: ReadonlyArray<FunnelByProductQueryRow> = await db
    .select({
      date: dailyAttributionRevenue.date,
      productSlug: dailyAttributionRevenue.productSlug,
      clickThroughs: dailyAttributionRevenue.clickThroughs,
      revenueWithBrb: dailyAttributionRevenue.revenueWithBrb,
    })
    .from(dailyAttributionRevenue)
    .where(
      and(
        between(dailyAttributionRevenue.date, since, until),
        eq(dailyAttributionRevenue.channelSlug, platform.toLowerCase()),
        eq(dailyAttributionRevenue.countryCode, "USA"),
        inArray(dailyAttributionRevenue.productSlug, productSlugs),
      ),
    );

  return buildFunnelByProduct(rows);
}

export function buildFunnelByProduct(
  rows: ReadonlyArray<FunnelByProductQueryRow>,
): Map<string, Map<string, FunnelDayCell>> {
  const byDate: Map<string, Map<string, FunnelDayCell>> = new Map();

  for (const row of rows) {
    if (row.productSlug === null) continue;

    const slot: FunnelDayCell = findOrCreateCell(
      byDate,
      row.date,
      row.productSlug,
    );
    const revenue: number = toNumber(row.revenueWithBrb);

    slot.clickThroughs += row.clickThroughs;
    slot.revenueWithBrb += revenue;
  }

  return byDate;
}

export async function fetchAdPerformanceByProduct(
  since: string,
  until: string,
  channelSlug: "meta" | "tiktok",
  countryCode: "USA",
  productSlugs: ReadonlyArray<string>,
): Promise<Map<string, Map<string, FunnelDayCell>>> {
  if (productSlugs.length === 0) return new Map();

  const rows: ReadonlyArray<AdPerformanceByProductQueryRow> = await db
    .select({
      date: dailyAdPerformance.date,
      productSlug: dailyAdPerformance.productSlug,
      adSpend: dailyAdPerformance.adSpend,
      impressions: dailyAdPerformance.impressions,
      clicks: dailyAdPerformance.clicks,
    })
    .from(dailyAdPerformance)
    .where(
      and(
        between(dailyAdPerformance.date, since, until),
        eq(dailyAdPerformance.channelSlug, channelSlug),
        eq(dailyAdPerformance.countryCode, countryCode),
        inArray(dailyAdPerformance.productSlug, productSlugs),
      ),
    );

  return buildAdPerformanceByProduct(rows);
}

export function buildAdPerformanceByProduct(
  rows: ReadonlyArray<AdPerformanceByProductQueryRow>,
): Map<string, Map<string, FunnelDayCell>> {
  const byDate: Map<string, Map<string, FunnelDayCell>> = new Map();
  for (const row of rows) {
    const slot: FunnelDayCell = findOrCreateCell(
      byDate,
      row.date,
      row.productSlug,
    );
    slot.adSpend = addNullableNumber(
      slot.adSpend,
      toNullableNumber(row.adSpend),
    );
    slot.impressions = addNullableNumber(slot.impressions, row.impressions);
    slot.adClicks = addNullableNumber(slot.adClicks, row.clicks);
  }

  return byDate;
}
