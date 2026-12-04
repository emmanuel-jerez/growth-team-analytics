export interface WeeklyAmcPurchaseFact {
  weekStart: string;
  productSlug: string | null;
  totalSales: number;
  totalPurchasers: number;
  adExposedSales: number;
  adExposedPurchasers: number;
}

export interface WeeklyOrganicCohort {
  organicSales: number;
  organicPurchasers: number;
}

export interface BaselinePeriod {
  periodStartsOn: string;
  periodEndsOn: string;
}

export interface WeeklyOrganicSalesBaseline extends BaselinePeriod {
  productSlug: string | null;
  weeklyOrganicSales: number;
}

export interface WeeklyOrganicLift {
  organicLift: number;
  organicLiftPercent: number | null;
}

export interface WeeklyTiktokActivity {
  weekStart: string;
  paidSpend: number;
  organicPostCount: number;
  videoViews: number;
}

export type HaloLagWeeks = 0 | 1 | 2;

export interface ReliabilityWindow {
  kind: string;
  productSlug: string | null;
  startsOn: string;
  endsOn: string;
}

export interface AdExposedSalesMovementFlag {
  kind: "ad-exposed-sales-movement";
  changeRate: number | null;
}

export interface ReliabilityWindowOverlapFlag {
  kind: "reliability-window";
  windowKind: string;
  startsOn: string;
  endsOn: string;
}

export type ReliabilityFlag =
  AdExposedSalesMovementFlag | ReliabilityWindowOverlapFlag;

export interface WeeklyHaloRow extends WeeklyAmcPurchaseFact {
  organicSales: number;
  organicPurchasers: number;
  baselinePeriodStartsOn: string;
  baselinePeriodEndsOn: string;
  baselineWeeklyOrganicSales: number;
  organicLift: number;
  organicLiftPercent: number | null;
  activityWeekStart: string;
  tiktokActivity: WeeklyTiktokActivity | null;
  impliedHaloRoas: number | null;
  reliabilityFlags: ReadonlyArray<ReliabilityFlag>;
}

export interface BuildWeeklyHaloRowsOptions {
  baselinePeriod: BaselinePeriod;
  lagWeeks?: HaloLagWeeks;
  adExposedSalesMovementThreshold?: number;
}
