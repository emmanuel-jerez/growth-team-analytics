import { describe, expect, it } from "vitest";
import type { FunnelAdGroupRow } from "./attribution-funnel.types";
import {
  bundleAdGroupsByMonth,
  summarizeAdGroupMetrics,
} from "./attribution-funnel-adgroups-display";

function buildRow(overrides: Partial<FunnelAdGroupRow>): FunnelAdGroupRow {
  return {
    date: "2026-05-01",
    canonicalAdGroupKey: "NECKCREAM_META_USA_20260203|TOF ENGLISH",
    adGroupName: "TOF English",
    rawAdGroupNames: ["TOF English"],
    clickThroughs: 10,
    detailPageViews: 8,
    addToCarts: 3,
    purchases: 1,
    unitsSold: 1,
    revenueWithBrb: 100,
    adSpend: null,
    impressions: null,
    adClicks: null,
    epv: 10,
    roas: null,
    ...overrides,
  };
}

describe("bundleAdGroupsByMonth", () => {
  it("groups rows by ad group and sorts groups by month revenue", () => {
    const bundles = bundleAdGroupsByMonth([
      buildRow({
        canonicalAdGroupKey: "NECKCREAM_META_USA_20260203|LOW",
        adGroupName: "Low",
        revenueWithBrb: 50,
        clickThroughs: 5,
        epv: 10,
      }),
      buildRow({
        canonicalAdGroupKey: "NECKCREAM_META_USA_20260203|HIGH",
        adGroupName: "High",
        revenueWithBrb: 200,
        clickThroughs: 20,
        epv: 10,
      }),
      buildRow({
        canonicalAdGroupKey: "NECKCREAM_META_USA_20260203|HIGH",
        adGroupName: "High",
        date: "2026-05-02",
        revenueWithBrb: 100,
        clickThroughs: 10,
        epv: 10,
      }),
    ]);

    expect(bundles).toHaveLength(2);
    const first = bundles[0];
    const second = bundles[1];
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    if (first === undefined || second === undefined) return;
    expect(first.adGroupName).toBe("High");
    expect(first.canonicalAdGroupKey).toBe("NECKCREAM_META_USA_20260203|HIGH");
    expect(first.monthTotals.revenueWithBrb).toBe(300);
    expect(first.dailyRows).toHaveLength(2);
    expect(second.adGroupName).toBe("Low");
  });

  it("groups renamed rows by canonical key and keeps raw aliases", () => {
    const bundles = bundleAdGroupsByMonth([
      buildRow({
        canonicalAdGroupKey: "NECKCREAM_META_USA_20260203|BOF_ENGLISH_CSC",
        adGroupName: "BOF_ENGLISH_CSC",
        rawAdGroupNames: ["BOF_ENGLISH_CSC_NCBE1002"],
        revenueWithBrb: 100,
      }),
      buildRow({
        canonicalAdGroupKey: "NECKCREAM_META_USA_20260203|BOF_ENGLISH_CSC",
        adGroupName: "BOF_ENGLISH_CSC",
        rawAdGroupNames: ["BOF_ENGLISH_CSC_1002"],
        date: "2026-05-02",
        revenueWithBrb: 50,
      }),
    ]);

    expect(bundles).toHaveLength(1);
    const bundle = bundles[0];
    expect(bundle).toBeDefined();
    if (bundle === undefined) return;
    expect(bundle.adGroupName).toBe("BOF_ENGLISH_CSC");
    expect(bundle.rawAdGroupNames).toEqual([
      "BOF_ENGLISH_CSC_1002",
      "BOF_ENGLISH_CSC_NCBE1002",
    ]);
    expect(bundle.monthTotals.revenueWithBrb).toBe(150);
  });

  it("sorts daily rows by date within each ad group", () => {
    const bundles = bundleAdGroupsByMonth([
      buildRow({ date: "2026-05-03" }),
      buildRow({ date: "2026-05-01" }),
    ]);

    const bundle = bundles[0];
    expect(bundle).toBeDefined();
    if (bundle === undefined) return;
    expect(bundle.dailyRows[0]?.date).toBe("2026-05-01");
    expect(bundle.dailyRows[1]?.date).toBe("2026-05-03");
  });
});

describe("summarizeAdGroupMetrics", () => {
  it("returns null for an empty list", () => {
    expect(summarizeAdGroupMetrics([])).toBeNull();
  });

  it("sums metrics and recomputes EPV", () => {
    const totals = summarizeAdGroupMetrics([
      buildRow({ clickThroughs: 10, revenueWithBrb: 100, adSpend: 25 }),
      buildRow({ clickThroughs: 5, revenueWithBrb: 50, adSpend: 15 }),
    ]);

    expect(totals).not.toBeNull();
    if (totals === null) return;
    expect(totals.clickThroughs).toBe(15);
    expect(totals.revenueWithBrb).toBe(150);
    expect(totals.adSpend).toBe(40);
    expect(totals.epv).toBe(10);
    expect(totals.roas).toBe(3.75);
  });
});
