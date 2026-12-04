/**
 * Attribution grid slice for the agent tools: BRB-inclusive revenue, spend,
 * and computed ROAS aggregated to the `(channel, country, product)` grain.
 *
 * Revenue reads go through the `daily_attribution_revenue` view
 * (`revenue_with_brb`) exactly as invariant 8 requires — never
 * `attributed_sales / ad_spend` against `daily_attribution_performance`.
 * ROAS is computed here, never stored (invariant 1).
 */

import { and, between, eq, isNotNull, sql } from "drizzle-orm";

import { db } from "~/lib/db";
import { dailyAdPerformance, dailyAttributionRevenue } from "~/lib/db/schema";
import {
  divideNullableMetric,
  parseNullableNumber,
} from "~/lib/formatting/metrics";
import type { AgentToolDateRange } from "./date-range";

export const ATTRIBUTION_GRID_MAX_DAYS = 92;
export const ATTRIBUTION_GRID_MAX_CELLS = 200;

export interface AttributionGridFilters {
  channelSlug?: string | undefined;
  countryCode?: string | undefined;
  productSlug?: string | undefined;
}

export interface AttributionGridCell {
  channelSlug: string;
  countryCode: string;
  productSlug: string;
  adSpend: number | null;
  revenueWithBrb: number;
  clickThroughs: number;
  purchases: number;
  /** Computed BRB-inclusive ROAS = revenueWithBrb / adSpend. */
  roas: number | null;
}

export interface AttributionGridSlice {
  since: string;
  until: string;
  currency: "USD";
  cells: ReadonlyArray<AttributionGridCell>;
  /** True when the cell list was cut off at the response bound. */
  truncated: boolean;
}

export interface AttributionRevenueCellRow {
  channelSlug: string | null;
  countryCode: string | null;
  productSlug: string | null;
  revenueWithBrb: string | null;
  clickThroughs: string | null;
  purchases: string | null;
}

export interface AdSpendCellRow {
  channelSlug: string;
  countryCode: string;
  productSlug: string;
  adSpend: string | null;
}

export async function fetchAttributionGridSlice(
  range: AgentToolDateRange,
  filters: AttributionGridFilters,
): Promise<AttributionGridSlice> {
  const revenueConditions = [
    between(dailyAttributionRevenue.date, range.since, range.until),
    isNotNull(dailyAttributionRevenue.channelSlug),
    isNotNull(dailyAttributionRevenue.countryCode),
    isNotNull(dailyAttributionRevenue.productSlug),
  ];
  const spendConditions = [
    between(dailyAdPerformance.date, range.since, range.until),
  ];
  if (filters.channelSlug !== undefined) {
    revenueConditions.push(
      eq(dailyAttributionRevenue.channelSlug, filters.channelSlug),
    );
    spendConditions.push(
      eq(dailyAdPerformance.channelSlug, filters.channelSlug),
    );
  }
  if (filters.countryCode !== undefined) {
    revenueConditions.push(
      eq(dailyAttributionRevenue.countryCode, filters.countryCode),
    );
    spendConditions.push(
      eq(dailyAdPerformance.countryCode, filters.countryCode),
    );
  }
  if (filters.productSlug !== undefined) {
    revenueConditions.push(
      eq(dailyAttributionRevenue.productSlug, filters.productSlug),
    );
    spendConditions.push(
      eq(dailyAdPerformance.productSlug, filters.productSlug),
    );
  }

  const [revenueRows, spendRows] = await Promise.all([
    db
      .select({
        channelSlug: dailyAttributionRevenue.channelSlug,
        countryCode: dailyAttributionRevenue.countryCode,
        productSlug: dailyAttributionRevenue.productSlug,
        revenueWithBrb: sql<
          string | null
        >`sum(${dailyAttributionRevenue.revenueWithBrb})`,
        clickThroughs: sql<
          string | null
        >`sum(${dailyAttributionRevenue.clickThroughs})`,
        purchases: sql<
          string | null
        >`sum(${dailyAttributionRevenue.purchases})`,
      })
      .from(dailyAttributionRevenue)
      .where(and(...revenueConditions))
      .groupBy(
        dailyAttributionRevenue.channelSlug,
        dailyAttributionRevenue.countryCode,
        dailyAttributionRevenue.productSlug,
      ),
    db
      .select({
        channelSlug: dailyAdPerformance.channelSlug,
        countryCode: dailyAdPerformance.countryCode,
        productSlug: dailyAdPerformance.productSlug,
        adSpend: sql<string | null>`sum(${dailyAdPerformance.adSpend})`,
      })
      .from(dailyAdPerformance)
      .where(and(...spendConditions))
      .groupBy(
        dailyAdPerformance.channelSlug,
        dailyAdPerformance.countryCode,
        dailyAdPerformance.productSlug,
      ),
  ]);

  return buildAttributionGridSlice(range, revenueRows, spendRows);
}

export function buildAttributionGridSlice(
  range: AgentToolDateRange,
  revenueRows: ReadonlyArray<AttributionRevenueCellRow>,
  spendRows: ReadonlyArray<AdSpendCellRow>,
): AttributionGridSlice {
  const cellsByKey: Map<string, AttributionGridCell> = new Map();

  for (const row of revenueRows) {
    if (
      row.channelSlug === null ||
      row.countryCode === null ||
      row.productSlug === null
    ) {
      continue;
    }
    const cell: AttributionGridCell = findOrCreateCell(
      cellsByKey,
      row.channelSlug,
      row.countryCode,
      row.productSlug,
    );
    cell.revenueWithBrb += parseNullableNumber(row.revenueWithBrb) ?? 0;
    cell.clickThroughs += parseNullableNumber(row.clickThroughs) ?? 0;
    cell.purchases += parseNullableNumber(row.purchases) ?? 0;
  }

  for (const row of spendRows) {
    const cell: AttributionGridCell = findOrCreateCell(
      cellsByKey,
      row.channelSlug,
      row.countryCode,
      row.productSlug,
    );
    const adSpend: number | null = parseNullableNumber(row.adSpend);
    if (adSpend !== null) {
      cell.adSpend = (cell.adSpend ?? 0) + adSpend;
    }
  }

  const sorted: AttributionGridCell[] = [...cellsByKey.values()]
    .map((cell) => ({
      ...cell,
      roas: divideNullableMetric(cell.revenueWithBrb, cell.adSpend),
    }))
    .sort(compareCells);
  const truncated: boolean = sorted.length > ATTRIBUTION_GRID_MAX_CELLS;

  return {
    since: range.since,
    until: range.until,
    currency: "USD",
    cells: truncated ? sorted.slice(0, ATTRIBUTION_GRID_MAX_CELLS) : sorted,
    truncated,
  };
}

function findOrCreateCell(
  cellsByKey: Map<string, AttributionGridCell>,
  channelSlug: string,
  countryCode: string,
  productSlug: string,
): AttributionGridCell {
  const key = `${channelSlug}|${countryCode}|${productSlug}`;
  const existing: AttributionGridCell | undefined = cellsByKey.get(key);
  if (existing !== undefined) return existing;

  const created: AttributionGridCell = {
    channelSlug,
    countryCode,
    productSlug,
    adSpend: null,
    revenueWithBrb: 0,
    clickThroughs: 0,
    purchases: 0,
    roas: null,
  };
  cellsByKey.set(key, created);
  return created;
}

function compareCells(a: AttributionGridCell, b: AttributionGridCell): number {
  return (
    a.channelSlug.localeCompare(b.channelSlug) ||
    a.countryCode.localeCompare(b.countryCode) ||
    a.productSlug.localeCompare(b.productSlug)
  );
}
