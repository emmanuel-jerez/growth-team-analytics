import { describe, expect, it } from "vitest";
import {
  annotateReliability,
  buildWeeklyHaloRows,
  calculateImpliedHaloRoas,
  compareOrganicSalesToBaseline,
  deriveOrganicCohort,
} from "./tiktok-halo";
import {
  HALO_BASELINE,
  HALO_BASELINE_PERIOD,
  HALO_PURCHASE_FACTS,
  HALO_RELIABILITY_WINDOWS,
  HALO_TIKTOK_ACTIVITY,
} from "./tiktok-halo.fixtures";

describe("deriveOrganicCohort", () => {
  it("subtracts the AMC ad-exposed cohort from total sales and purchasers", () => {
    const firstFact = HALO_PURCHASE_FACTS[0];
    if (firstFact === undefined) throw new Error("fixture is missing a row");

    expect(deriveOrganicCohort(firstFact)).toEqual({
      organicSales: 800,
      organicPurchasers: 80,
    });
  });
});

describe("weekly organic lift and implied halo ROAS", () => {
  it("calculates dollar and percent lift from the locked baseline", () => {
    expect(compareOrganicSalesToBaseline(800, HALO_BASELINE)).toEqual({
      organicLift: 100,
      organicLiftPercent: 100 / 700,
    });
  });

  it("does not invent ratios when the baseline or TikTok spend is zero", () => {
    expect(
      compareOrganicSalesToBaseline(800, {
        ...HALO_BASELINE_PERIOD,
        productSlug: null,
        weeklyOrganicSales: 0,
      }),
    ).toEqual({ organicLift: 800, organicLiftPercent: null });
    expect(calculateImpliedHaloRoas(100, 0)).toBeNull();
    expect(calculateImpliedHaloRoas(100, null)).toBeNull();
  });
});

describe("buildWeeklyHaloRows", () => {
  it("joins current-week, one-week, and two-week TikTok activity lags", () => {
    const currentWeekRows = buildWeeklyHaloRows(
      HALO_PURCHASE_FACTS,
      [HALO_BASELINE],
      HALO_TIKTOK_ACTIVITY,
      [],
      { baselinePeriod: HALO_BASELINE_PERIOD },
    );
    const oneWeekLagRows = buildWeeklyHaloRows(
      HALO_PURCHASE_FACTS,
      [HALO_BASELINE],
      HALO_TIKTOK_ACTIVITY,
      [],
      { baselinePeriod: HALO_BASELINE_PERIOD, lagWeeks: 1 },
    );
    const twoWeekLagRows = buildWeeklyHaloRows(
      HALO_PURCHASE_FACTS,
      [HALO_BASELINE],
      HALO_TIKTOK_ACTIVITY,
      [],
      { baselinePeriod: HALO_BASELINE_PERIOD, lagWeeks: 2 },
    );
    const currentWeek = currentWeekRows[1];
    const oneWeekLag = oneWeekLagRows[1];
    const twoWeekLag = twoWeekLagRows[1];
    if (
      currentWeek === undefined ||
      oneWeekLag === undefined ||
      twoWeekLag === undefined
    ) {
      throw new Error("fixture is missing a lag test row");
    }

    expect(currentWeek.activityWeekStart).toBe("2026-06-08");
    expect(currentWeek.tiktokActivity?.paidSpend).toBe(100);
    expect(oneWeekLag.activityWeekStart).toBe("2026-06-01");
    expect(oneWeekLag.tiktokActivity?.paidSpend).toBe(50);
    expect(twoWeekLag.activityWeekStart).toBe("2026-05-25");
    expect(twoWeekLag.tiktokActivity).toBeNull();
  });

  it("retains weeks and attaches both movement and overlapping-window flags", () => {
    const rows = buildWeeklyHaloRows(
      HALO_PURCHASE_FACTS,
      [HALO_BASELINE],
      HALO_TIKTOK_ACTIVITY,
      HALO_RELIABILITY_WINDOWS,
      { baselinePeriod: HALO_BASELINE_PERIOD },
    );
    const secondWeek = rows[1];
    const thirdWeek = rows[2];
    if (secondWeek === undefined || thirdWeek === undefined) {
      throw new Error("fixture is missing a reliability test row");
    }

    expect(rows).toHaveLength(3);
    expect(secondWeek.reliabilityFlags).toEqual([
      { kind: "ad-exposed-sales-movement", changeRate: 0.12 },
      {
        kind: "reliability-window",
        windowKind: "buy_box_loss",
        startsOn: "2026-06-14",
        endsOn: "2026-06-20",
      },
    ]);
    expect(thirdWeek.reliabilityFlags).toContainEqual({
      kind: "reliability-window",
      windowKind: "buy_box_loss",
      startsOn: "2026-06-14",
      endsOn: "2026-06-20",
    });
  });

  it("uses a distinct baseline for each account or product scope", () => {
    const rows = buildWeeklyHaloRows(
      [
        {
          weekStart: "2026-06-01",
          productSlug: null,
          totalSales: 1_000,
          totalPurchasers: 100,
          adExposedSales: 200,
          adExposedPurchasers: 20,
        },
        {
          weekStart: "2026-06-01",
          productSlug: "neck_cream",
          totalSales: 400,
          totalPurchasers: 40,
          adExposedSales: 100,
          adExposedPurchasers: 10,
        },
      ],
      [
        {
          ...HALO_BASELINE_PERIOD,
          productSlug: null,
          weeklyOrganicSales: 700,
        },
        {
          ...HALO_BASELINE_PERIOD,
          productSlug: "neck_cream",
          weeklyOrganicSales: 250,
        },
      ],
      HALO_TIKTOK_ACTIVITY,
      [],
      { baselinePeriod: HALO_BASELINE_PERIOD },
    );

    expect(rows.map((row) => row.organicLift)).toEqual([100, 50]);
    expect(() =>
      buildWeeklyHaloRows(
        [
          {
            weekStart: "2026-06-01",
            productSlug: "neck_cream",
            totalSales: 400,
            totalPurchasers: 40,
            adExposedSales: 100,
            adExposedPurchasers: 10,
          },
        ],
        [HALO_BASELINE],
        HALO_TIKTOK_ACTIVITY,
        [],
        { baselinePeriod: HALO_BASELINE_PERIOD },
      ),
    ).toThrow(/No weekly organic-sales baseline exists for product neck_cream/);
  });

  it("selects a requested baseline period when the same scope has history", () => {
    const laterPeriod = {
      periodStartsOn: "2026-06-01",
      periodEndsOn: "2026-06-28",
    };
    const baselineHistory = [
      HALO_BASELINE,
      {
        ...laterPeriod,
        productSlug: null,
        weeklyOrganicSales: 650,
      },
    ];
    const currentRows = buildWeeklyHaloRows(
      HALO_PURCHASE_FACTS,
      baselineHistory,
      HALO_TIKTOK_ACTIVITY,
      [],
      { baselinePeriod: HALO_BASELINE_PERIOD },
    );
    const laterRows = buildWeeklyHaloRows(
      HALO_PURCHASE_FACTS,
      baselineHistory,
      HALO_TIKTOK_ACTIVITY,
      [],
      { baselinePeriod: laterPeriod },
    );
    const currentRow = currentRows[0];
    const laterRow = laterRows[0];
    if (currentRow === undefined || laterRow === undefined) {
      throw new Error("fixture is missing a baseline history row");
    }

    expect(currentRow.baselineWeeklyOrganicSales).toBe(700);
    expect(laterRow.baselineWeeklyOrganicSales).toBe(650);
  });
});

describe("annotateReliability", () => {
  it("applies account-wide windows to every row and scoped windows only to their product", () => {
    const rows = annotateReliability(
      [
        {
          weekStart: "2026-06-01",
          productSlug: null,
          adExposedSales: 100,
        },
        {
          weekStart: "2026-06-01",
          productSlug: "neck_cream",
          adExposedSales: 100,
        },
        {
          weekStart: "2026-06-01",
          productSlug: "eye_gel",
          adExposedSales: 100,
        },
      ],
      [
        {
          kind: "buy_box_loss",
          productSlug: null,
          startsOn: "2026-06-01",
          endsOn: "2026-06-07",
        },
        {
          kind: "buy_box_loss",
          productSlug: "neck_cream",
          startsOn: "2026-06-01",
          endsOn: "2026-06-07",
        },
      ],
    );
    const accountRow = rows[0];
    const neckRow = rows[1];
    const eyeRow = rows[2];
    if (
      accountRow === undefined ||
      neckRow === undefined ||
      eyeRow === undefined
    ) {
      throw new Error("fixture is missing a reliability scope row");
    }

    expect(accountRow.reliabilityFlags).toHaveLength(1);
    expect(neckRow.reliabilityFlags).toHaveLength(2);
    expect(eyeRow.reliabilityFlags).toHaveLength(1);
  });

  it("does not flag an exactly threshold-sized movement or compare across gaps", () => {
    const rows = annotateReliability(
      [
        {
          weekStart: "2026-06-01",
          productSlug: "neck_cream",
          adExposedSales: 100,
        },
        {
          weekStart: "2026-06-08",
          productSlug: "neck_cream",
          adExposedSales: 110,
        },
        {
          weekStart: "2026-06-22",
          productSlug: "neck_cream",
          adExposedSales: 200,
        },
      ],
      [],
    );

    expect(rows.map((row) => row.reliabilityFlags)).toEqual([[], [], []]);
  });
});
