import { addAdGroupMetrics, emptyAdGroupMetrics } from "./attribution-funnel";
import type {
  FunnelAdGroupMetrics,
  FunnelAdGroupRow,
} from "./attribution-funnel.types";

export interface AdGroupMonthBundle {
  canonicalAdGroupKey: string;
  adGroupName: string;
  rawAdGroupNames: ReadonlyArray<string>;
  monthTotals: FunnelAdGroupMetrics;
  dailyRows: ReadonlyArray<FunnelAdGroupRow>;
}

export function summarizeAdGroupMetrics(
  rows: ReadonlyArray<FunnelAdGroupRow>,
): FunnelAdGroupMetrics | null {
  if (rows.length === 0) return null;
  const totals: FunnelAdGroupMetrics = emptyAdGroupMetrics();
  for (const row of rows) {
    addAdGroupMetrics(totals, {
      clickThroughs: row.clickThroughs,
      detailPageViews: row.detailPageViews,
      addToCarts: row.addToCarts,
      purchases: row.purchases,
      unitsSold: row.unitsSold,
      revenueWithBrb: row.revenueWithBrb,
      adSpend: row.adSpend,
      impressions: row.impressions,
      adClicks: row.adClicks,
    });
  }
  return totals;
}

function compareBundlesByRevenue(
  a: AdGroupMonthBundle,
  b: AdGroupMonthBundle,
): number {
  if (a.monthTotals.revenueWithBrb !== b.monthTotals.revenueWithBrb) {
    return b.monthTotals.revenueWithBrb - a.monthTotals.revenueWithBrb;
  }
  return a.adGroupName.localeCompare(b.adGroupName);
}

export function bundleAdGroupsByMonth(
  rows: ReadonlyArray<FunnelAdGroupRow>,
): ReadonlyArray<AdGroupMonthBundle> {
  const byKey: Map<string, FunnelAdGroupRow[]> = new Map();

  for (const row of rows) {
    const existing: FunnelAdGroupRow[] | undefined = byKey.get(
      row.canonicalAdGroupKey,
    );
    if (existing === undefined) {
      byKey.set(row.canonicalAdGroupKey, [row]);
      continue;
    }
    existing.push(row);
  }

  const bundles: AdGroupMonthBundle[] = [];
  for (const [canonicalAdGroupKey, dailyRows] of byKey) {
    const sorted: ReadonlyArray<FunnelAdGroupRow> = [...dailyRows].sort(
      (a: FunnelAdGroupRow, b: FunnelAdGroupRow): number => {
        if (a.date !== b.date) return a.date < b.date ? -1 : 1;
        return 0;
      },
    );
    const monthTotals: FunnelAdGroupMetrics | null =
      summarizeAdGroupMetrics(sorted);
    if (monthTotals === null) continue;
    const firstRow: FunnelAdGroupRow | undefined = sorted[0];
    if (firstRow === undefined) continue;
    bundles.push({
      canonicalAdGroupKey,
      adGroupName: firstRow.adGroupName,
      rawAdGroupNames: rawAdGroupNamesForRows(sorted),
      monthTotals,
      dailyRows: sorted,
    });
  }

  return bundles.sort(compareBundlesByRevenue);
}

function rawAdGroupNamesForRows(
  rows: ReadonlyArray<FunnelAdGroupRow>,
): ReadonlyArray<string> {
  const names: string[] = [];
  for (const row of rows) {
    for (const rawName of row.rawAdGroupNames) {
      if (!names.includes(rawName)) names.push(rawName);
    }
  }
  return names.sort((a: string, b: string): number => a.localeCompare(b));
}
