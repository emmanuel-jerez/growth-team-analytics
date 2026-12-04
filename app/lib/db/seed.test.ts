import { describe, expect, it } from "vitest";
import { PRODUCT_EXTERNAL_ID_ROWS, PRODUCT_ROWS } from "./product-seeds";
import { SALES_CHANNEL_ROWS } from "./sales-channel-seeds";
import { DESTINATION_URL_MAPPING_ROWS } from "./seed-data";
import { META_AD_GROUP_URL_MAPPING_ROWS } from "./meta-ad-group-url-mapping-seeds";

describe("product seeds", () => {
  it("includes Confidence Kit as its own product bucket", () => {
    expect(PRODUCT_ROWS).toContainEqual({
      slug: "confidence_kit",
      displayName: "Confidence Kit",
    });
  });

  it("includes Repeat Customers as its own Attribution bucket", () => {
    expect(PRODUCT_ROWS).toContainEqual({
      slug: "repeat_customers",
      displayName: "Repeat Customers",
    });
  });

  it("includes Anti-Wrinkle Cream as its own product bucket", () => {
    expect(PRODUCT_ROWS).toContainEqual({
      slug: "antiwrinkle_cream",
      displayName: "Anti-Wrinkle Cream",
    });
  });

  it("maps the Confidence Kit child ASIN to the product bucket", () => {
    expect(PRODUCT_EXTERNAL_ID_ROWS).toContainEqual({
      source: "amazon_child_asin",
      externalId: "B0FPRNTTCM",
      productSlug: "confidence_kit",
    });
  });
});

describe("sales channel seeds", () => {
  it("includes Amazon for daily unit sales writes", () => {
    expect(SALES_CHANNEL_ROWS).toContainEqual({
      slug: "amazon",
      displayName: "Amazon",
    });
  });
});

describe("META_AD_GROUP_URL_MAPPING_ROWS", () => {
  it("keeps each Meta URL effective date mapped to one canonical Attribution ad-group key", () => {
    const keysByChannelUrl: Map<string, Set<string>> = new Map();

    for (const row of META_AD_GROUP_URL_MAPPING_ROWS) {
      const channelUrlKey: string = `${row.channelSlug}|${row.destinationUrl}|${row.effectiveFrom}`;
      const canonicalKeys: Set<string> =
        keysByChannelUrl.get(channelUrlKey) ?? new Set<string>();
      canonicalKeys.add(row.canonicalAdGroupKey);
      keysByChannelUrl.set(channelUrlKey, canonicalKeys);
    }

    const conflicts: string[] = Array.from(keysByChannelUrl.entries())
      .filter(([, canonicalKeys]: [string, Set<string>]): boolean => {
        return canonicalKeys.size > 1;
      })
      .map(([channelUrlKey]: [string, Set<string>]): string => channelUrlKey);

    expect(conflicts).toEqual([]);
  });

  it("keeps product URL mappings in sync with Meta ad-group URL mappings", () => {
    const destinationUrls: Set<string> = new Set(
      DESTINATION_URL_MAPPING_ROWS.map((row): string => row.destinationUrl),
    );
    const missingDestinationMappings: string[] =
      META_AD_GROUP_URL_MAPPING_ROWS.map((row): string => row.destinationUrl)
        .filter((destinationUrl: string): boolean => {
          return !destinationUrls.has(destinationUrl);
        })
        .sort();

    expect(missingDestinationMappings).toEqual([]);
    expect(destinationUrls.has("https://amazon.beautyco.example/ac10")).toBe(true);
    expect(destinationUrls.has("https://amazon.beautyco.example/nc10-spanish")).toBe(
      true,
    );
    expect(
      destinationUrls.has(
        "https://amazon.beautyco.example/nc41-spanish-neck-cream-amazon",
      ),
    ).toBe(true);
    expect(
      destinationUrls.has("https://amazon.beautyco.example/nc10-returning-cx"),
    ).toBe(true);
    expect(
      destinationUrls.has("https://amazon.beautyco.example/nc10-gifs-3-reasons"),
    ).toBe(true);
    expect(
      destinationUrls.has("https://amazon.beautyco.example/nc10-5-reasons"),
    ).toBe(true);
  });

  it("keeps the current Belly Cream 20% off URL ID on bc41-amazon", () => {
    const row = META_AD_GROUP_URL_MAPPING_ROWS.find(
      (mapping): boolean =>
        mapping.destinationUrl === "https://amazon.beautyco.example/bc41-amazon",
    );

    expect(row?.productSlug).toBe("belly_cream");
    expect(row?.countryCode).toBe("USA");
    expect(row?.uniqueUrlId).toBe("BCBE2009");
  });

  it("maps June 2026 Eye Gel URLs to the current Attribution buckets", () => {
    const eg10Rows = findMetaAdGroupRows("https://amazon.beautyco.example/eg10");
    const eg10FiveReasonsRows = findMetaAdGroupRows(
      "https://amazon.beautyco.example/eg10-5-reasons",
    );
    const eg41Rows = findMetaAdGroupRows(
      "https://amazon.beautyco.example/eg41-amazon",
    );

    expect(eg10Rows).toContainEqual(
      expect.objectContaining({
        effectiveFrom: "2026-06-01",
        campaignName: "EYEGEL_META_USA_20260324",
        canonicalAdGroupKey:
          "EYEGEL_META_USA_20260324|TOF_ENGLISH_5 REASONS WHY",
        productSlug: "eye_gel",
        countryCode: "USA",
        uniqueUrlId: "EGTE4002",
      }),
    );
    expect(eg10FiveReasonsRows).toContainEqual(
      expect.objectContaining({
        effectiveFrom: "2026-06-01",
        campaignName: "EYEGEL_META_USA_20260324",
        canonicalAdGroupKey:
          "EYEGEL_META_USA_20260324|TOF_ENGLISH_5 REASONS WHY",
        productSlug: "eye_gel",
        countryCode: "USA",
        uniqueUrlId: "EGTE4002",
      }),
    );
    expect(eg41Rows).toContainEqual(
      expect.objectContaining({
        effectiveFrom: "2026-06-01",
        campaignName: "EYEGEL_META_USA_20260324",
        canonicalAdGroupKey: "EYEGEL_META_USA_20260324|BOF_ENGLISH_CSC",
        productSlug: "eye_gel",
        countryCode: "USA",
        uniqueUrlId: "EGBE4001",
      }),
    );
  });

  it("derives the new Eye Gel URL product mapping from ad-group mapping seeds", () => {
    expect(
      DESTINATION_URL_MAPPING_ROWS.find(
        (row): boolean =>
          row.destinationUrl === "https://amazon.beautyco.example/eg10-5-reasons",
      ),
    ).toEqual(
      expect.objectContaining({
        channelSlug: "meta",
        countryCode: "USA",
        productSlug: "eye_gel",
      }),
    );
  });

  it("maps the eight Amazon ADVT influencer URLs to their confirmed Attribution identities", () => {
    for (const expected of INFLUENCER_AD_GROUP_MAPPING_EXPECTATIONS) {
      const rows = findMetaAdGroupRows(expected.destinationUrl);

      expect(rows).toHaveLength(1);
      expect(rows[0]).toEqual(
        expect.objectContaining({
          channelSlug: "meta",
          countryCode: "USA",
          effectiveFrom: expected.effectiveFrom,
          campaignName: expected.campaignName,
          adGroupName: expected.adGroupName,
          canonicalAdGroupKey: expected.canonicalAdGroupKey,
          productSlug: expected.productSlug,
          uniqueUrlId: expected.uniqueUrlId,
        }),
      );
      expect(rows[0]?.label).toContain("Influencer");
    }
  });

  it("derives each influencer URL product mapping exactly once for the correct product", () => {
    for (const expected of INFLUENCER_AD_GROUP_MAPPING_EXPECTATIONS) {
      const productRows = DESTINATION_URL_MAPPING_ROWS.filter(
        (row): boolean => row.destinationUrl === expected.destinationUrl,
      );

      expect(productRows).toHaveLength(1);
      expect(productRows[0]).toEqual(
        expect.objectContaining({
          channelSlug: "meta",
          countryCode: "USA",
          productSlug: expected.productSlug,
        }),
      );
    }
  });
});

interface InfluencerAdGroupMappingExpectation {
  destinationUrl: string;
  effectiveFrom: string;
  campaignName: string;
  adGroupName: string;
  canonicalAdGroupKey: string;
  productSlug: string;
  uniqueUrlId: string;
}

const INFLUENCER_AD_GROUP_MAPPING_EXPECTATIONS: ReadonlyArray<InfluencerAdGroupMappingExpectation> =
  [
    {
      destinationUrl: "https://amazon.beautyco.example/nc10-influencer",
      effectiveFrom: "2026-07-24",
      campaignName: "NECKCREAM_META_USA_20260203",
      adGroupName: "TOF_ENGLISH_5 REASONS WHY_INFLUENCER_NCTE1023",
      canonicalAdGroupKey:
        "NECKCREAM_META_USA_20260203|TOF_ENGLISH_5 REASONS WHY_INFLUENCER",
      productSlug: "neck_cream",
      uniqueUrlId: "NCTE1023",
    },
    {
      destinationUrl:
        "https://amazon.beautyco.example/nc41-influencer-neck-cream-amazon",
      effectiveFrom: "2026-07-24",
      campaignName: "NECKCREAM_META_USA_20260203",
      adGroupName: "BOF_ENGLISH_CSC_INFLUENCER_20% OFF_NCBE1025",
      canonicalAdGroupKey:
        "NECKCREAM_META_USA_20260203|BOF_ENGLISH_CSC_INFLUENCER_20% OFF",
      productSlug: "neck_cream",
      uniqueUrlId: "NCBE1025",
    },
    {
      destinationUrl: "https://amazon.beautyco.example/ac10-influencer",
      effectiveFrom: "2026-07-23",
      campaignName: "ARMCREAM_META_USA_20260203",
      adGroupName: "TOF_ENGLISH_5 REASONS WHY_INFLUENCER_3009",
      canonicalAdGroupKey:
        "ARMCREAM_META_USA_20260203|TOF_ENGLISH_5 REASONS WHY_INFLUENCER",
      productSlug: "arm_cream",
      uniqueUrlId: "ACTE3009",
    },
    {
      destinationUrl:
        "https://amazon.beautyco.example/ac41-arm-cream-amazon-influencer",
      effectiveFrom: "2026-07-23",
      campaignName: "ARMCREAM_META_USA_20260203",
      adGroupName: "BOF_ENGLISH_CSC_INFLUENCER_ACBE3010",
      canonicalAdGroupKey:
        "ARMCREAM_META_USA_20260203|BOF_ENGLISH_CSC_INFLUENCER",
      productSlug: "arm_cream",
      uniqueUrlId: "ACBE3010",
    },
    {
      destinationUrl: "https://amazon.beautyco.example/bc-generic-amz-influencer",
      effectiveFrom: "2026-07-23",
      campaignName: "BELLYCREAM_META_USA_20260203",
      adGroupName: "TOF_ENGLISH_7 REASONS WHY_INFLUENCER_BCTE2013",
      canonicalAdGroupKey:
        "BELLYCREAM_META_USA_20260203|TOF_ENGLISH_7 REASONS WHY_INFLUENCER",
      productSlug: "belly_cream",
      uniqueUrlId: "BCTE2013",
    },
    {
      destinationUrl:
        "https://amazon.beautyco.example/bc41-belly-cream-amazon-influencer",
      effectiveFrom: "2026-07-23",
      campaignName: "BELLYCREAM_META_USA_20260203",
      adGroupName: "BOF_ENGLISH_CSC_INFLUENCER_BCBE2014",
      canonicalAdGroupKey:
        "BELLYCREAM_META_USA_20260203|BOF_ENGLISH_CSC_INFLUENCER",
      productSlug: "belly_cream",
      uniqueUrlId: "BCBE2014",
    },
    {
      destinationUrl: "https://amazon.beautyco.example/eg10-5-reasons-influencer",
      effectiveFrom: "2026-07-27",
      campaignName: "EYEGEL_META_USA_20260324",
      adGroupName: "TOF_ENGLISH_5 REASONS WHY_INFLUENCER_EGTE4010",
      canonicalAdGroupKey:
        "EYEGEL_META_USA_20260324|TOF_ENGLISH_5 REASONS WHY_INFLUENCER",
      productSlug: "eye_gel",
      uniqueUrlId: "EGTE4010",
    },
    {
      destinationUrl:
        "https://amazon.beautyco.example/eg41-eye-gel-amazon-influencer",
      effectiveFrom: "2026-07-27",
      campaignName: "EYEGEL_META_USA_20260324",
      adGroupName: "BOF_ENGLISH_CSC_INFLUENCER_20% OFF_EGTE4011",
      canonicalAdGroupKey:
        "EYEGEL_META_USA_20260324|BOF_ENGLISH_CSC_INFLUENCER_20% OFF",
      productSlug: "eye_gel",
      uniqueUrlId: "EGTE4011",
    },
  ];

function findMetaAdGroupRows(
  destinationUrl: string,
): typeof META_AD_GROUP_URL_MAPPING_ROWS {
  return META_AD_GROUP_URL_MAPPING_ROWS.filter(
    (row): boolean => row.destinationUrl === destinationUrl,
  );
}
