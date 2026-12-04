import type {
  BaselinePeriod,
  ReliabilityWindow,
  WeeklyAmcPurchaseFact,
  WeeklyOrganicSalesBaseline,
  WeeklyTiktokActivity,
} from "./tiktok-halo.types";

export const HALO_BASELINE_PERIOD: BaselinePeriod = {
  periodStartsOn: "2026-04-06",
  periodEndsOn: "2026-05-31",
};

export const HALO_BASELINE: WeeklyOrganicSalesBaseline = {
  ...HALO_BASELINE_PERIOD,
  productSlug: null,
  weeklyOrganicSales: 700,
};

export const HALO_PURCHASE_FACTS: ReadonlyArray<WeeklyAmcPurchaseFact> = [
  {
    weekStart: "2026-06-01",
    productSlug: null,
    totalSales: 900,
    totalPurchasers: 90,
    adExposedSales: 100,
    adExposedPurchasers: 10,
  },
  {
    weekStart: "2026-06-08",
    productSlug: null,
    totalSales: 1_000,
    totalPurchasers: 100,
    adExposedSales: 112,
    adExposedPurchasers: 12,
  },
  {
    weekStart: "2026-06-15",
    productSlug: null,
    totalSales: 900,
    totalPurchasers: 90,
    adExposedSales: 100,
    adExposedPurchasers: 10,
  },
];

export const HALO_TIKTOK_ACTIVITY: ReadonlyArray<WeeklyTiktokActivity> = [
  {
    weekStart: "2026-06-01",
    paidSpend: 50,
    organicPostCount: 2,
    videoViews: 1_000,
  },
  {
    weekStart: "2026-06-08",
    paidSpend: 100,
    organicPostCount: 3,
    videoViews: 2_000,
  },
];

export const HALO_RELIABILITY_WINDOWS: ReadonlyArray<ReliabilityWindow> = [
  {
    kind: "buy_box_loss",
    productSlug: null,
    startsOn: "2026-06-14",
    endsOn: "2026-06-20",
  },
];
