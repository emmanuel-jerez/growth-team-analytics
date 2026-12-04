import { describe, expect, it } from "vitest";
import {
  CampaignNameParseError,
  isRetiredAttributionCampaignName,
  parseAttributionCampaignName,
} from "./attribution-campaign-parser.server";
import type { ParsedAttributionCampaign } from "./attribution-campaign-parser.types";

describe("parseAttributionCampaignName", () => {
  it("parses the canonical 4-segment form", () => {
    const result: ParsedAttributionCampaign | null =
      parseAttributionCampaignName("BELLYCREAM_META_USA_20260203");
    expect(result).toEqual({
      productToken: "BELLYCREAM",
      productSlug: "belly_cream",
      platform: "META",
      variant: null,
      channelSlug: "meta",
      country: "USA",
      date: "2026-02-03",
    });
  });

  it("parses the Repeat Customers Attribution bucket", () => {
    const result: ParsedAttributionCampaign | null =
      parseAttributionCampaignName("REPEAT CUSTOMERS_META_USA_20260324");
    expect(result).toEqual({
      productToken: "REPEAT CUSTOMERS",
      productSlug: "repeat_customers",
      platform: "META",
      variant: null,
      channelSlug: "meta",
      country: "USA",
      date: "2026-03-24",
    });
  });

  it("parses the Anti-Wrinkle Cream Attribution campaign", () => {
    const result: ParsedAttributionCampaign | null =
      parseAttributionCampaignName("ANTIWRINKLECREAM_META_USA_20260203");
    expect(result).toEqual({
      productToken: "ANTIWRINKLECREAM",
      productSlug: "antiwrinkle_cream",
      platform: "META",
      variant: null,
      channelSlug: "meta",
      country: "USA",
      date: "2026-02-03",
    });
  });

  it("parses TikTok with a multi-token variant", () => {
    const result: ParsedAttributionCampaign | null =
      parseAttributionCampaignName(
        "NECKCREAM_TIKTOK_INSTANT_EXPERIENCE_USA_20260220",
      );
    expect(result).toEqual({
      productToken: "NECKCREAM",
      productSlug: "neck_cream",
      platform: "TIKTOK",
      variant: "INSTANT_EXPERIENCE",
      channelSlug: "tiktok",
      country: "USA",
      date: "2026-02-20",
    });
  });

  it("tolerates the empty-variant double-underscore case (Q1)", () => {
    const result: ParsedAttributionCampaign | null =
      parseAttributionCampaignName("NECKCREAM__META_USA_20260415");
    expect(result).toEqual({
      productToken: "NECKCREAM",
      productSlug: "neck_cream",
      platform: "META",
      variant: null,
      channelSlug: "meta",
      country: "USA",
      date: "2026-04-15",
    });
  });

  it("drops Q2 PR campaigns (PR is not a known platform)", () => {
    expect(parseAttributionCampaignName("EYEGEL_PR_USA_20260324")).toBeNull();
  });

  it.each([
    ["12/22 Neck Cream Campaign"],
    ["Applovin"],
    ["brandramp_B014UEM23O_v2"],
    ["linkpop - storefront - 7/31/2023"],
    ["Tik tok neck cream test"],
    ["INACTIVE - Lead Gen - Neck Cream - 25% Off - Meta"],
    ["lv_YxEyAUP85xAnSziqIs"],
    ["2026 Amazon Spring Sale - EMAIL Links"],
  ])("drops Q4 unstructured campaign %s", (raw: string) => {
    expect(parseAttributionCampaignName(raw)).toBeNull();
  });

  it("rejects non-USA country slots (Q5)", () => {
    expect(
      parseAttributionCampaignName("NECKCREAM_META_CAN_20260203"),
    ).toBeNull();
    expect(
      parseAttributionCampaignName("NECKCREAM_META_INSTANT_CAN_20260203"),
    ).toBeNull();
  });

  it("rejects malformed dates", () => {
    // Wrong length.
    expect(
      parseAttributionCampaignName("NECKCREAM_META_USA_2026020"),
    ).toBeNull();
    // Non-numeric.
    expect(
      parseAttributionCampaignName("NECKCREAM_META_USA_2026020X"),
    ).toBeNull();
    // Invalid calendar date — would silently normalize via Date().
    expect(
      parseAttributionCampaignName("NECKCREAM_META_USA_20260230"),
    ).toBeNull();
    // Month 13.
    expect(
      parseAttributionCampaignName("NECKCREAM_META_USA_20261301"),
    ).toBeNull();
  });

  it("rejects lowercase platform tokens", () => {
    expect(
      parseAttributionCampaignName("NECKCREAM_meta_USA_20260203"),
    ).toBeNull();
  });

  it("rejects strings with too few segments", () => {
    expect(parseAttributionCampaignName("NECKCREAM_USA_20260203")).toBeNull();
    expect(parseAttributionCampaignName("")).toBeNull();
    expect(parseAttributionCampaignName("META")).toBeNull();
  });

  it("rejects an empty product token", () => {
    expect(parseAttributionCampaignName("_META_USA_20260203")).toBeNull();
  });

  it("throws on a structured name with an unknown product token", () => {
    expect(() =>
      parseAttributionCampaignName("MYSTERYSKU_META_USA_20260203"),
    ).toThrow(CampaignNameParseError);
  });

  it("throws on the removed Body Conf Bundle token", () => {
    expect(() =>
      parseAttributionCampaignName("BODYCONFBUNDLE_META_USA_20260203"),
    ).toThrow(CampaignNameParseError);
  });

  it("identifies retired Body Conf Bundle campaign names", () => {
    expect(
      isRetiredAttributionCampaignName("BODYCONFBUNDLE_META_USA_20260203"),
    ).toBe(true);
    expect(
      isRetiredAttributionCampaignName("BODYCONFBUNDLE__META_USA_20260415"),
    ).toBe(true);
    expect(
      isRetiredAttributionCampaignName("SCULPTINGDUO_META_USA_20260203"),
    ).toBe(false);
  });

  it("collapses TikTok Instant Experience and in-feed TikTok onto the same channel slug", () => {
    const ie: ParsedAttributionCampaign | null = parseAttributionCampaignName(
      "NECKCREAM_TIKTOK_INSTANT_EXPERIENCE_USA_20260220",
    );
    const inFeed: ParsedAttributionCampaign | null =
      parseAttributionCampaignName("NECKCREAM_TIKTOK_USA_20260220");
    expect(ie?.channelSlug).toBe("tiktok");
    expect(inFeed?.channelSlug).toBe("tiktok");
  });
});
