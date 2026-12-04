import { and, between, eq, inArray } from "drizzle-orm";

import { db } from "~/lib/db";
import {
  dailyAdGroupPerformance,
  dailyAdPerformance,
  dailyAttributionRevenue,
} from "~/lib/db/schema";
import type { AttributionChannelSlug } from "~/lib/ingest/attribution-campaign-parser.types";
import type { AttributionPlatform } from "~/lib/ingest/attribution-campaign-parser.types";
import {
  buildFunnelAdGroups,
  type FunnelAdGroupQueryRow,
  type FunnelAdGroupSpendQueryRow,
} from "./attribution-funnel-adgroups.server";
import {
  buildAdPerformanceByProduct,
  buildFunnelByProduct,
  type AdPerformanceByProductQueryRow,
} from "./attribution-funnel.server";
import type {
  FunnelAdGroupRow,
  FunnelDayCell,
  FunnelTable,
} from "./attribution-funnel.types";

export interface AttributionSummaryFunnelQuery {
  since: string;
  until: string;
  productSlugsByPlatform: Readonly<
    Record<AttributionPlatform, ReadonlyArray<string>>
  >;
  temperatureTables: ReadonlyArray<FunnelTable>;
}

export interface AttributionSummaryFunnelData {
  funnelByPlatform: Readonly<
    Record<AttributionPlatform, Map<string, Map<string, FunnelDayCell>>>
  >;
  metaAdPerformance: Map<string, Map<string, FunnelDayCell>>;
  attributionRevenueByDate: Readonly<Record<string, number>>;
  attributionRevenueByPlatform: Readonly<
    Record<AttributionPlatform, Readonly<Record<string, number>>>
  >;
  temperatureAdGroups: Map<string, ReadonlyArray<FunnelAdGroupRow>>;
}

interface AttributionRevenueQueryRow {
  date: string;
  channelSlug: string | null;
  revenueWithBrb: string | null;
}

export async function fetchAttributionSummaryFunnelData(
  query: AttributionSummaryFunnelQuery,
): Promise<AttributionSummaryFunnelData> {
  const productSlugs: string[] = [
    ...new Set([
      ...query.productSlugsByPlatform.META,
      ...query.productSlugsByPlatform.TIKTOK,
    ]),
  ];
  if (productSlugs.length === 0) {
    return emptySummaryFunnelData(query.temperatureTables);
  }

  const channelSlugs: AttributionChannelSlug[] = ["meta", "tiktok"];
  const [
    attributionRows,
    adPerformanceRows,
    adGroupSpendRows,
    attributionRevenueRows,
  ]: [
    ReadonlyArray<FunnelAdGroupQueryRow>,
    ReadonlyArray<AdPerformanceByProductQueryRow>,
    ReadonlyArray<FunnelAdGroupSpendQueryRow>,
    ReadonlyArray<AttributionRevenueQueryRow>,
  ] = await Promise.all([
    db
      .select({
        date: dailyAttributionRevenue.date,
        campaignName: dailyAttributionRevenue.campaignName,
        adGroupName: dailyAttributionRevenue.adGroupName,
        channelSlug: dailyAttributionRevenue.channelSlug,
        countryCode: dailyAttributionRevenue.countryCode,
        productSlug: dailyAttributionRevenue.productSlug,
        canonicalAdGroupKey: dailyAttributionRevenue.canonicalAdGroupKey,
        clickThroughs: dailyAttributionRevenue.clickThroughs,
        detailPageViews: dailyAttributionRevenue.detailPageViews,
        addToCarts: dailyAttributionRevenue.addToCarts,
        purchases: dailyAttributionRevenue.purchases,
        unitsSold: dailyAttributionRevenue.unitsSold,
        revenueWithBrb: dailyAttributionRevenue.revenueWithBrb,
      })
      .from(dailyAttributionRevenue)
      .where(
        and(
          between(dailyAttributionRevenue.date, query.since, query.until),
          inArray(dailyAttributionRevenue.channelSlug, channelSlugs),
          eq(dailyAttributionRevenue.countryCode, "USA"),
          inArray(dailyAttributionRevenue.productSlug, productSlugs),
        ),
      ),
    db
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
          between(dailyAdPerformance.date, query.since, query.until),
          eq(dailyAdPerformance.channelSlug, "meta"),
          eq(dailyAdPerformance.countryCode, "USA"),
          inArray(
            dailyAdPerformance.productSlug,
            query.productSlugsByPlatform.META,
          ),
        ),
      ),
    db
      .select({
        date: dailyAdGroupPerformance.date,
        channelSlug: dailyAdGroupPerformance.channelSlug,
        canonicalAdGroupKey: dailyAdGroupPerformance.canonicalAdGroupKey,
        adSpend: dailyAdGroupPerformance.adSpend,
        impressions: dailyAdGroupPerformance.impressions,
        clicks: dailyAdGroupPerformance.clicks,
      })
      .from(dailyAdGroupPerformance)
      .where(
        and(
          between(dailyAdGroupPerformance.date, query.since, query.until),
          eq(dailyAdGroupPerformance.channelSlug, "meta"),
        ),
      ),
    db
      .select({
        date: dailyAttributionRevenue.date,
        channelSlug: dailyAttributionRevenue.channelSlug,
        revenueWithBrb: dailyAttributionRevenue.revenueWithBrb,
      })
      .from(dailyAttributionRevenue)
      .where(
        and(
          between(dailyAttributionRevenue.date, query.since, query.until),
          inArray(dailyAttributionRevenue.channelSlug, channelSlugs),
          eq(dailyAttributionRevenue.countryCode, "USA"),
        ),
      ),
  ]);

  const metaProductSlugs = new Set(query.productSlugsByPlatform.META);
  const tiktokProductSlugs = new Set(query.productSlugsByPlatform.TIKTOK);
  const metaRows: FunnelAdGroupQueryRow[] = [];
  const tiktokRows: FunnelAdGroupQueryRow[] = [];
  for (const row of attributionRows) {
    if (
      row.channelSlug === "meta" &&
      row.productSlug !== null &&
      metaProductSlugs.has(row.productSlug)
    ) {
      metaRows.push(row);
    }
    if (
      row.channelSlug === "tiktok" &&
      row.productSlug !== null &&
      tiktokProductSlugs.has(row.productSlug)
    ) {
      tiktokRows.push(row);
    }
  }

  return {
    funnelByPlatform: {
      META: buildFunnelByProduct(metaRows),
      TIKTOK: buildFunnelByProduct(tiktokRows),
    },
    metaAdPerformance: buildAdPerformanceByProduct(adPerformanceRows),
    attributionRevenueByDate: buildAttributionRevenueByDate(
      attributionRevenueRows,
    ),
    attributionRevenueByPlatform: buildAttributionRevenueByPlatform(
      attributionRevenueRows,
    ),
    temperatureAdGroups: buildFunnelAdGroups(
      attributionRows,
      adGroupSpendRows,
      query.temperatureTables,
    ),
  };
}

function buildAttributionRevenueByDate(
  rows: ReadonlyArray<AttributionRevenueQueryRow>,
): Readonly<Record<string, number>> {
  const totals: Record<string, number> = {};
  for (const row of rows) {
    totals[row.date] = (totals[row.date] ?? 0) + toNumber(row.revenueWithBrb);
  }
  return totals;
}

function buildAttributionRevenueByPlatform(
  rows: ReadonlyArray<AttributionRevenueQueryRow>,
): Record<AttributionPlatform, Record<string, number>> {
  const totals: Record<AttributionPlatform, Record<string, number>> = {
    META: {},
    TIKTOK: {},
  };
  for (const row of rows) {
    const platform: AttributionPlatform | null =
      row.channelSlug === "meta"
        ? "META"
        : row.channelSlug === "tiktok"
          ? "TIKTOK"
          : null;
    if (platform === null) continue;
    const platformTotals: Record<string, number> = totals[platform];
    platformTotals[row.date] =
      (platformTotals[row.date] ?? 0) + toNumber(row.revenueWithBrb);
  }
  return totals;
}

function toNumber(value: string | null): number {
  if (value === null) return 0;
  const parsed: number = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function emptySummaryFunnelData(
  temperatureTables: ReadonlyArray<FunnelTable>,
): AttributionSummaryFunnelData {
  return {
    funnelByPlatform: {
      META: new Map(),
      TIKTOK: new Map(),
    },
    metaAdPerformance: new Map(),
    attributionRevenueByDate: {},
    attributionRevenueByPlatform: { META: {}, TIKTOK: {} },
    temperatureAdGroups: buildFunnelAdGroups([], [], temperatureTables),
  };
}
