import { and, between, eq, inArray } from "drizzle-orm";
import { db } from "~/lib/db";
import {
  dailyAdGroupPerformance,
  dailyAttributionRevenue,
} from "~/lib/db/schema";
import {
  CampaignNameParseError,
  parseAttributionCampaignName,
} from "~/lib/ingest/attribution-campaign-parser.server";
import {
  addAdGroupMetrics,
  emptyAdGroupMetrics,
  FUNNEL_TABLES,
} from "./attribution-funnel";
import type { AttributionChannelSlug } from "~/lib/ingest/attribution-campaign-parser.types";
import type {
  FunnelAdGroupMetrics,
  FunnelAdGroupRow,
  FunnelTable,
} from "./attribution-funnel.types";

export interface FunnelAdGroupQueryRow {
  date: string;
  campaignName: string | null;
  adGroupName: string | null;
  channelSlug: string | null;
  countryCode: string | null;
  productSlug: string | null;
  canonicalAdGroupKey: string;
  clickThroughs: number;
  detailPageViews: number;
  addToCarts: number;
  purchases: number;
  unitsSold: number;
  revenueWithBrb: string | null;
}

export interface FunnelAdGroupSpendQueryRow {
  date: string;
  channelSlug: string;
  canonicalAdGroupKey: string;
  adSpend: string | null;
  impressions: number | null;
  clicks: number | null;
}

interface AccumulatorRow {
  tableId: string;
  date: string;
  canonicalAdGroupKey: string;
  adGroupName: string;
  rawAdGroupNames: string[];
  hasAttributionData: boolean;
  metrics: FunnelAdGroupMetrics;
}

function toNullableNumber(value: string | null): number | null {
  if (value === null) return null;
  const parsed: number = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function toNumber(value: string | null): number {
  if (value === null) return 0;
  const parsed: number = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function findMatchingTable(
  tables: ReadonlyArray<FunnelTable>,
  row: FunnelAdGroupQueryRow,
): FunnelTable | null {
  if (row.channelSlug === null || row.productSlug === null) return null;

  for (const table of tables) {
    if (table.platform.toLowerCase() !== row.channelSlug) continue;
    if (table.productSlugs.includes(row.productSlug)) return table;
  }
  return null;
}

function campaignNameFromCanonicalKey(
  canonicalAdGroupKey: string,
): string | null {
  const delimiterIndex: number = canonicalAdGroupKey.lastIndexOf("|");
  if (delimiterIndex >= 0) {
    const campaignName: string = canonicalAdGroupKey.slice(0, delimiterIndex);
    return campaignName.length > 0 ? campaignName : null;
  }

  const legacyDelimiterIndex: number = canonicalAdGroupKey.lastIndexOf("::");
  if (legacyDelimiterIndex < 0) return null;
  const campaignName: string = canonicalAdGroupKey.slice(
    0,
    legacyDelimiterIndex,
  );
  return campaignName.length > 0 ? campaignName : null;
}

function findMatchingSpendTable(
  tables: ReadonlyArray<FunnelTable>,
  row: FunnelAdGroupSpendQueryRow,
): FunnelTable | null {
  const campaignName: string | null = campaignNameFromCanonicalKey(
    row.canonicalAdGroupKey,
  );
  if (campaignName === null) return null;

  const campaign = parseSpendOnlyAttributionCampaign(campaignName);
  if (campaign === null) return null;
  if (campaign.channelSlug !== row.channelSlug) return null;

  for (const table of tables) {
    if (table.platform.toLowerCase() !== campaign.channelSlug) continue;
    if (table.productSlugs.includes(campaign.productSlug)) return table;
  }
  return null;
}

function parseSpendOnlyAttributionCampaign(
  campaignName: string,
): ReturnType<typeof parseAttributionCampaignName> {
  try {
    return parseAttributionCampaignName(campaignName);
  } catch (error: unknown) {
    if (error instanceof CampaignNameParseError) return null;
    throw error;
  }
}

function adGroupLabelFromCanonicalKey(canonicalAdGroupKey: string): string {
  const delimiterIndex: number = canonicalAdGroupKey.lastIndexOf("|");
  if (delimiterIndex >= 0) {
    const label: string = canonicalAdGroupKey.slice(delimiterIndex + 1);
    if (label.length > 0) return label;
  }

  const legacyDelimiterIndex: number = canonicalAdGroupKey.lastIndexOf("::");
  if (legacyDelimiterIndex >= 0) {
    const label: string = canonicalAdGroupKey.slice(legacyDelimiterIndex + 2);
    if (label.length > 0) return label;
  }

  return "(unnamed)";
}

function adGroupLabel(row: FunnelAdGroupQueryRow): string {
  const label: string = adGroupLabelFromCanonicalKey(row.canonicalAdGroupKey);
  if (label !== "(unnamed)") return label;
  if (row.adGroupName !== null && row.adGroupName.length > 0) {
    return row.adGroupName;
  }
  return "(unnamed)";
}

function rawAdGroupName(row: FunnelAdGroupQueryRow): string {
  if (row.adGroupName !== null && row.adGroupName.length > 0) {
    return row.adGroupName;
  }
  return "(unnamed)";
}

function addAccumulatorMetrics(
  byKey: Map<string, AccumulatorRow>,
  input: {
    key: string;
    tableId: string;
    date: string;
    canonicalAdGroupKey: string;
    adGroupName: string;
    rawName: string;
    hasAttributionData: boolean;
    addition: Omit<FunnelAdGroupMetrics, "epv" | "roas">;
  },
): void {
  const existing: AccumulatorRow | undefined = byKey.get(input.key);
  if (existing === undefined) {
    const metrics: FunnelAdGroupMetrics = emptyAdGroupMetrics();
    addAdGroupMetrics(metrics, input.addition);
    byKey.set(input.key, {
      tableId: input.tableId,
      date: input.date,
      canonicalAdGroupKey: input.canonicalAdGroupKey,
      adGroupName: input.adGroupName,
      rawAdGroupNames: [input.rawName],
      hasAttributionData: input.hasAttributionData,
      metrics,
    });
    return;
  }

  addAdGroupMetrics(existing.metrics, input.addition);
  existing.hasAttributionData ||= input.hasAttributionData;
  if (!existing.rawAdGroupNames.includes(input.rawName)) {
    existing.rawAdGroupNames.push(input.rawName);
  }
}

function sortAdGroupRows(
  rows: ReadonlyArray<FunnelAdGroupRow>,
): ReadonlyArray<FunnelAdGroupRow> {
  return [...rows].sort((a: FunnelAdGroupRow, b: FunnelAdGroupRow): number => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    return a.adGroupName.localeCompare(b.adGroupName);
  });
}

export function buildFunnelAdGroups(
  rows: ReadonlyArray<FunnelAdGroupQueryRow>,
  spendRows: ReadonlyArray<FunnelAdGroupSpendQueryRow> = [],
  tables: ReadonlyArray<FunnelTable> = FUNNEL_TABLES,
): Map<string, ReadonlyArray<FunnelAdGroupRow>> {
  const byKey: Map<string, AccumulatorRow> = new Map();
  const spendByKey: Map<string, FunnelAdGroupSpendQueryRow> = new Map();
  for (const spendRow of spendRows) {
    spendByKey.set(
      `${spendRow.channelSlug}\0${spendRow.date}\0${spendRow.canonicalAdGroupKey}`,
      spendRow,
    );
  }

  for (const row of rows) {
    const table: FunnelTable | null = findMatchingTable(tables, row);
    if (table === null) continue;

    const adGroupName: string = adGroupLabel(row);
    const key: string = `${table.id}\0${row.date}\0${row.canonicalAdGroupKey}`;
    const existing: AccumulatorRow | undefined = byKey.get(key);
    const rawName: string = rawAdGroupName(row);
    const spendRow: FunnelAdGroupSpendQueryRow | undefined =
      row.channelSlug === null
        ? undefined
        : spendByKey.get(
            `${row.channelSlug}\0${row.date}\0${row.canonicalAdGroupKey}`,
          );
    const shouldAddSpend: boolean = existing === undefined;
    const addition: Omit<FunnelAdGroupMetrics, "epv" | "roas"> = {
      clickThroughs: row.clickThroughs,
      detailPageViews: row.detailPageViews,
      addToCarts: row.addToCarts,
      purchases: row.purchases,
      unitsSold: row.unitsSold,
      revenueWithBrb: toNumber(row.revenueWithBrb),
      adSpend:
        shouldAddSpend && spendRow !== undefined
          ? toNullableNumber(spendRow.adSpend)
          : null,
      impressions: shouldAddSpend ? (spendRow?.impressions ?? null) : null,
      adClicks: shouldAddSpend ? (spendRow?.clicks ?? null) : null,
    };

    addAccumulatorMetrics(byKey, {
      key,
      tableId: table.id,
      date: row.date,
      canonicalAdGroupKey: row.canonicalAdGroupKey,
      adGroupName,
      rawName,
      hasAttributionData: true,
      addition,
    });
  }

  for (const spendRow of spendRows) {
    const table: FunnelTable | null = findMatchingSpendTable(tables, spendRow);
    if (table === null) continue;

    const key: string = `${table.id}\0${spendRow.date}\0${spendRow.canonicalAdGroupKey}`;
    if (byKey.has(key)) continue;

    const adGroupName: string = adGroupLabelFromCanonicalKey(
      spendRow.canonicalAdGroupKey,
    );
    addAccumulatorMetrics(byKey, {
      key,
      tableId: table.id,
      date: spendRow.date,
      canonicalAdGroupKey: spendRow.canonicalAdGroupKey,
      adGroupName,
      rawName: adGroupName,
      hasAttributionData: false,
      addition: {
        clickThroughs: 0,
        detailPageViews: 0,
        addToCarts: 0,
        purchases: 0,
        unitsSold: 0,
        revenueWithBrb: 0,
        adSpend: toNullableNumber(spendRow.adSpend),
        impressions: spendRow.impressions,
        adClicks: spendRow.clicks,
      },
    });
  }

  const byTable: Map<string, FunnelAdGroupRow[]> = new Map();
  for (const table of tables) {
    byTable.set(table.id, []);
  }

  for (const row of byKey.values()) {
    const tableRows: FunnelAdGroupRow[] | undefined = byTable.get(row.tableId);
    if (tableRows === undefined) continue;
    tableRows.push({
      date: row.date,
      canonicalAdGroupKey: row.canonicalAdGroupKey,
      adGroupName: row.adGroupName,
      rawAdGroupNames: row.rawAdGroupNames.sort(
        (a: string, b: string): number => a.localeCompare(b),
      ),
      hasAttributionData: row.hasAttributionData,
      clickThroughs: row.metrics.clickThroughs,
      detailPageViews: row.metrics.detailPageViews,
      addToCarts: row.metrics.addToCarts,
      purchases: row.metrics.purchases,
      unitsSold: row.metrics.unitsSold,
      revenueWithBrb: row.metrics.revenueWithBrb,
      adSpend: row.metrics.adSpend,
      impressions: row.metrics.impressions,
      adClicks: row.metrics.adClicks,
      epv: row.metrics.epv,
      roas: row.metrics.roas,
    });
  }

  const out: Map<string, ReadonlyArray<FunnelAdGroupRow>> = new Map();
  for (const [tableId, tableRows] of byTable) {
    out.set(tableId, sortAdGroupRows(tableRows));
  }
  return out;
}

export async function fetchFunnelAdGroups(
  since: string,
  until: string,
  tables: ReadonlyArray<FunnelTable> = FUNNEL_TABLES,
): Promise<Map<string, ReadonlyArray<FunnelAdGroupRow>>> {
  if (tables.length === 0) return buildFunnelAdGroups([], [], tables);

  const productSlugs: string[] = [
    ...new Set(
      tables.flatMap((table: FunnelTable): string[] => [...table.productSlugs]),
    ),
  ];
  const channelSlugs: AttributionChannelSlug[] = [
    ...new Set(
      tables.map((table: FunnelTable): AttributionChannelSlug =>
        table.platform === "META" ? "meta" : "tiktok",
      ),
    ),
  ];

  const [rows, spendRows]: [
    ReadonlyArray<FunnelAdGroupQueryRow>,
    ReadonlyArray<FunnelAdGroupSpendQueryRow>,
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
          between(dailyAttributionRevenue.date, since, until),
          inArray(dailyAttributionRevenue.channelSlug, channelSlugs),
          eq(dailyAttributionRevenue.countryCode, "USA"),
          inArray(dailyAttributionRevenue.productSlug, productSlugs),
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
          between(dailyAdGroupPerformance.date, since, until),
          eq(dailyAdGroupPerformance.channelSlug, "meta"),
        ),
      ),
  ]);

  return buildFunnelAdGroups(rows, spendRows, tables);
}
