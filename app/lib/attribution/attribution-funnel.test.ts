import { describe, expect, it } from "vitest";
import {
  combineSlugs,
  dashboardFunnelTables,
  DASHBOARD_FUNNEL_TABLES,
  decodeAttributionLevel,
  FUNNEL_TABLES,
  isRemovedBodyConfBundleCampaign,
  isDashboardPlatformVisible,
  resolveDashboardFunnelTable,
  resolveFunnelTable,
  selectFunnelTables,
} from "./attribution-funnel";
import type { FunnelDayCell, FunnelTable } from "./attribution-funnel.types";

function buildCell(overrides: Partial<FunnelDayCell>): FunnelDayCell {
  return {
    clickThroughs: 0,
    revenueWithBrb: 0,
    adSpend: null,
    impressions: null,
    adClicks: null,
    ...overrides,
  };
}

describe("decodeAttributionLevel", () => {
  it("defaults to summary when the level param is missing", () => {
    expect(decodeAttributionLevel(null)).toBe("summary");
  });

  it("falls back to summary for invalid level params", () => {
    expect(decodeAttributionLevel("daily")).toBe("summary");
  });

  it("decodes the ad-group microlevel", () => {
    expect(decodeAttributionLevel("adgroups")).toBe("adgroups");
  });
});

describe("selectFunnelTables", () => {
  it("includes the Repeat Customers Attribution bucket in dashboard tables", () => {
    expect(FUNNEL_TABLES).toContainEqual({
      id: "meta-usa-repeat-customers",
      label: "Meta USA · Repeat Customers",
      platform: "META",
      productSlugs: ["repeat_customers"],
    });
  });

  it("returns only funnel tables selected by table chips", () => {
    const tables: ReadonlyArray<FunnelTable> = selectFunnelTables(
      new Set<string>([
        "meta-usa-neck",
        "usa-overall",
        "meta-usa-repeat-customers",
      ]),
    );

    expect(tables.map((table: FunnelTable) => table.id)).toEqual([
      "meta-usa-neck",
      "meta-usa-repeat-customers",
    ]);
  });
});

describe("resolveFunnelTable", () => {
  it("defaults to the first funnel table when the table param is missing", () => {
    expect(resolveFunnelTable(null).id).toBe("meta-usa-neck");
  });

  it("defaults to the first funnel table when the table param is invalid", () => {
    expect(resolveFunnelTable("usa-overall").id).toBe("meta-usa-neck");
  });

  it("resolves a valid funnel table id", () => {
    expect(resolveFunnelTable("tiktok-usa-eye-gel").id).toBe(
      "tiktok-usa-eye-gel",
    );
  });
});

describe("dashboard platform visibility", () => {
  it("hides TikTok tables and falls back from direct TikTok URLs", () => {
    expect(
      DASHBOARD_FUNNEL_TABLES.some(
        (table: FunnelTable): boolean => table.platform === "TIKTOK",
      ),
    ).toBe(false);
    expect(resolveDashboardFunnelTable("tiktok-usa-eye-gel").id).toBe(
      "meta-usa-neck",
    );
  });

  it("restores TikTok tables when the platform is activated", () => {
    const activePlatforms: ReadonlyArray<"META" | "TIKTOK"> = [
      "META",
      "TIKTOK",
    ];

    expect(isDashboardPlatformVisible("TIKTOK", activePlatforms)).toBe(true);
    expect(
      dashboardFunnelTables(activePlatforms).some(
        (table: FunnelTable): boolean => table.platform === "TIKTOK",
      ),
    ).toBe(true);
  });
});

describe("isRemovedBodyConfBundleCampaign", () => {
  it("matches legacy Body Conf Bundle campaign names", () => {
    expect(
      isRemovedBodyConfBundleCampaign("BODYCONFBUNDLE_META_USA_20260203"),
    ).toBe(true);
    expect(
      isRemovedBodyConfBundleCampaign("BODYCONFBUNDLE__META_USA_20260415"),
    ).toBe(true);
  });

  it("does not match active campaign names", () => {
    expect(
      isRemovedBodyConfBundleCampaign("SCULPTINGDUO_META_USA_20260203"),
    ).toBe(false);
  });
});

describe("combineSlugs", () => {
  it("sums attribution and ad-performance metrics for selected products", () => {
    const cell: FunnelDayCell | null = combineSlugs(
      new Map<string, FunnelDayCell>([
        [
          "neck_cream",
          buildCell({
            clickThroughs: 3,
            revenueWithBrb: 90,
            adSpend: 30,
            impressions: 3000,
            adClicks: 15,
          }),
        ],
        [
          "neck_2_pack",
          buildCell({
            clickThroughs: 2,
            revenueWithBrb: 60,
            adSpend: 20,
            impressions: 2000,
            adClicks: 10,
          }),
        ],
      ]),
      ["neck_cream", "neck_2_pack"],
    );

    expect(cell).toEqual({
      clickThroughs: 5,
      revenueWithBrb: 150,
      adSpend: 50,
      impressions: 5000,
      adClicks: 25,
    });
  });

  it("keeps missing ad-performance metrics nullable", () => {
    const cell: FunnelDayCell | null = combineSlugs(
      new Map<string, FunnelDayCell>([
        ["neck_cream", buildCell({ clickThroughs: 3, revenueWithBrb: 90 })],
      ]),
      ["neck_cream"],
    );

    expect(cell).toEqual({
      clickThroughs: 3,
      revenueWithBrb: 90,
      adSpend: null,
      impressions: null,
      adClicks: null,
    });
  });
});
