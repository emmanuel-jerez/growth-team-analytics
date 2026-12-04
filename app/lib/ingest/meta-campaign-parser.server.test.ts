import { describe, expect, it } from "vitest";
import {
  CampaignNameParseError,
  parseMetaReportName,
} from "./meta-campaign-parser.server";
import type { ParsedMetaReportName } from "./meta-campaign-parser.types";

describe("parseMetaReportName", () => {
  it("parses the canonical 5-segment form", () => {
    const result: ParsedMetaReportName | null = parseMetaReportName(
      "Neck Cream - TOF - English - Meta - USA",
    );
    expect(result).toEqual({
      productDisplay: "Neck Cream",
      productSlug: "neck_cream",
      funnelStage: "TOF",
      language: "ENGLISH",
      channelSlug: "meta",
      countryCode: "USA",
      isInfluencer: false,
    });
  });

  it.each([
    ["Neck Cream", "neck_cream"],
    ["Belly Cream", "belly_cream"],
    ["Arm Cream", "arm_cream"],
    ["Eye Gel", "eye_gel"],
    ["Neck 2 Pack", "neck_2_pack"],
    ["Sculpting Duo", "sculpting_duo"],
    ["Butt Cream", "butt_cream"],
    ["Anti-Wrinkle Cream", "antiwrinkle_cream"],
    ["Confidence Kit", "confidence_kit"],
    ["Repeat Customers", "repeat_customers"],
  ])(
    "resolves product display %s → slug %s",
    (display: string, slug: string) => {
      const result: ParsedMetaReportName | null = parseMetaReportName(
        `${display} - TOF - English - Meta - USA`,
      );
      expect(result?.productSlug).toBe(slug);
      expect(result?.productDisplay).toBe(display);
    },
  );

  it("flags the ` Influencer campaign` suffix and strips it from country", () => {
    const result: ParsedMetaReportName | null = parseMetaReportName(
      "Neck Cream - TOF - English - Meta - USA Influencer campaign",
    );
    expect(result).toEqual({
      productDisplay: "Neck Cream",
      productSlug: "neck_cream",
      funnelStage: "TOF",
      language: "ENGLISH",
      channelSlug: "meta",
      countryCode: "USA",
      isInfluencer: true,
    });
  });

  it("normalizes Spanish + BOF passthrough", () => {
    const result: ParsedMetaReportName | null = parseMetaReportName(
      "Belly Cream - BOF - Spanish - Meta - USA",
    );
    expect(result?.funnelStage).toBe("BOF");
    expect(result?.language).toBe("SPANISH");
  });

  it.each<[string, "USA" | "CAN"]>([
    ["USA", "USA"],
    ["CA", "CAN"],
    ["Canada", "CAN"],
  ])(
    "normalizes country token %s → %s",
    (token: string, code: "USA" | "CAN") => {
      const result: ParsedMetaReportName | null = parseMetaReportName(
        `Neck Cream - TOF - English - Meta - ${token}`,
      );
      expect(result?.countryCode).toBe(code);
    },
  );

  it("is case-insensitive for product, channel, and country", () => {
    const result: ParsedMetaReportName | null = parseMetaReportName(
      "neck cream - TOF - English - meta - usa",
    );
    expect(result?.productSlug).toBe("neck_cream");
    expect(result?.channelSlug).toBe("meta");
    expect(result?.countryCode).toBe("USA");
  });

  it.each([
    [""],
    ["   "],
    ["Neck Cream"],
    ["Neck Cream - TOF - English - Meta"],
    ["Neck Cream - TOF - English - Meta - USA - extra"],
    ["INACTIVE - Lead Gen - Neck Cream - 25% Off - Meta"],
    ["12/22 Neck Cream Campaign"],
    ["Applovin"],
    [" -  - English - Meta - USA"],
  ])("drops non-conforming name %s", (raw: string) => {
    expect(parseMetaReportName(raw)).toBeNull();
  });

  it("drops names whose channel segment is not Meta", () => {
    expect(
      parseMetaReportName("Neck Cream - TOF - English - TikTok - USA"),
    ).toBeNull();
    expect(
      parseMetaReportName("Neck Cream - TOF - English - Google - USA"),
    ).toBeNull();
  });

  it("throws on an unknown product display token", () => {
    expect(() =>
      parseMetaReportName("Mystery Sku - TOF - English - Meta - USA"),
    ).toThrow(CampaignNameParseError);
  });

  it("throws on the removed Body Confidence Bundle display name", () => {
    expect(() =>
      parseMetaReportName(
        "Body Confidence Bundle - TOF - English - Meta - USA",
      ),
    ).toThrow(CampaignNameParseError);
  });

  it("throws on an unknown country token", () => {
    expect(() =>
      parseMetaReportName("Neck Cream - TOF - English - Meta - Mexico"),
    ).toThrow(CampaignNameParseError);
  });

  it("trims surrounding whitespace", () => {
    const result: ParsedMetaReportName | null = parseMetaReportName(
      "   Neck Cream - TOF - English - Meta - USA   ",
    );
    expect(result?.productSlug).toBe("neck_cream");
    expect(result?.countryCode).toBe("USA");
  });
});
