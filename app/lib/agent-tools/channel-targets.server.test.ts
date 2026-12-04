import { describe, expect, it } from "vitest";

import {
  buildChannelTargetsLookup,
  resolveEffectiveTargets,
  resolveTargetForCell,
  type ChannelTargetRow,
} from "./channel-targets.server";

function row(overrides: Partial<ChannelTargetRow>): ChannelTargetRow {
  return {
    channelSlug: "meta",
    countryCode: "USA",
    productSlug: null,
    effectiveFrom: "2026-01-01",
    roasTarget: 2,
    notes: null,
    ...overrides,
  };
}

describe("resolveEffectiveTargets", () => {
  it("keeps only the latest row per (channel, country, product)", () => {
    const effective = resolveEffectiveTargets([
      row({ effectiveFrom: "2026-01-01", roasTarget: 2 }),
      row({ effectiveFrom: "2026-06-01", roasTarget: 2.5 }),
      row({
        productSlug: "neck_cream",
        effectiveFrom: "2026-03-01",
        roasTarget: 3,
      }),
    ]);

    expect(effective).toEqual([
      row({ effectiveFrom: "2026-06-01", roasTarget: 2.5 }),
      row({
        productSlug: "neck_cream",
        effectiveFrom: "2026-03-01",
        roasTarget: 3,
      }),
    ]);
  });

  it("treats the NULL-product row as its own cell, not 'any product'", () => {
    const effective = resolveEffectiveTargets([
      row({ productSlug: null, roasTarget: 2 }),
      row({ productSlug: "neck_cream", roasTarget: 3 }),
    ]);

    expect(effective).toHaveLength(2);
  });
});

describe("resolveTargetForCell", () => {
  const effective: ReadonlyArray<ChannelTargetRow> = [
    row({ productSlug: null, roasTarget: 2, effectiveFrom: "2026-01-01" }),
    row({
      productSlug: "neck_cream",
      roasTarget: 3,
      effectiveFrom: "2026-03-01",
    }),
  ];

  it("prefers the product-specific row", () => {
    const resolved = resolveTargetForCell(
      effective,
      "meta",
      "USA",
      "neck_cream",
    );

    expect(resolved).toEqual({
      channelSlug: "meta",
      countryCode: "USA",
      productSlug: "neck_cream",
      roasTarget: 3,
      effectiveFrom: "2026-03-01",
      matchedProductSlug: "neck_cream",
    });
  });

  it("falls back to the NULL-product row when no product row exists", () => {
    const resolved = resolveTargetForCell(effective, "meta", "USA", "eye_gel");

    expect(resolved).toEqual({
      channelSlug: "meta",
      countryCode: "USA",
      productSlug: "eye_gel",
      roasTarget: 2,
      effectiveFrom: "2026-01-01",
      matchedProductSlug: null,
    });
  });

  it("returns null when neither a product row nor a fallback exists", () => {
    const resolved = resolveTargetForCell(
      effective,
      "tiktok",
      "USA",
      "eye_gel",
    );

    expect(resolved).toBeNull();
  });
});

describe("buildChannelTargetsLookup", () => {
  it("resolves a cell only when channel, country, and product are all given", () => {
    const rows: ReadonlyArray<ChannelTargetRow> = [row({})];

    const withProduct = buildChannelTargetsLookup("2026-07-14", rows, {
      channelSlug: "meta",
      countryCode: "USA",
      productSlug: "eye_gel",
    });
    const withoutProduct = buildChannelTargetsLookup("2026-07-14", rows, {
      channelSlug: "meta",
      countryCode: "USA",
    });

    expect(withProduct.resolved).toMatchObject({
      roasTarget: 2,
      matchedProductSlug: null,
    });
    expect(withoutProduct.resolved).toBeNull();
    expect(withoutProduct.targets).toHaveLength(1);
    expect(withoutProduct.asOfDate).toBe("2026-07-14");
  });
});
