/**
 * `channel_targets` lookup for the agent tools, honoring the
 * `NULLS NOT DISTINCT` fallback semantics (invariant 4): a NULL
 * `product_slug` row is a real fallback that applies to all products for its
 * `(channel, country)` when no product-specific row exists. Rows are
 * time-versioned via `effective_from`; the effective row for a date is the
 * one with the latest `effective_from` on or before that date.
 */

import { and, eq, lte, type SQL } from "drizzle-orm";

import { db } from "~/lib/db";
import { channelTargets } from "~/lib/db/schema";
import { parseNullableNumber } from "~/lib/formatting/metrics";

export interface ChannelTargetRow {
  channelSlug: string;
  countryCode: string;
  /** NULL means the `(channel, country)` all-products fallback row. */
  productSlug: string | null;
  effectiveFrom: string;
  roasTarget: number;
  notes: string | null;
}

export interface ResolvedChannelTarget {
  channelSlug: string;
  countryCode: string;
  productSlug: string;
  roasTarget: number;
  effectiveFrom: string;
  /** NULL when the all-products fallback row answered the lookup. */
  matchedProductSlug: string | null;
}

export interface ChannelTargetsLookup {
  asOfDate: string;
  /** Effective target rows as of `asOfDate`, one per (channel, country, product). */
  targets: ReadonlyArray<ChannelTargetRow>;
  /** Present only when the request named a specific (channel, country, product). */
  resolved: ResolvedChannelTarget | null;
}

export interface ChannelTargetsFilters {
  channelSlug?: string | undefined;
  countryCode?: string | undefined;
  productSlug?: string | undefined;
}

export async function fetchChannelTargetsLookup(
  asOfDate: string,
  filters: ChannelTargetsFilters,
): Promise<ChannelTargetsLookup> {
  const conditions: SQL[] = [lte(channelTargets.effectiveFrom, asOfDate)];
  if (filters.channelSlug !== undefined) {
    conditions.push(eq(channelTargets.channelSlug, filters.channelSlug));
  }
  if (filters.countryCode !== undefined) {
    conditions.push(eq(channelTargets.countryCode, filters.countryCode));
  }

  const rows = await db
    .select({
      channelSlug: channelTargets.channelSlug,
      countryCode: channelTargets.countryCode,
      productSlug: channelTargets.productSlug,
      effectiveFrom: channelTargets.effectiveFrom,
      roasTarget: channelTargets.roasTarget,
      notes: channelTargets.notes,
    })
    .from(channelTargets)
    .where(and(...conditions));

  const parsed: ReadonlyArray<ChannelTargetRow> = rows.map((row) => {
    const roasTarget: number | null = parseNullableNumber(row.roasTarget);
    if (roasTarget === null) {
      // roas_target is NOT NULL; an unparseable value must surface as a 500,
      // not read to an agent as "target 0, always exceeded".
      throw new Error(
        `unparseable roas_target for ${row.channelSlug}/${row.countryCode}/${row.productSlug ?? "(fallback)"}`,
      );
    }
    return { ...row, roasTarget };
  });

  return buildChannelTargetsLookup(asOfDate, parsed, filters);
}

export function buildChannelTargetsLookup(
  asOfDate: string,
  rows: ReadonlyArray<ChannelTargetRow>,
  filters: ChannelTargetsFilters,
): ChannelTargetsLookup {
  const effective: ReadonlyArray<ChannelTargetRow> =
    resolveEffectiveTargets(rows);
  return {
    asOfDate,
    targets: effective,
    resolved:
      filters.channelSlug !== undefined &&
      filters.countryCode !== undefined &&
      filters.productSlug !== undefined
        ? resolveTargetForCell(
            effective,
            filters.channelSlug,
            filters.countryCode,
            filters.productSlug,
          )
        : null,
  };
}

/**
 * Latest row per `(channel, country, product)` — rows are pre-filtered to
 * `effective_from <= asOfDate` by the query.
 */
export function resolveEffectiveTargets(
  rows: ReadonlyArray<ChannelTargetRow>,
): ReadonlyArray<ChannelTargetRow> {
  const latestByCell: Map<string, ChannelTargetRow> = new Map();
  for (const row of rows) {
    const key = `${row.channelSlug}|${row.countryCode}|${row.productSlug ?? ""}`;
    const existing: ChannelTargetRow | undefined = latestByCell.get(key);
    if (existing === undefined || row.effectiveFrom > existing.effectiveFrom) {
      latestByCell.set(key, row);
    }
  }
  return [...latestByCell.values()].sort(
    (a, b) =>
      a.channelSlug.localeCompare(b.channelSlug) ||
      a.countryCode.localeCompare(b.countryCode) ||
      (a.productSlug ?? "").localeCompare(b.productSlug ?? ""),
  );
}

/**
 * Product-specific row wins; otherwise the NULL-product fallback row for the
 * same `(channel, country)` applies; otherwise there is no target.
 */
export function resolveTargetForCell(
  effective: ReadonlyArray<ChannelTargetRow>,
  channelSlug: string,
  countryCode: string,
  productSlug: string,
): ResolvedChannelTarget | null {
  const cellRows: ReadonlyArray<ChannelTargetRow> = effective.filter(
    (row) => row.channelSlug === channelSlug && row.countryCode === countryCode,
  );
  const match: ChannelTargetRow | undefined =
    cellRows.find((row) => row.productSlug === productSlug) ??
    cellRows.find((row) => row.productSlug === null);
  if (match === undefined) return null;

  return {
    channelSlug,
    countryCode,
    productSlug,
    roasTarget: match.roasTarget,
    effectiveFrom: match.effectiveFrom,
    matchedProductSlug: match.productSlug,
  };
}
