import type {
  BuildWeeklyHaloRowsOptions,
  HaloLagWeeks,
  ReliabilityFlag,
  ReliabilityWindow,
  WeeklyAmcPurchaseFact,
  WeeklyHaloRow,
  WeeklyOrganicCohort,
  WeeklyOrganicLift,
  WeeklyOrganicSalesBaseline,
  WeeklyTiktokActivity,
} from "./tiktok-halo.types";

export const DEFAULT_AD_EXPOSED_SALES_MOVEMENT_THRESHOLD = 0.1;

/**
 * Derives the AMC organic cohort by removing purchasers and sales from the
 * Amazon-ad-exposed cohort. The AMC fact-table constraints guarantee the
 * exposed cohort is a subset of the total cohort.
 */
export function deriveOrganicCohort(
  fact: WeeklyAmcPurchaseFact,
): WeeklyOrganicCohort {
  return {
    organicSales: fact.totalSales - fact.adExposedSales,
    organicPurchasers: fact.totalPurchasers - fact.adExposedPurchasers,
  };
}

export function compareOrganicSalesToBaseline(
  organicSales: number,
  baseline: WeeklyOrganicSalesBaseline,
): WeeklyOrganicLift {
  const organicLift: number = organicSales - baseline.weeklyOrganicSales;
  return {
    organicLift,
    organicLiftPercent:
      baseline.weeklyOrganicSales > 0
        ? organicLift / baseline.weeklyOrganicSales
        : null,
  };
}

/**
 * Halo ROAS is deliberately derived from the weekly lift and TikTok spend.
 * A zero-spend week has no meaningful ROAS, so it returns null instead of an
 * infinite or invented ratio.
 */
export function calculateImpliedHaloRoas(
  organicLift: number,
  tiktokPaidSpend: number | null,
): number | null {
  if (tiktokPaidSpend === null || tiktokPaidSpend <= 0) return null;
  return organicLift / tiktokPaidSpend;
}

export function activityWeekStartForLiftWeek(
  liftWeekStart: string,
  lagWeeks: HaloLagWeeks,
): string {
  return addDays(liftWeekStart, -7 * lagWeeks);
}

/**
 * Returns the TikTok activity week that precedes the lift week by the chosen
 * lag. A missing activity week stays explicit as null so report consumers can
 * show incomplete data instead of silently treating it as zero spend.
 */
export function findLaggedTiktokActivity(
  liftWeekStart: string,
  activitiesByWeek: ReadonlyMap<string, WeeklyTiktokActivity>,
  lagWeeks: HaloLagWeeks,
): WeeklyTiktokActivity | null {
  return (
    activitiesByWeek.get(
      activityWeekStartForLiftWeek(liftWeekStart, lagWeeks),
    ) ?? null
  );
}

/**
 * Builds display-ready weekly records without filtering reliability concerns.
 * Each fact row requires an exact account- or product-scoped baseline, so a
 * mixed account-plus-SKU series cannot silently reuse the wrong baseline. The
 * caller also selects the locked baseline period explicitly.
 */
export function buildWeeklyHaloRows(
  purchaseFacts: ReadonlyArray<WeeklyAmcPurchaseFact>,
  baselines: ReadonlyArray<WeeklyOrganicSalesBaseline>,
  tiktokActivities: ReadonlyArray<WeeklyTiktokActivity>,
  reliabilityWindows: ReadonlyArray<ReliabilityWindow>,
  options: BuildWeeklyHaloRowsOptions,
): ReadonlyArray<WeeklyHaloRow> {
  const lagWeeks: HaloLagWeeks = options.lagWeeks ?? 0;
  const adExposedSalesMovementThreshold: number =
    options.adExposedSalesMovementThreshold ??
    DEFAULT_AD_EXPOSED_SALES_MOVEMENT_THRESHOLD;
  const activitiesByWeek: ReadonlyMap<string, WeeklyTiktokActivity> = new Map(
    tiktokActivities.map(
      (activity: WeeklyTiktokActivity): [string, WeeklyTiktokActivity] => [
        activity.weekStart,
        activity,
      ],
    ),
  );
  const baselinesByProduct: ReadonlyMap<
    string | null,
    WeeklyOrganicSalesBaseline
  > = indexBaselinesByProduct(baselines, options.baselinePeriod);
  const rows: Array<Omit<WeeklyHaloRow, "reliabilityFlags">> =
    purchaseFacts.map(
      (
        fact: WeeklyAmcPurchaseFact,
      ): Omit<WeeklyHaloRow, "reliabilityFlags"> => {
        const baseline: WeeklyOrganicSalesBaseline | undefined =
          baselinesByProduct.get(fact.productSlug);
        if (baseline === undefined) {
          throw new Error(
            `No weekly organic-sales baseline exists for ${baselineScopeLabel(fact.productSlug)}`,
          );
        }
        const organic: WeeklyOrganicCohort = deriveOrganicCohort(fact);
        const lift: WeeklyOrganicLift = compareOrganicSalesToBaseline(
          organic.organicSales,
          baseline,
        );
        const activityWeekStart: string = activityWeekStartForLiftWeek(
          fact.weekStart,
          lagWeeks,
        );
        const tiktokActivity: WeeklyTiktokActivity | null =
          activitiesByWeek.get(activityWeekStart) ?? null;
        return {
          ...fact,
          ...organic,
          baselinePeriodStartsOn: baseline.periodStartsOn,
          baselinePeriodEndsOn: baseline.periodEndsOn,
          baselineWeeklyOrganicSales: baseline.weeklyOrganicSales,
          ...lift,
          activityWeekStart,
          tiktokActivity,
          impliedHaloRoas: calculateImpliedHaloRoas(
            lift.organicLift,
            tiktokActivity?.paidSpend ?? null,
          ),
        };
      },
    );

  return annotateReliability(
    rows,
    reliabilityWindows,
    adExposedSalesMovementThreshold,
  );
}

function indexBaselinesByProduct(
  baselines: ReadonlyArray<WeeklyOrganicSalesBaseline>,
  selectedPeriod: BuildWeeklyHaloRowsOptions["baselinePeriod"],
): ReadonlyMap<string | null, WeeklyOrganicSalesBaseline> {
  const baselinesByProduct: Map<string | null, WeeklyOrganicSalesBaseline> =
    new Map();
  for (const baseline of baselines) {
    if (
      baseline.periodStartsOn !== selectedPeriod.periodStartsOn ||
      baseline.periodEndsOn !== selectedPeriod.periodEndsOn
    ) {
      continue;
    }
    if (baselinesByProduct.has(baseline.productSlug)) {
      throw new Error(
        `Multiple weekly organic-sales baselines exist for ${baselineScopeLabel(baseline.productSlug)} in the selected period`,
      );
    }
    baselinesByProduct.set(baseline.productSlug, baseline);
  }
  return baselinesByProduct;
}

export function annotateReliability<T extends WeeklyReliabilityCandidate>(
  rows: ReadonlyArray<T>,
  reliabilityWindows: ReadonlyArray<ReliabilityWindow>,
  adExposedSalesMovementThreshold: number = DEFAULT_AD_EXPOSED_SALES_MOVEMENT_THRESHOLD,
): Array<T & { reliabilityFlags: ReadonlyArray<ReliabilityFlag> }> {
  if (adExposedSalesMovementThreshold < 0) {
    throw new Error("Ad-exposed sales movement threshold must be non-negative");
  }

  const flagsByRow: Map<T, Array<ReliabilityFlag>> = new Map();
  const rowsByProduct: Map<string, Array<T>> = new Map();
  for (const row of rows) {
    const productKey: string = row.productSlug ?? "__account_total__";
    const productRows: Array<T> = rowsByProduct.get(productKey) ?? [];
    productRows.push(row);
    rowsByProduct.set(productKey, productRows);
  }

  for (const productRows of rowsByProduct.values()) {
    const chronologicalRows: Array<T> = [...productRows].sort(
      (left: T, right: T): number =>
        left.weekStart.localeCompare(right.weekStart),
    );
    let previous: T | undefined;
    for (const row of chronologicalRows) {
      const flags: Array<ReliabilityFlag> = [];
      if (
        previous !== undefined &&
        addDays(previous.weekStart, 7) === row.weekStart
      ) {
        const changeRate: number | null = adExposedSalesChangeRate(
          previous.adExposedSales,
          row.adExposedSales,
        );
        if (
          isAdExposedSalesMovementAboveThreshold(
            previous.adExposedSales,
            row.adExposedSales,
            adExposedSalesMovementThreshold,
          )
        ) {
          flags.push({ kind: "ad-exposed-sales-movement", changeRate });
        }
      }
      flags.push(
        ...overlappingReliabilityWindowFlags(
          row.weekStart,
          row.productSlug,
          reliabilityWindows,
        ),
      );
      flagsByRow.set(row, flags);
      previous = row;
    }
  }

  return rows.map(
    (row: T): T & { reliabilityFlags: ReadonlyArray<ReliabilityFlag> } => ({
      ...row,
      reliabilityFlags: flagsByRow.get(row) ?? [],
    }),
  );
}

interface WeeklyReliabilityCandidate {
  weekStart: string;
  productSlug: string | null;
  adExposedSales: number;
}

function overlappingReliabilityWindowFlags(
  weekStart: string,
  productSlug: string | null,
  reliabilityWindows: ReadonlyArray<ReliabilityWindow>,
): Array<ReliabilityFlag> {
  const weekEnd: string = addDays(weekStart, 6);
  return reliabilityWindows.flatMap(
    (window: ReliabilityWindow): Array<ReliabilityFlag> =>
      (window.productSlug === null || window.productSlug === productSlug) &&
      window.startsOn <= weekEnd &&
      window.endsOn >= weekStart
        ? [
            {
              kind: "reliability-window",
              windowKind: window.kind,
              startsOn: window.startsOn,
              endsOn: window.endsOn,
            },
          ]
        : [],
  );
}

function adExposedSalesChangeRate(
  previousSales: number,
  currentSales: number,
): number | null {
  if (previousSales === 0) return null;
  return (currentSales - previousSales) / previousSales;
}

function isAdExposedSalesMovementAboveThreshold(
  previousSales: number,
  currentSales: number,
  threshold: number,
): boolean {
  if (previousSales === 0) return currentSales !== 0;
  return Math.abs((currentSales - previousSales) / previousSales) > threshold;
}

function addDays(isoDate: string, days: number): string {
  const date: Date = new Date(`${isoDate}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid ISO date: ${isoDate}`);
  }
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function baselineScopeLabel(productSlug: string | null): string {
  return productSlug === null ? "the account total" : `product ${productSlug}`;
}
