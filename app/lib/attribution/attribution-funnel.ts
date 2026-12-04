import {
  addNullableToPresentTotal,
  divideNullableMetric,
} from "~/lib/formatting/metrics";
import type { AttributionPlatform } from "~/lib/ingest/attribution-campaign-parser.types";
import type {
  AttributionLevel,
  FunnelAdGroupMetrics,
  FunnelDayCell,
  FunnelTable,
} from "./attribution-funnel.types";

export const FUNNEL_TABLES: ReadonlyArray<FunnelTable> = [
  {
    id: "meta-usa-neck",
    label: "Meta USA · Neck Cream",
    platform: "META",
    productSlugs: ["neck_cream"],
  },
  {
    id: "meta-usa-belly",
    label: "Meta USA · Belly Cream",
    platform: "META",
    productSlugs: ["belly_cream"],
  },
  {
    id: "meta-usa-arm",
    label: "Meta USA · Arm Cream",
    platform: "META",
    productSlugs: ["arm_cream"],
  },
  {
    id: "meta-usa-eye-gel",
    label: "Meta USA · Eye Gel",
    platform: "META",
    productSlugs: ["eye_gel"],
  },
  {
    id: "meta-usa-bundles",
    label: "Meta USA · Bundles",
    platform: "META",
    productSlugs: ["neck_2_pack", "sculpting_duo"],
  },
  {
    id: "meta-usa-repeat-customers",
    label: "Meta USA · Repeat Customers",
    platform: "META",
    productSlugs: ["repeat_customers"],
  },
  {
    id: "tiktok-usa-neck",
    label: "TikTok USA · Neck Cream",
    platform: "TIKTOK",
    productSlugs: ["neck_cream"],
  },
  {
    id: "tiktok-usa-eye-gel",
    label: "TikTok USA · Eye Gel",
    platform: "TIKTOK",
    productSlugs: ["eye_gel"],
  },
];

/**
 * Platforms currently exposed in the dashboard. TikTok stays modeled here and
 * throughout the schema, but has no ingest pipeline yet and its dashboard
 * surfaces stay hidden until activation.
 */
export const DASHBOARD_VISIBLE_PLATFORMS: ReadonlyArray<AttributionPlatform> = [
  "META",
];

export function isDashboardPlatformVisible(
  platform: AttributionPlatform,
  visiblePlatforms: ReadonlyArray<AttributionPlatform> = DASHBOARD_VISIBLE_PLATFORMS,
): boolean {
  return visiblePlatforms.includes(platform);
}

export function dashboardFunnelTables(
  visiblePlatforms: ReadonlyArray<AttributionPlatform> = DASHBOARD_VISIBLE_PLATFORMS,
): ReadonlyArray<FunnelTable> {
  return FUNNEL_TABLES.filter((table: FunnelTable): boolean =>
    isDashboardPlatformVisible(table.platform, visiblePlatforms),
  );
}

export const DASHBOARD_FUNNEL_TABLES: ReadonlyArray<FunnelTable> =
  dashboardFunnelTables();

/**
 * Sum the per-product cells for a list of slugs into a single bucket.
 * Used by the Meta "Bundles" table which collapses neck_2_pack +
 * sculpting_duo into one column group; single-slug tables walk the
 * same path with a one-element list.
 *
 * Pure helper kept out of `.server.ts` so the route component can
 * call it without dragging the DB-bound query into the client bundle.
 */
export function combineSlugs(
  byProduct: Map<string, FunnelDayCell>,
  slugs: ReadonlyArray<string>,
): FunnelDayCell | null {
  let clickThroughs: number = 0;
  let revenueWithBrb: number = 0;
  let adSpend: number | null = null;
  let impressions: number | null = null;
  let adClicks: number | null = null;
  let hasAny: boolean = false;
  for (const slug of slugs) {
    const cell: FunnelDayCell | undefined = byProduct.get(slug);
    if (cell === undefined) continue;
    hasAny = true;
    clickThroughs += cell.clickThroughs;
    revenueWithBrb += cell.revenueWithBrb;
    adSpend = addNullableToPresentTotal(adSpend, cell.adSpend);
    impressions = addNullableToPresentTotal(impressions, cell.impressions);
    adClicks = addNullableToPresentTotal(adClicks, cell.adClicks);
  }
  if (!hasAny) return null;
  return {
    clickThroughs,
    revenueWithBrb,
    adSpend,
    impressions,
    adClicks,
  };
}

export function computeEpv(
  revenueWithBrb: number,
  clickThroughs: number,
): number | null {
  return divideNullableMetric(revenueWithBrb, clickThroughs);
}

export function addAdGroupMetrics(
  target: FunnelAdGroupMetrics,
  addition: Omit<FunnelAdGroupMetrics, "epv" | "roas">,
): void {
  target.clickThroughs += addition.clickThroughs;
  target.detailPageViews += addition.detailPageViews;
  target.addToCarts += addition.addToCarts;
  target.purchases += addition.purchases;
  target.unitsSold += addition.unitsSold;
  target.revenueWithBrb += addition.revenueWithBrb;
  target.adSpend = addNullableToPresentTotal(target.adSpend, addition.adSpend);
  target.impressions = addNullableToPresentTotal(
    target.impressions,
    addition.impressions,
  );
  target.adClicks = addNullableToPresentTotal(
    target.adClicks,
    addition.adClicks,
  );
  target.epv = computeEpv(target.revenueWithBrb, target.clickThroughs);
  target.roas = divideNullableMetric(target.revenueWithBrb, target.adSpend);
}

export function emptyAdGroupMetrics(): FunnelAdGroupMetrics {
  return {
    clickThroughs: 0,
    detailPageViews: 0,
    addToCarts: 0,
    purchases: 0,
    unitsSold: 0,
    revenueWithBrb: 0,
    adSpend: null,
    impressions: null,
    adClicks: null,
    epv: null,
    roas: null,
  };
}

export function isRemovedBodyConfBundleCampaign(campaignName: string): boolean {
  return (
    campaignName.startsWith("BODYCONFBUNDLE_") ||
    campaignName.startsWith("BODYCONFBUNDLE__")
  );
}

export function decodeAttributionLevel(raw: string | null): AttributionLevel {
  return raw === "adgroups" ? "adgroups" : "summary";
}

export function selectFunnelTables(
  selectedIds: ReadonlySet<string>,
): ReadonlyArray<FunnelTable> {
  return FUNNEL_TABLES.filter((table: FunnelTable) =>
    selectedIds.has(table.id),
  );
}

export function resolveFunnelTable(rawId: string | null): FunnelTable {
  for (const table of FUNNEL_TABLES) {
    if (table.id === rawId) return table;
  }

  const firstTable: FunnelTable | undefined = FUNNEL_TABLES[0];
  if (firstTable === undefined) {
    throw new Error("No attribution funnel tables configured");
  }
  return firstTable;
}

export function resolveDashboardFunnelTable(rawId: string | null): FunnelTable {
  for (const table of DASHBOARD_FUNNEL_TABLES) {
    if (table.id === rawId) return table;
  }

  const firstTable: FunnelTable | undefined = DASHBOARD_FUNNEL_TABLES[0];
  if (firstTable === undefined) {
    throw new Error("No dashboard attribution funnel tables configured");
  }
  return firstTable;
}
