import { describe, expect, it, vi } from "vitest";
import type {
  FunnelAdGroupQueryRow,
  FunnelAdGroupSpendQueryRow,
} from "./attribution-funnel-adgroups.server";
import type { FunnelAdGroupRow } from "./attribution-funnel.types";

vi.mock("~/lib/db", () => ({ db: {} }));
vi.mock("~/lib/db/schema", () => ({
  dailyAdGroupPerformance: {},
  dailyAttributionRevenue: {},
}));

const { buildFunnelAdGroups } =
  await import("./attribution-funnel-adgroups.server");

function buildRow(
  overrides: Partial<FunnelAdGroupQueryRow>,
): FunnelAdGroupQueryRow {
  return {
    date: "2026-05-01",
    campaignName: "NECKCREAM_META_USA_20260203",
    adGroupName: "TOF English",
    channelSlug: "meta",
    countryCode: "USA",
    productSlug: "neck_cream",
    canonicalAdGroupKey: "NECKCREAM_META_USA_20260203|TOF ENGLISH",
    clickThroughs: 10,
    detailPageViews: 8,
    addToCarts: 3,
    purchases: 1,
    unitsSold: 1,
    revenueWithBrb: "100.00",
    ...overrides,
  };
}

function buildSpendRow(
  overrides: Partial<FunnelAdGroupSpendQueryRow>,
): FunnelAdGroupSpendQueryRow {
  return {
    date: "2026-05-01",
    channelSlug: "meta",
    canonicalAdGroupKey: "NECKCREAM_META_USA_20260203|TOF ENGLISH",
    adSpend: "25.00",
    impressions: 1000,
    clicks: 20,
    ...overrides,
  };
}

function rowsFor(
  tableId: string,
  rows: ReadonlyArray<FunnelAdGroupQueryRow>,
): ReadonlyArray<FunnelAdGroupRow> {
  return buildFunnelAdGroups(rows).get(tableId) ?? [];
}

describe("buildFunnelAdGroups", () => {
  it("filters rows by stored channel and product slug", () => {
    const rows: ReadonlyArray<FunnelAdGroupRow> = rowsFor("meta-usa-neck", [
      buildRow({
        campaignName: "NECKCREAM_META_USA_20260203",
        channelSlug: "meta",
        productSlug: "neck_cream",
      }),
      buildRow({
        campaignName: "BELLYCREAM_META_USA_20260203",
        channelSlug: "meta",
        productSlug: "belly_cream",
      }),
      buildRow({
        campaignName: "NECKCREAM_TIKTOK_USA_20260226",
        channelSlug: "tiktok",
        productSlug: "neck_cream",
      }),
    ]);

    expect(rows).toHaveLength(1);
    const row: FunnelAdGroupRow | undefined = rows[0];
    expect(row).toBeDefined();
    if (row === undefined) return;
    expect(row.clickThroughs).toBe(10);
    expect(row.revenueWithBrb).toBe(100);
  });

  it("matches bundle table rows by any configured bundle product slug", () => {
    const rows: ReadonlyArray<FunnelAdGroupRow> = rowsFor("meta-usa-bundles", [
      buildRow({
        campaignName: "NECK2PACK_META_USA_20260203",
        productSlug: "neck_2_pack",
      }),
      buildRow({
        campaignName: "SCULPTINGDUO_META_USA_20260203",
        productSlug: "sculpting_duo",
      }),
      buildRow({
        campaignName: "BUTTCREAM_META_USA_20260203",
        productSlug: "butt_cream",
      }),
    ]);

    expect(rows).toHaveLength(1);
    const row: FunnelAdGroupRow | undefined = rows[0];
    expect(row).toBeDefined();
    if (row === undefined) return;
    expect(row.clickThroughs).toBe(20);
    expect(row.revenueWithBrb).toBe(200);
  });

  it("sums duplicate ad-group rows across publishers", () => {
    const rows: ReadonlyArray<FunnelAdGroupRow> =
      buildFunnelAdGroups(
        [
          buildRow({ clickThroughs: 10, revenueWithBrb: "100.00" }),
          buildRow({ clickThroughs: 5, revenueWithBrb: "50.00" }),
        ],
        [buildSpendRow({ adSpend: "25.00" })],
      ).get("meta-usa-neck") ?? [];

    expect(rows).toHaveLength(1);
    const row: FunnelAdGroupRow | undefined = rows[0];
    expect(row).toBeDefined();
    if (row === undefined) return;
    expect(row.clickThroughs).toBe(15);
    expect(row.detailPageViews).toBe(16);
    expect(row.addToCarts).toBe(6);
    expect(row.purchases).toBe(2);
    expect(row.unitsSold).toBe(2);
    expect(row.revenueWithBrb).toBe(150);
    expect(row.adSpend).toBe(25);
    expect(row.roas).toBe(6);
  });

  it("sums renamed ad-group rows by canonical key and exposes aliases", () => {
    const rows: ReadonlyArray<FunnelAdGroupRow> = rowsFor("meta-usa-neck", [
      buildRow({
        adGroupName: "BOF_ENGLISH_CSC_NCBE1002",
        canonicalAdGroupKey: "NECKCREAM_META_USA_20260203|BOF_ENGLISH_CSC",
        clickThroughs: 10,
        revenueWithBrb: "100.00",
      }),
      buildRow({
        adGroupName: "BOF_ENGLISH_CSC_1002",
        canonicalAdGroupKey: "NECKCREAM_META_USA_20260203|BOF_ENGLISH_CSC",
        clickThroughs: 5,
        revenueWithBrb: "50.00",
      }),
    ]);

    expect(rows).toHaveLength(1);
    const row: FunnelAdGroupRow | undefined = rows[0];
    expect(row).toBeDefined();
    if (row === undefined) return;
    expect(row.adGroupName).toBe("BOF_ENGLISH_CSC");
    expect(row.canonicalAdGroupKey).toBe(
      "NECKCREAM_META_USA_20260203|BOF_ENGLISH_CSC",
    );
    expect(row.rawAdGroupNames).toEqual([
      "BOF_ENGLISH_CSC_1002",
      "BOF_ENGLISH_CSC_NCBE1002",
    ]);
    expect(row.clickThroughs).toBe(15);
    expect(row.revenueWithBrb).toBe(150);
  });

  it("computes EPV from BRB-inclusive revenue and clicks", () => {
    const rows: ReadonlyArray<FunnelAdGroupRow> = rowsFor("meta-usa-neck", [
      buildRow({ clickThroughs: 4, revenueWithBrb: "10.00" }),
    ]);

    const row: FunnelAdGroupRow | undefined = rows[0];
    expect(row).toBeDefined();
    if (row === undefined) return;
    expect(row.epv).toBe(2.5);
  });

  it("merges Meta spend by date and canonical ad-group key", () => {
    const rows: ReadonlyArray<FunnelAdGroupRow> =
      buildFunnelAdGroups(
        [
          buildRow({
            date: "2026-05-01",
            revenueWithBrb: "100.00",
          }),
          buildRow({
            date: "2026-05-02",
            revenueWithBrb: "60.00",
          }),
        ],
        [
          buildSpendRow({
            date: "2026-05-01",
            adSpend: "25.00",
            impressions: 1000,
            clicks: 20,
          }),
        ],
      ).get("meta-usa-neck") ?? [];

    expect(rows).toHaveLength(2);
    const first: FunnelAdGroupRow | undefined = rows[0];
    const second: FunnelAdGroupRow | undefined = rows[1];
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    if (first === undefined || second === undefined) return;
    expect(first.adSpend).toBe(25);
    expect(first.impressions).toBe(1000);
    expect(first.adClicks).toBe(20);
    expect(first.roas).toBe(4);
    expect(second.adSpend).toBeNull();
    expect(second.roas).toBeNull();
  });

  it("marks Meta spend-only rows as unavailable for Attribution dimensions", () => {
    const rows: ReadonlyArray<FunnelAdGroupRow> =
      buildFunnelAdGroups(
        [],
        [
          buildSpendRow({
            canonicalAdGroupKey: "NECKCREAM_META_USA_20260203|BOF ENGLISH",
            adSpend: "40.00",
            impressions: 800,
            clicks: 16,
          }),
        ],
      ).get("meta-usa-neck") ?? [];

    expect(rows).toHaveLength(1);
    const row: FunnelAdGroupRow | undefined = rows[0];
    expect(row).toBeDefined();
    if (row === undefined) return;
    expect(row.adGroupName).toBe("BOF ENGLISH");
    expect(row.rawAdGroupNames).toEqual(["BOF ENGLISH"]);
    expect(row.hasAttributionData).toBe(false);
    expect(row.clickThroughs).toBe(0);
    expect(row.revenueWithBrb).toBe(0);
    expect(row.adSpend).toBe(40);
    expect(row.impressions).toBe(800);
    expect(row.adClicks).toBe(16);
    expect(row.epv).toBeNull();
    expect(row.roas).toBe(0);
  });

  it("includes legacy-delimited Meta spend rows without Attribution revenue", () => {
    const rows: ReadonlyArray<FunnelAdGroupRow> =
      buildFunnelAdGroups(
        [],
        [
          buildSpendRow({
            canonicalAdGroupKey: "NECKCREAM_META_USA_20260203::BOF ENGLISH",
            adSpend: "40.00",
          }),
        ],
      ).get("meta-usa-neck") ?? [];

    expect(rows).toHaveLength(1);
    const row: FunnelAdGroupRow | undefined = rows[0];
    expect(row).toBeDefined();
    if (row === undefined) return;
    expect(row.canonicalAdGroupKey).toBe(
      "NECKCREAM_META_USA_20260203::BOF ENGLISH",
    );
    expect(row.adGroupName).toBe("BOF ENGLISH");
    expect(row.revenueWithBrb).toBe(0);
    expect(row.adSpend).toBe(40);
    expect(row.roas).toBe(0);
  });

  it("skips spend-only rows with unsupported canonical key shapes", () => {
    const rows: ReadonlyArray<FunnelAdGroupRow> =
      buildFunnelAdGroups(
        [],
        [
          buildSpendRow({
            canonicalAdGroupKey: "UNSTRUCTURED KEY",
            adSpend: "40.00",
          }),
        ],
      ).get("meta-usa-neck") ?? [];

    expect(rows).toEqual([]);
  });

  it("skips spend-only rows with retired or unknown product campaign keys", () => {
    const rows: ReadonlyArray<FunnelAdGroupRow> =
      buildFunnelAdGroups(
        [],
        [
          buildSpendRow({
            canonicalAdGroupKey: "BODYCONFBUNDLE_META_USA_20260203|BOF ENGLISH",
            adSpend: "40.00",
          }),
          buildSpendRow({
            canonicalAdGroupKey: "FUTURECREAM_META_USA_20260203|BOF ENGLISH",
            adSpend: "40.00",
          }),
        ],
      ).get("meta-usa-neck") ?? [];

    expect(rows).toEqual([]);
  });

  it("sets EPV to null when clicks are zero", () => {
    const rows: ReadonlyArray<FunnelAdGroupRow> = rowsFor("meta-usa-neck", [
      buildRow({ clickThroughs: 0, revenueWithBrb: "10.00" }),
    ]);

    const row: FunnelAdGroupRow | undefined = rows[0];
    expect(row).toBeDefined();
    if (row === undefined) return;
    expect(row.epv).toBeNull();
  });

  it("filters by stored reporting dimensions instead of parsing campaign names", () => {
    const rows: ReadonlyArray<FunnelAdGroupQueryRow> = [
      buildRow({
        campaignName: "HANDCREAM_META_USA_20260203",
        productSlug: "neck_cream",
      }),
    ];

    expect(buildFunnelAdGroups(rows).get("meta-usa-neck")).toHaveLength(1);
  });

  it("filters retired product rows by stored reporting dimensions", () => {
    const rows: ReadonlyArray<FunnelAdGroupRow> = rowsFor("meta-usa-bundles", [
      buildRow({
        campaignName: "BODYCONFBUNDLE_META_USA_20260203",
        productSlug: "body_conf_bundle",
      }),
      buildRow({
        campaignName: "BODYCONFBUNDLE__META_USA_20260415",
        productSlug: "body_conf_bundle",
      }),
      buildRow({
        campaignName: "SCULPTINGDUO_META_USA_20260203",
        productSlug: "sculpting_duo",
      }),
    ]);

    expect(rows).toHaveLength(1);
    const row: FunnelAdGroupRow | undefined = rows[0];
    expect(row).toBeDefined();
    if (row === undefined) return;
    expect(row.revenueWithBrb).toBe(100);
  });

  it("returns rows only for the selected funnel table list", () => {
    const rows: Map<
      string,
      ReadonlyArray<FunnelAdGroupRow>
    > = buildFunnelAdGroups(
      [
        buildRow({ campaignName: "NECKCREAM_META_USA_20260203" }),
        buildRow({
          campaignName: "BELLYCREAM_META_USA_20260203",
          productSlug: "belly_cream",
        }),
      ],
      [],
      [
        {
          id: "meta-usa-belly",
          label: "Meta USA · Belly Cream",
          platform: "META",
          productSlugs: ["belly_cream"],
        },
      ],
    );

    expect(rows.get("meta-usa-neck")).toBeUndefined();
    expect(rows.get("meta-usa-belly")).toHaveLength(1);
  });
});
