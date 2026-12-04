import { describe, expect, it } from "vitest";
import {
  buildFunnelTemperatureBreakdown,
  classifyFunnelTemperature,
} from "./attribution-funnel-temperature";
import type { FunnelAdGroupRow } from "./attribution-funnel.types";

function buildAdGroupRow(
  overrides: Partial<FunnelAdGroupRow>,
): FunnelAdGroupRow {
  return {
    date: "2026-05-01",
    canonicalAdGroupKey: "NECKCREAM_META_USA_20260203|TOF ENGLISH",
    adGroupName: "TOF ENGLISH",
    rawAdGroupNames: ["TOF English"],
    clickThroughs: 10,
    detailPageViews: 8,
    addToCarts: 3,
    purchases: 1,
    unitsSold: 1,
    revenueWithBrb: 100,
    adSpend: 25,
    impressions: 1000,
    adClicks: 20,
    epv: 10,
    roas: 4,
    ...overrides,
  };
}

describe("classifyFunnelTemperature", () => {
  it("classifies BOF-prefixed labels as Bottom Funnel", () => {
    expect(classifyFunnelTemperature("BOF_ENGLISH_CSC")).toBe("bottom");
    expect(classifyFunnelTemperature("bof english")).toBe("bottom");
  });

  it("classifies all non-BOF labels as Top Funnel", () => {
    expect(classifyFunnelTemperature("TOF_ENGLISH")).toBe("top");
    expect(classifyFunnelTemperature("MOF_ENGLISH")).toBe("top");
    expect(classifyFunnelTemperature("PROSPECT_ADVANTAGE")).toBe("top");
    expect(classifyFunnelTemperature("RETARGET_PURCHASERS")).toBe("top");
    expect(classifyFunnelTemperature("LEADGEN_USA")).toBe("top");
    expect(classifyFunnelTemperature("UGC_TEST")).toBe("top");
    expect(classifyFunnelTemperature("EXPERIMENTAL_LABEL")).toBe("top");
  });

  it("classifies whole-word INFLUENCER labels as Influencer before the BOF rule", () => {
    expect(
      classifyFunnelTemperature("TOF_ENGLISH_5 REASONS WHY_INFLUENCER"),
    ).toBe("influencer");
    expect(
      classifyFunnelTemperature("BOF_ENGLISH_CSC_INFLUENCER_20% OFF"),
    ).toBe("influencer");
    expect(classifyFunnelTemperature("BOF_ENGLISH_CSC_INFLUENCER")).toBe(
      "influencer",
    );
    expect(classifyFunnelTemperature("bof_english_csc_influencer")).toBe(
      "influencer",
    );
    expect(classifyFunnelTemperature("TOF ENGLISH INFLUENCER TEST")).toBe(
      "influencer",
    );
  });

  it("does not classify longer unrelated tokens as Influencer", () => {
    expect(classifyFunnelTemperature("TOF_ENGLISH_INFLUENCERS")).toBe("top");
    expect(classifyFunnelTemperature("BOF_ENGLISH_INFLUENCERS_CSC")).toBe(
      "bottom",
    );
    expect(classifyFunnelTemperature("TOF_ENGLISH_INFLUENCERX")).toBe("top");
  });
});

describe("buildFunnelTemperatureBreakdown", () => {
  it("keeps Top Funnel, Bottom Funnel, and Influencer visible when no rows exist", () => {
    expect(buildFunnelTemperatureBreakdown(new Map())).toEqual([
      {
        id: "top",
        label: "Top Funnel",
        clickThroughs: 0,
        detailPageViews: 0,
        addToCarts: 0,
        purchases: 0,
        unitsSold: 0,
        revenueWithBrb: 0,
        adSpend: null,
        impressions: null,
        adClicks: null,
        epv: null,
        roas: null,
      },
      {
        id: "bottom",
        label: "Bottom Funnel",
        clickThroughs: 0,
        detailPageViews: 0,
        addToCarts: 0,
        purchases: 0,
        unitsSold: 0,
        revenueWithBrb: 0,
        adSpend: null,
        impressions: null,
        adClicks: null,
        epv: null,
        roas: null,
      },
      {
        id: "influencer",
        label: "Influencer",
        clickThroughs: 0,
        detailPageViews: 0,
        addToCarts: 0,
        purchases: 0,
        unitsSold: 0,
        revenueWithBrb: 0,
        adSpend: null,
        impressions: null,
        adClicks: null,
        epv: null,
        roas: null,
      },
    ]);
  });

  it("aggregates metrics by temperature while counting spend once per date and canonical ad group", () => {
    const rowsByTable: Map<string, ReadonlyArray<FunnelAdGroupRow>> = new Map([
      [
        "meta-usa-neck",
        [
          buildAdGroupRow({
            canonicalAdGroupKey: "NECKCREAM_META_USA_20260203|TOF ENGLISH",
            adGroupName: "TOF ENGLISH",
            revenueWithBrb: 100,
            adSpend: 25,
          }),
          buildAdGroupRow({
            canonicalAdGroupKey: "NECKCREAM_META_USA_20260203|BOF ENGLISH",
            adGroupName: "BOF ENGLISH",
            clickThroughs: 4,
            detailPageViews: 3,
            addToCarts: 2,
            purchases: 1,
            unitsSold: 1,
            revenueWithBrb: 80,
            adSpend: 20,
            impressions: 500,
            adClicks: 10,
          }),
        ],
      ],
      [
        "meta-usa-belly",
        [
          buildAdGroupRow({
            canonicalAdGroupKey: "NECKCREAM_META_USA_20260203|TOF ENGLISH",
            adGroupName: "TOF ENGLISH",
            revenueWithBrb: 40,
            adSpend: 25,
          }),
        ],
      ],
    ]);

    expect(buildFunnelTemperatureBreakdown(rowsByTable)).toEqual([
      {
        id: "top",
        label: "Top Funnel",
        clickThroughs: 20,
        detailPageViews: 16,
        addToCarts: 6,
        purchases: 2,
        unitsSold: 2,
        revenueWithBrb: 140,
        adSpend: 25,
        impressions: 1000,
        adClicks: 20,
        epv: 7,
        roas: 5.6,
      },
      {
        id: "bottom",
        label: "Bottom Funnel",
        clickThroughs: 4,
        detailPageViews: 3,
        addToCarts: 2,
        purchases: 1,
        unitsSold: 1,
        revenueWithBrb: 80,
        adSpend: 20,
        impressions: 500,
        adClicks: 10,
        epv: 20,
        roas: 4,
      },
      {
        id: "influencer",
        label: "Influencer",
        clickThroughs: 0,
        detailPageViews: 0,
        addToCarts: 0,
        purchases: 0,
        unitsSold: 0,
        revenueWithBrb: 0,
        adSpend: null,
        impressions: null,
        adClicks: null,
        epv: null,
        roas: null,
      },
    ]);
  });

  it("keeps TOF and BOF influencer ad groups out of the temperature rollups while counting their spend once", () => {
    const tofInfluencerRow = buildAdGroupRow({
      canonicalAdGroupKey:
        "NECKCREAM_META_USA_20260203|TOF_ENGLISH_5 REASONS WHY_INFLUENCER",
      adGroupName: "TOF_ENGLISH_5 REASONS WHY_INFLUENCER",
      clickThroughs: 6,
      detailPageViews: 5,
      addToCarts: 2,
      purchases: 1,
      unitsSold: 1,
      revenueWithBrb: 60,
      adSpend: 30,
      impressions: 600,
      adClicks: 12,
    });
    const rowsByTable: Map<string, ReadonlyArray<FunnelAdGroupRow>> = new Map([
      [
        "meta-usa-neck",
        [
          tofInfluencerRow,
          buildAdGroupRow({
            canonicalAdGroupKey:
              "NECKCREAM_META_USA_20260203|BOF_ENGLISH_CSC_INFLUENCER_20% OFF",
            adGroupName: "BOF_ENGLISH_CSC_INFLUENCER_20% OFF",
            clickThroughs: 4,
            detailPageViews: 3,
            addToCarts: 2,
            purchases: 1,
            unitsSold: 1,
            revenueWithBrb: 40,
            adSpend: 10,
            impressions: 400,
            adClicks: 8,
          }),
          buildAdGroupRow({
            canonicalAdGroupKey: "NECKCREAM_META_USA_20260203|BOF_ENGLISH_CSC",
            adGroupName: "BOF_ENGLISH_CSC",
            clickThroughs: 2,
            detailPageViews: 2,
            addToCarts: 1,
            purchases: 1,
            unitsSold: 1,
            revenueWithBrb: 20,
            adSpend: 5,
            impressions: 200,
            adClicks: 4,
          }),
        ],
      ],
      // The same influencer canonical key repeated in a second table must
      // add its funnel metrics but not double-count spend.
      ["meta-usa-belly", [tofInfluencerRow]],
    ]);

    const [top, bottom, influencer] =
      buildFunnelTemperatureBreakdown(rowsByTable);

    expect(top).toEqual(
      expect.objectContaining({
        id: "top",
        clickThroughs: 0,
        revenueWithBrb: 0,
        adSpend: null,
      }),
    );
    expect(bottom).toEqual(
      expect.objectContaining({
        id: "bottom",
        clickThroughs: 2,
        revenueWithBrb: 20,
        adSpend: 5,
      }),
    );
    expect(influencer).toEqual(
      expect.objectContaining({
        id: "influencer",
        label: "Influencer",
        clickThroughs: 16,
        detailPageViews: 13,
        addToCarts: 6,
        purchases: 3,
        unitsSold: 3,
        revenueWithBrb: 160,
        adSpend: 40,
        impressions: 1000,
        adClicks: 20,
      }),
    );
  });

  it("keeps spend-only rows in temperature buckets with zero revenue", () => {
    const rowsByTable: Map<string, ReadonlyArray<FunnelAdGroupRow>> = new Map([
      [
        "meta-usa-neck",
        [
          buildAdGroupRow({
            canonicalAdGroupKey: "NECKCREAM_META_USA_20260203|BOF ENGLISH",
            adGroupName: "BOF ENGLISH",
            clickThroughs: 0,
            detailPageViews: 0,
            addToCarts: 0,
            purchases: 0,
            unitsSold: 0,
            revenueWithBrb: 0,
            adSpend: 40,
            impressions: 800,
            adClicks: 16,
            epv: null,
            roas: 0,
          }),
        ],
      ],
    ]);

    expect(buildFunnelTemperatureBreakdown(rowsByTable)[1]).toEqual({
      id: "bottom",
      label: "Bottom Funnel",
      clickThroughs: 0,
      detailPageViews: 0,
      addToCarts: 0,
      purchases: 0,
      unitsSold: 0,
      revenueWithBrb: 0,
      adSpend: 40,
      impressions: 800,
      adClicks: 16,
      epv: null,
      roas: 0,
    });
  });
});
