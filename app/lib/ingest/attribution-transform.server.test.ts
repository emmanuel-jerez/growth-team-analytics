import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { transformAttributionRows } from "./attribution-transform.server";
import type {
  AttributionPerformanceRow,
  AttributionReportEntry,
  TransformAttributionRowsResult,
} from "./attribution-transform.types";
import { CampaignNameParseError } from "./attribution-campaign-parser.server";

const FIXTURE_PATH: string = resolve(
  __dirname,
  "__fixtures__/attribution-performance-slim.json",
);

const entrySchema = z
  .object({
    date: z.string(),
    campaignId: z.string(),
    adGroupId: z.string(),
    publisher: z.string(),
    advertiserName: z.string().optional(),
    "Click-throughs": z.string(),
    attributedDetailPageViewsClicks14d: z.string(),
    attributedAddToCartClicks14d: z.string(),
    attributedPurchases14d: z.string(),
    unitsSold14d: z.string(),
    attributedSales14d: z.string(),
    totalAttributedSales14d: z.string(),
    brb_bonus_amount: z.string().nullable().optional(),
  })
  .passthrough();

const fixtureSchema = z.array(entrySchema);

function loadFixture(): AttributionReportEntry[] {
  const raw: unknown = JSON.parse(readFileSync(FIXTURE_PATH, "utf8"));
  return fixtureSchema.parse(raw);
}

describe("transformAttributionRows", () => {
  it("drops campaign names that don't match the structured grammar", () => {
    const entries: AttributionReportEntry[] = loadFixture();
    const result: TransformAttributionRowsResult =
      transformAttributionRows(entries);
    // Fixture has 9 rows: 6 structured (BELLYCREAM_META×3,
    // NECKCREAM_TIKTOK_INSTANT_EXPERIENCE×1, NECKCREAM_TIKTOK×1,
    // ARMCREAM_META×1) + 3 unstructured (EYEGEL_PR — Q2; Applovin +
    // "12/22 Neck Cream Campaign" — Q4).
    expect(result.droppedUnstructured).toBe(3);
    expect(result.rows).toHaveLength(6);
    const dropped: string[] = result.rows.map(
      (row: AttributionPerformanceRow): string => row.campaignId,
    );
    expect(dropped).not.toContain("EYEGEL_PR_USA_20260324");
    expect(dropped).not.toContain("Applovin");
    expect(dropped).not.toContain("12/22 Neck Cream Campaign");
  });

  it("converts the API YYYYMMDD date to ISO YYYY-MM-DD", () => {
    const result: TransformAttributionRowsResult = transformAttributionRows([
      makeEntry({ date: "20260417" }),
    ]);
    const row: AttributionPerformanceRow | undefined = result.rows[0];
    expect(row?.date).toBe("2026-04-17");
  });

  it("parses string metrics into numeric counts and 2dp money strings", () => {
    const result: TransformAttributionRowsResult = transformAttributionRows([
      makeEntry({
        "Click-throughs": "1500",
        attributedDetailPageViewsClicks14d: "1464",
        attributedAddToCartClicks14d: "194",
        attributedPurchases14d: "1",
        unitsSold14d: "1",
        attributedSales14d: "39.99",
        totalAttributedSales14d: "39.99",
        brb_bonus_amount: "3.92",
      }),
    ]);
    const row: AttributionPerformanceRow | undefined = result.rows[0];
    expect(row).toMatchObject({
      clickThroughs: 1500,
      detailPageViews: 1464,
      addToCarts: 194,
      purchases: 1,
      unitsSold: 1,
      attributedSales: "39.99",
      totalAttributedSales: "39.99",
      brbBonusAmount: "3.92",
    });
  });

  it("clamps the floating-point BRB artifact to 2dp", () => {
    // The real API returns `"22.759999999999998"` for a $22.76 bonus —
    // Number.parseFloat + toFixed(2) is the documented clamp.
    const result: TransformAttributionRowsResult = transformAttributionRows([
      makeEntry({ brb_bonus_amount: "22.759999999999998" }),
    ]);
    expect(result.rows[0]?.brbBonusAmount).toBe("22.76");
  });

  it("treats a missing brb_bonus_amount as null (not zero)", () => {
    const entry: AttributionReportEntry = makeEntry({});
    delete entry.brb_bonus_amount;
    const result: TransformAttributionRowsResult = transformAttributionRows([
      entry,
    ]);
    expect(result.rows[0]?.brbBonusAmount).toBeNull();
  });

  it("denormalizes campaignId/adGroupId into the *Name columns", () => {
    // Per spike: the API returns the human-readable name in the *Id
    // slots, so the denormalized name columns mirror them — no separate
    // name-resolution lookup is needed.
    const result: TransformAttributionRowsResult = transformAttributionRows([
      makeEntry({
        campaignId: "BELLYCREAM_META_USA_20260203",
        adGroupId: "TOF_SPANISH_7 REASONS WHY",
      }),
    ]);
    const row: AttributionPerformanceRow | undefined = result.rows[0];
    expect(row?.campaignName).toBe("BELLYCREAM_META_USA_20260203");
    expect(row?.adGroupName).toBe("TOF_SPANISH_7 REASONS WHY");
  });

  it("adds canonical ad-group identity while preserving the raw source name", () => {
    const result: TransformAttributionRowsResult = transformAttributionRows([
      makeEntry({
        campaignId: "NECKCREAM_META_USA_20260203",
        adGroupId: "BOF_ENGLISH_CSC_NCBE1002",
      }),
    ]);

    const row: AttributionPerformanceRow | undefined = result.rows[0];
    expect(row?.adGroupName).toBe("BOF_ENGLISH_CSC_NCBE1002");
    expect(row?.canonicalAdGroupName).toBe("BOF_ENGLISH_CSC");
    expect(row?.canonicalAdGroupKey).toBe(
      "NECKCREAM_META_USA_20260203|BOF_ENGLISH_CSC",
    );
  });

  it("deduplicates renamed ad groups by date, canonical key, and publisher", () => {
    const result: TransformAttributionRowsResult = transformAttributionRows([
      makeEntry({
        campaignId: "NECKCREAM_META_USA_20260203",
        adGroupId: "BOF_ENGLISH_CSC_NCBE1002",
        publisher: "Meta",
        "Click-throughs": "10",
        attributedDetailPageViewsClicks14d: "6",
        attributedAddToCartClicks14d: "2",
        attributedPurchases14d: "1",
        unitsSold14d: "1",
        attributedSales14d: "100.25",
        totalAttributedSales14d: "101.25",
        brb_bonus_amount: "2.50",
      }),
      makeEntry({
        campaignId: "NECKCREAM_META_USA_20260203",
        adGroupId: "BOF_ENGLISH_CSC_1002",
        publisher: "Meta",
        "Click-throughs": "5",
        attributedDetailPageViewsClicks14d: "4",
        attributedAddToCartClicks14d: "1",
        attributedPurchases14d: "1",
        unitsSold14d: "2",
        attributedSales14d: "20.75",
        totalAttributedSales14d: "21.75",
        brb_bonus_amount: "1.25",
      }),
    ]);

    expect(result.rows).toHaveLength(1);
    const row: AttributionPerformanceRow | undefined = result.rows[0];
    if (row === undefined) throw new Error("expected one transformed row");
    expect(row.adGroupName).toBe("BOF_ENGLISH_CSC_1002");
    expect(row.canonicalAdGroupName).toBe("BOF_ENGLISH_CSC");
    expect(row.canonicalAdGroupKey).toBe(
      "NECKCREAM_META_USA_20260203|BOF_ENGLISH_CSC",
    );
    expect(row.clickThroughs).toBe(15);
    expect(row.detailPageViews).toBe(10);
    expect(row.addToCarts).toBe(3);
    expect(row.purchases).toBe(2);
    expect(row.unitsSold).toBe(3);
    expect(row.attributedSales).toBe("121.00");
    expect(row.totalAttributedSales).toBe("123.00");
    expect(row.brbBonusAmount).toBe("3.75");
  });

  it("derives productSlug, channelSlug, platform, country from the parser", () => {
    const result: TransformAttributionRowsResult = transformAttributionRows([
      makeEntry({
        campaignId: "NECKCREAM_TIKTOK_INSTANT_EXPERIENCE_USA_20260220",
      }),
      makeEntry({ campaignId: "SCULPTINGDUO_META_USA_20260415" }),
    ]);
    const byCampaign: Record<string, AttributionPerformanceRow> =
      Object.fromEntries(
        result.rows.map(
          (
            r: AttributionPerformanceRow,
          ): [string, AttributionPerformanceRow] => [r.campaignId, r],
        ),
      );
    expect(
      byCampaign["NECKCREAM_TIKTOK_INSTANT_EXPERIENCE_USA_20260220"],
    ).toMatchObject({
      productSlug: "neck_cream",
      channelSlug: "tiktok",
      platform: "TIKTOK",
      country: "USA",
    });
    expect(byCampaign["SCULPTINGDUO_META_USA_20260415"]).toMatchObject({
      productSlug: "sculpting_duo",
      channelSlug: "meta",
      platform: "META",
      country: "USA",
    });
  });

  it("propagates publisher unchanged (including the 'About' default)", () => {
    // Per spike: don't infer channel from publisher; just store it as
    // a debug column. Surfaces include 'About', 'Instagram', 'Meta',
    // 'TikTok', 'AdRoll', 'ADTV', 'Klaviyo', null, etc.
    const result: TransformAttributionRowsResult = transformAttributionRows([
      makeEntry({ date: "20260417", publisher: "About" }),
      makeEntry({ date: "20260418", publisher: "ADTV" }),
    ]);
    expect(
      result.rows.map((r: AttributionPerformanceRow) => r.publisher),
    ).toEqual(["About", "ADTV"]);
  });

  it("sorts rows by (date, canonicalAdGroupKey, publisher)", () => {
    const result: TransformAttributionRowsResult = transformAttributionRows([
      makeEntry({ date: "20260418", adGroupId: "B" }),
      makeEntry({ date: "20260417", adGroupId: "B" }),
      makeEntry({ date: "20260417", adGroupId: "A" }),
    ]);
    expect(
      result.rows.map(
        (r: AttributionPerformanceRow) => `${r.date}|${r.adGroupId}`,
      ),
    ).toEqual(["2026-04-17|A", "2026-04-17|B", "2026-04-18|B"]);
  });

  it("throws on a structured name with an unknown product token", () => {
    // Loud-fail contract: the parser throws, the transform lets it
    // propagate. The orchestrator turns this into a failed
    // `ingest_runs` row rather than silently misrouting revenue.
    expect(() =>
      transformAttributionRows([
        makeEntry({ campaignId: "MYSTERYSKU_META_USA_20260203" }),
      ]),
    ).toThrow(CampaignNameParseError);
  });

  it("drops retired Body Conf Bundle rows without disabling unknown-SKU failures", () => {
    const result: TransformAttributionRowsResult = transformAttributionRows([
      makeEntry({ campaignId: "BODYCONFBUNDLE_META_USA_20260203" }),
      makeEntry({ campaignId: "BODYCONFBUNDLE__META_USA_20260415" }),
      makeEntry({ campaignId: "SCULPTINGDUO_META_USA_20260415" }),
    ]);

    expect(result.droppedUnstructured).toBe(2);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.campaignId).toBe("SCULPTINGDUO_META_USA_20260415");
  });

  it("throws on a malformed YYYYMMDD date", () => {
    expect(() =>
      transformAttributionRows([makeEntry({ date: "2026-04-17" })]),
    ).toThrow(/malformed date/);
  });

  it("returns an empty result for an empty input", () => {
    const result: TransformAttributionRowsResult = transformAttributionRows([]);
    expect(result).toEqual({ rows: [], droppedUnstructured: 0 });
  });
});

function makeEntry(
  overrides: Partial<AttributionReportEntry>,
): AttributionReportEntry {
  return {
    date: "20260417",
    campaignId: "BELLYCREAM_META_USA_20260203",
    adGroupId: "TOF_SPANISH_7 REASONS WHY",
    publisher: "About",
    advertiserName: "Beauty Co.",
    "Click-throughs": "0",
    attributedDetailPageViewsClicks14d: "0",
    attributedAddToCartClicks14d: "0",
    attributedPurchases14d: "0",
    unitsSold14d: "0",
    attributedSales14d: "0",
    totalAttributedSales14d: "0",
    brb_bonus_amount: "0",
    ...overrides,
  };
}
