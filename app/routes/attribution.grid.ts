import type { TableToggleOption } from "~/components/TableToggleChips/TableToggleChips.types";
import type {
  WideGridCell,
  WideGridColumnGroup,
  WideGridRow,
} from "~/components/WideGrid/WideGrid.types";
import {
  combineSlugs,
  DASHBOARD_FUNNEL_TABLES,
} from "~/lib/attribution/attribution-funnel";
import type {
  FunnelDayCell,
  FunnelTable,
} from "~/lib/attribution/attribution-funnel.types";
import type { ResolvedDailyMetrics } from "~/lib/attribution/daily-spend-reconciliation.types";
import {
  divideNullableMetric,
  formatMissingNumber,
  formatNullableCurrency,
  formatNullableInteger,
  formatNullablePreciseCurrency,
  formatNullableRatio,
  formatDateShort,
} from "~/lib/formatting/metrics";
import { merTone } from "~/lib/formatting/roas";
import { addNullableMetric, dayOfWeekName } from "./attribution.model";
import {
  META_USA_AD_SPEND_LABEL,
  META_USA_EFFICIENCY_LABEL,
} from "./attribution.metrics";
import type {
  DailySummaryGridRow,
  FunnelByPlatform,
  ProductRevenueByDate,
  SummaryGridLayout,
} from "./attribution.types";

export { formatDateShort };

export function fmtCurrency(v: number | null): string {
  return formatNullableCurrency(v);
}

export function fmtPreciseCurrency(v: number | null): string {
  return formatNullablePreciseCurrency(v);
}

export function fmtRatio(v: number | null): string {
  return formatNullableRatio(v);
}

export function fmtInt(v: number | null): string {
  return formatNullableInteger(v);
}

export function dayForIsoDate(iso: string): string {
  const parsed: Date = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return "";
  return dayOfWeekName(parsed.getUTCDay()).slice(0, 3);
}

export const USA_OVERALL_COLUMNS: WideGridColumnGroup = {
  id: "usa-overall",
  label: "USA Overall Performance",
  columns: [
    { key: "overall-spend", label: META_USA_AD_SPEND_LABEL, align: "right" },
    { key: "overall-revenue", label: "Amazon Revenue", align: "right" },
    { key: "overall-asin-diff", label: "ASIN Diff", align: "right" },
    {
      key: "overall-mer",
      label: META_USA_EFFICIENCY_LABEL,
      align: "right",
    },
    { key: "overall-margin", label: "Contrib. Margin", align: "right" },
    { key: "overall-notes", label: "Notes", align: "left" },
  ],
};

export const ASIN_PERFORMANCE_COLUMNS: WideGridColumnGroup = {
  id: "asin-performance",
  label: "ASIN Performance",
  columns: [
    { key: "asin-neck-cream", label: "Neck Cream", align: "right" },
    { key: "asin-belly-cream", label: "Belly Cream", align: "right" },
    { key: "asin-arm-cream", label: "Arm Cream", align: "right" },
    { key: "asin-eye-gel", label: "Eye Gel", align: "right" },
    { key: "asin-neck-2-pack", label: "Neck 2 Pack", align: "right" },
    { key: "asin-sculpting-duo", label: "Sculpting Duo", align: "right" },
    { key: "asin-butt-cream", label: "Butt Cream", align: "right" },
    { key: "asin-total", label: "Total ASIN", align: "right" },
  ],
};

const ASIN_PRODUCT_COLUMNS: ReadonlyArray<{
  key: string;
  productSlug: string;
}> = [
  { key: "asin-neck-cream", productSlug: "neck_cream" },
  { key: "asin-belly-cream", productSlug: "belly_cream" },
  { key: "asin-arm-cream", productSlug: "arm_cream" },
  { key: "asin-eye-gel", productSlug: "eye_gel" },
  { key: "asin-neck-2-pack", productSlug: "neck_2_pack" },
  { key: "asin-sculpting-duo", productSlug: "sculpting_duo" },
  { key: "asin-butt-cream", productSlug: "butt_cream" },
];

export function funnelColumnKey(tableId: string, suffix: string): string {
  return `${tableId}__${suffix}`;
}

function funnelColumnGroup(table: FunnelTable): WideGridColumnGroup {
  return {
    id: table.id,
    label: table.label,
    columns: [
      {
        key: funnelColumnKey(table.id, "spend"),
        label: "Spend",
        align: "right",
      },
      { key: funnelColumnKey(table.id, "cpm"), label: "CPM", align: "right" },
      { key: funnelColumnKey(table.id, "cpc"), label: "CPC", align: "right" },
      {
        key: funnelColumnKey(table.id, "clicks"),
        label: "Clicks",
        align: "right",
      },
      {
        key: funnelColumnKey(table.id, "revenue"),
        label: "Revenue (BRB)",
        align: "right",
      },
      { key: funnelColumnKey(table.id, "roas"), label: "ROAS", align: "right" },
    ],
  };
}

const FUNNEL_COLUMN_GROUPS: ReadonlyArray<WideGridColumnGroup> =
  DASHBOARD_FUNNEL_TABLES.map((t: FunnelTable) => funnelColumnGroup(t));

export const BODY_CARE_COLUMNS: WideGridColumnGroup = {
  id: "body-care",
  label: "Body Care",
  columns: [
    { key: "body-care-spend", label: "Spend", align: "right" },
    { key: "body-care-revenue", label: "Revenue", align: "right" },
    { key: "body-care-roas", label: "ROAS", align: "right" },
  ],
};

export const COLUMN_GROUPS: ReadonlyArray<WideGridColumnGroup> = [
  USA_OVERALL_COLUMNS,
  ASIN_PERFORMANCE_COLUMNS,
  ...FUNNEL_COLUMN_GROUPS,
  BODY_CARE_COLUMNS,
];

export const TABLE_TOGGLE_OPTIONS: ReadonlyArray<TableToggleOption> =
  COLUMN_GROUPS.map((g: WideGridColumnGroup): TableToggleOption => ({
    id: g.id,
    label: g.label,
  }));

export const SUMMARY_TABLE_IDS: ReadonlyArray<string> =
  TABLE_TOGGLE_OPTIONS.map((o: TableToggleOption) => o.id);

export const ADGROUP_CAMPAIGN_OPTIONS: ReadonlyArray<TableToggleOption> =
  DASHBOARD_FUNNEL_TABLES.map((table: FunnelTable): TableToggleOption => ({
    id: table.id,
    label: table.label,
  }));

export const SUMMARY_VALID_TABLE_ID_SET: ReadonlySet<string> = new Set<string>(
  SUMMARY_TABLE_IDS,
);

export function decodeVisibleTables(
  raw: string | null,
  validIds: ReadonlySet<string>,
): ReadonlySet<string> {
  if (raw === null) return validIds;
  if (raw === "") return new Set<string>();
  const parts: ReadonlyArray<string> = raw.split(",");
  const out: Set<string> = new Set<string>();
  for (const part of parts) {
    if (validIds.has(part)) out.add(part);
  }
  return out;
}

export function encodeVisibleTables(
  selected: ReadonlySet<string>,
  allIds: ReadonlyArray<string>,
): string | null {
  if (selected.size === allIds.length) return null;
  return allIds.filter((id: string) => selected.has(id)).join(",");
}

export const SUMMARY_GRID_LAYOUT_PARAM: string = "layout";

/**
 * `combined` is the historical single appended grid and stays the default, so
 * it is encoded by dropping the param entirely — same convention as `tables`.
 */
export function decodeSummaryGridLayout(raw: string | null): SummaryGridLayout {
  return raw === "split" ? "split" : "combined";
}

export function encodeSummaryGridLayout(
  layout: SummaryGridLayout,
): string | null {
  return layout === "combined" ? null : layout;
}

export function divideMetric(
  numerator: number | null,
  denominator: number | null,
): number | null {
  return divideNullableMetric(numerator, denominator);
}

export function buildFunnelCells(
  cell: FunnelDayCell | null,
  tableId: string,
): Record<string, WideGridCell> {
  const spend: number | null = cell?.adSpend ?? null;
  const impressions: number | null = cell?.impressions ?? null;
  const adClicks: number | null = cell?.adClicks ?? null;
  const revenue: number | null = cell?.revenueWithBrb ?? null;
  const cpm: number | null =
    spend !== null && impressions !== null && impressions > 0
      ? (spend / impressions) * 1000
      : null;
  const cpc: number | null = divideMetric(spend, adClicks);
  const roas: number | null = divideMetric(revenue, spend);
  const cells: Record<string, WideGridCell> = {
    [funnelColumnKey(tableId, "spend")]: buildValueCell(
      fmtCurrency(spend),
      spend,
    ),
    [funnelColumnKey(tableId, "cpm")]: buildValueCell(
      fmtPreciseCurrency(cpm),
      cpm,
    ),
    [funnelColumnKey(tableId, "cpc")]: buildValueCell(
      fmtPreciseCurrency(cpc),
      cpc,
    ),
    [funnelColumnKey(tableId, "roas")]: buildValueCell(fmtRatio(roas), roas),
  };
  if (cell === null) {
    cells[funnelColumnKey(tableId, "clicks")] = buildValueCell(
      formatMissingNumber(),
      null,
    );
    cells[funnelColumnKey(tableId, "revenue")] = buildValueCell(
      formatMissingNumber(),
      null,
    );
  } else {
    cells[funnelColumnKey(tableId, "clicks")] = buildValueCell(
      fmtInt(adClicks),
      adClicks,
    );
    cells[funnelColumnKey(tableId, "revenue")] = buildValueCell(
      fmtCurrency(cell.revenueWithBrb),
      cell.revenueWithBrb,
    );
  }
  return cells;
}

export function buildAsinPerformanceCells(
  productRevenue: Readonly<Record<string, number>> | undefined,
): Record<string, WideGridCell> {
  const cells: Record<string, WideGridCell> = {};
  let total: number = 0;
  let hasRevenue: boolean = false;

  for (const column of ASIN_PRODUCT_COLUMNS) {
    const revenue: number | undefined = productRevenue?.[column.productSlug];
    cells[column.key] = buildValueCell(
      revenue === undefined ? formatMissingNumber() : fmtCurrency(revenue),
      revenue ?? null,
    );
    if (revenue !== undefined) {
      total += revenue;
      hasRevenue = true;
    }
  }

  cells["asin-total"] = buildValueCell(
    hasRevenue ? fmtCurrency(total) : formatMissingNumber(),
    hasRevenue ? total : null,
  );
  return cells;
}

export function sumAsinProductRevenueByMonth(
  rows: ReadonlyArray<DailySummaryGridRow>,
  productRevenueByDate: ProductRevenueByDate,
): Readonly<Record<string, number>> {
  const totals: Record<string, number> = {};

  for (const row of rows) {
    const productRevenue: Readonly<Record<string, number>> | undefined =
      productRevenueByDate[row.date];
    if (productRevenue === undefined) continue;

    for (const column of ASIN_PRODUCT_COLUMNS) {
      const revenue: number | undefined = productRevenue[column.productSlug];
      if (revenue === undefined) continue;
      totals[column.productSlug] = (totals[column.productSlug] ?? 0) + revenue;
    }
  }

  return totals;
}

export function buildCell(display: string, toneClass?: string): WideGridCell {
  if (toneClass !== undefined) return { display, toneClass };
  return { display };
}

/** Enough precision to separate sub-cent CPC differences, no more. */
const SORT_VALUE_PRECISION: number = 1e6;

/**
 * Cell for a formatted number. `sortValue` carries the raw figure so that the
 * split-view column sort compares magnitudes rather than the currency- and
 * ratio-formatted display strings.
 *
 * It is rounded because the loader ships one of these per numeric cell per day
 * and quotients such as CPM, CPC and ROAS otherwise serialize with seventeen
 * significant digits, which is most of the payload on a long custom range.
 * Ordering is unaffected: values that collapse to equal fall through to the
 * stable original-row-position tiebreak.
 */
export function buildValueCell(
  display: string,
  sortValue: number | null,
  toneClass?: string,
): WideGridCell {
  const rounded: number | null =
    sortValue === null
      ? null
      : Math.round(sortValue * SORT_VALUE_PRECISION) / SORT_VALUE_PRECISION;
  if (toneClass !== undefined)
    return { display, toneClass, sortValue: rounded };
  return { display, sortValue: rounded };
}

export function buildGridRow(
  row: DailySummaryGridRow,
  productRevenueByDate: ProductRevenueByDate,
  funnelByPlatform: FunnelByPlatform,
  resolved: ResolvedDailyMetrics | undefined,
): WideGridRow {
  // Spend/MER read the reconciliation for the same reason the KPI tiles and
  // trend chart do: `daily_summary.total_ad_spend`/`mer` are null for the whole
  // history (GT-2), so the raw columns would render "—" on every row while the
  // rest of the page shows resolved values. `resolved` already returns a
  // recorded value untouched when one exists (invariant 6).
  const totalAdSpend: number | null =
    resolved?.totalAdSpend ?? row.totalAdSpend;
  const mer: number | null = resolved?.mer ?? row.mer;
  const merDisplay: string = fmtRatio(mer);
  const merClass: string | undefined = mer !== null ? merTone(mer) : undefined;

  const cells: Record<string, WideGridCell> = {
    "overall-spend": buildValueCell(fmtCurrency(totalAdSpend), totalAdSpend),
    "overall-revenue": buildValueCell(
      fmtCurrency(row.totalAmazonRevenue),
      row.totalAmazonRevenue,
    ),
    "overall-asin-diff": buildValueCell(
      fmtPreciseCurrency(row.asinDiffVsOverall),
      row.asinDiffVsOverall,
    ),
    "overall-mer": buildValueCell(merDisplay, mer, merClass),
    "overall-margin": buildValueCell(
      fmtCurrency(row.contributionMargin),
      row.contributionMargin,
    ),
    "overall-notes": buildCell(row.notes ?? ""),
    ...buildAsinPerformanceCells(productRevenueByDate[row.date]),
    "body-care-spend": buildValueCell(formatMissingNumber(), null),
    "body-care-revenue": buildValueCell(formatMissingNumber(), null),
    "body-care-roas": buildValueCell(formatMissingNumber(), null),
  };

  for (const table of DASHBOARD_FUNNEL_TABLES) {
    const cell: FunnelDayCell | null = lookupFunnelCell(
      funnelByPlatform[table.platform][row.date],
      table.productSlugs,
    );
    Object.assign(cells, buildFunnelCells(cell, table.id));
  }

  return {
    date: formatDateShort(row.date),
    dayOfWeek: row.dayOfWeek,
    isWeekend: row.isWeekend,
    isPending: row.isPending,
    cells,
  };
}

export function buildTotals(
  rows: ReadonlyArray<DailySummaryGridRow>,
  productRevenueByDate: ProductRevenueByDate,
  funnelByPlatform: FunnelByPlatform,
  resolvedDailyMetricsByDate: ReadonlyMap<string, ResolvedDailyMetrics>,
): WideGridRow | null {
  if (rows.length === 0) return null;

  let totalSpend: number = 0;
  let totalRevenue: number = 0;
  let totalRevenueWithResolvedSpend: number = 0;
  let totalAsinDiff: number = 0;
  let totalMargin: number = 0;
  let hasSpend: boolean = false;
  let hasRevenue: boolean = false;
  let hasRevenueWithResolvedSpend: boolean = false;
  let hasDiff: boolean = false;
  let hasMargin: boolean = false;

  for (const row of rows) {
    // Use the same resolved source as the per-day rows. The raw revenue total
    // keeps the whole range visible, while the efficiency numerator includes
    // only dates whose in-scope spend is available.
    const rowSpend: number | null =
      resolvedDailyMetricsByDate.get(row.date)?.totalAdSpend ??
      row.totalAdSpend;
    if (rowSpend !== null) {
      totalSpend += rowSpend;
      hasSpend = true;
    }
    if (row.totalAmazonRevenue !== null) {
      totalRevenue += row.totalAmazonRevenue;
      hasRevenue = true;
      if (rowSpend !== null) {
        totalRevenueWithResolvedSpend += row.totalAmazonRevenue;
        hasRevenueWithResolvedSpend = true;
      }
    }
    if (row.asinDiffVsOverall !== null) {
      totalAsinDiff += row.asinDiffVsOverall;
      hasDiff = true;
    }
    if (row.contributionMargin !== null) {
      totalMargin += row.contributionMargin;
      hasMargin = true;
    }
  }

  const overallMer: number | null =
    hasSpend && hasRevenueWithResolvedSpend && totalSpend > 0
      ? totalRevenueWithResolvedSpend / totalSpend
      : null;
  const merDisplay: string = fmtRatio(overallMer);
  const merClass: string | undefined =
    overallMer !== null ? merTone(overallMer) : undefined;
  const asinProductRevenueTotals: Readonly<Record<string, number>> =
    sumAsinProductRevenueByMonth(rows, productRevenueByDate);

  const funnelTotals: Map<string, FunnelDayCell> = buildFunnelTotals(
    rows,
    funnelByPlatform,
  );
  const missingDisplay: string = formatMissingNumber();

  const cells: Record<string, WideGridCell> = {
    "overall-spend": buildValueCell(
      hasSpend ? fmtCurrency(totalSpend) : missingDisplay,
      hasSpend ? totalSpend : null,
    ),
    "overall-revenue": buildValueCell(
      hasRevenue ? fmtCurrency(totalRevenue) : missingDisplay,
      hasRevenue ? totalRevenue : null,
    ),
    "overall-asin-diff": buildValueCell(
      hasDiff ? fmtPreciseCurrency(totalAsinDiff) : missingDisplay,
      hasDiff ? totalAsinDiff : null,
    ),
    "overall-mer": buildValueCell(merDisplay, overallMer, merClass),
    "overall-margin": buildValueCell(
      hasMargin ? fmtCurrency(totalMargin) : missingDisplay,
      hasMargin ? totalMargin : null,
    ),
    "overall-notes": buildCell(""),
    ...buildAsinPerformanceCells(asinProductRevenueTotals),
    "body-care-spend": buildValueCell(missingDisplay, null),
    "body-care-revenue": buildValueCell(missingDisplay, null),
    "body-care-roas": buildValueCell(missingDisplay, null),
  };

  for (const table of DASHBOARD_FUNNEL_TABLES) {
    Object.assign(
      cells,
      buildFunnelCells(funnelTotals.get(table.id) ?? null, table.id),
    );
  }

  return {
    date: "",
    dayOfWeek: "",
    isWeekend: false,
    isPending: false,
    cells,
  };
}

function lookupFunnelCell(
  byProduct: Readonly<Record<string, FunnelDayCell>> | undefined,
  slugs: ReadonlyArray<string>,
): FunnelDayCell | null {
  if (byProduct === undefined) return null;
  const map: Map<string, FunnelDayCell> = new Map(Object.entries(byProduct));
  return combineSlugs(map, slugs);
}

function buildFunnelTotals(
  rows: ReadonlyArray<DailySummaryGridRow>,
  funnelByPlatform: FunnelByPlatform,
): Map<string, FunnelDayCell> {
  const funnelTotals: Map<string, FunnelDayCell> = new Map();
  for (const row of rows) {
    for (const table of DASHBOARD_FUNNEL_TABLES) {
      const byProduct = funnelByPlatform[table.platform][row.date];
      if (byProduct === undefined) continue;
      const map: Map<string, FunnelDayCell> = new Map(
        Object.entries(byProduct),
      );
      const cell: FunnelDayCell | null = combineSlugs(map, table.productSlugs);
      if (cell === null) continue;
      const existing: FunnelDayCell | undefined = funnelTotals.get(table.id);
      if (existing === undefined) {
        funnelTotals.set(table.id, {
          clickThroughs: cell.clickThroughs,
          revenueWithBrb: cell.revenueWithBrb,
          adSpend: cell.adSpend,
          impressions: cell.impressions,
          adClicks: cell.adClicks,
        });
      } else {
        existing.clickThroughs += cell.clickThroughs;
        existing.revenueWithBrb += cell.revenueWithBrb;
        existing.adSpend = addNullableMetric(existing.adSpend, cell.adSpend);
        existing.impressions = addNullableMetric(
          existing.impressions,
          cell.impressions,
        );
        existing.adClicks = addNullableMetric(existing.adClicks, cell.adClicks);
      }
    }
  }
  return funnelTotals;
}
