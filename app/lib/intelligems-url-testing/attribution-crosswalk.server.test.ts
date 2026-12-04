import { describe, expect, it } from "vitest";

import { JULY_2026_EYE_GEL_ATTRIBUTION_CROSSWALK_SOURCE } from "./attribution-crosswalk-source.server";
import {
  AttributionCrosswalkValidationError,
  validateAttributionCrosswalkSourceRecord,
} from "./attribution-crosswalk.server";
import type { AttributionCrosswalkSourceRecordInput } from "./attribution-crosswalk.types";

describe("verified Attribution crosswalk source", () => {
  it("validates all three exact July Eye Gel tag identities", () => {
    const validated = JULY_2026_EYE_GEL_ATTRIBUTION_CROSSWALK_SOURCE.map(
      validateAttributionCrosswalkSourceRecord,
    );

    expect(validated).toHaveLength(3);
    expect(new Set(validated.map((row) => row.attributionTag)).size).toBe(3);
    expect(
      validated.map((row) => ({
        key: row.amazonAttributionKey,
        productSlug: row.productSlug,
        channelSlug: row.channelSlug,
        countryCode: row.countryCode,
      })),
    ).toEqual([
      {
        key: JSON.stringify([
          "EYEGEL_META_USA_20260324",
          "TOF_ENGLISH_5 REASONS WHY_EGTE4002",
        ]),
        productSlug: "eye_gel",
        channelSlug: "meta",
        countryCode: "USA",
      },
      {
        key: JSON.stringify([
          "EYEGEL_META_USA_20260324",
          "2.0TOF_ENGLISH_SHOPIFY SINGLE PAGE_EGTE4008",
        ]),
        productSlug: "eye_gel",
        channelSlug: "meta",
        countryCode: "USA",
      },
      {
        key: JSON.stringify([
          "EYEGEL_META_USA_20260324",
          "2.0TOF_ENGLISH_5 REASONS WHY_CONTROL FOR TEST_EGTE4009",
        ]),
        productSlug: "eye_gel",
        channelSlug: "meta",
        countryCode: "USA",
      },
    ]);
  });

  it("rejects tag-shaped text outside the exact maas contract", () => {
    expect(() =>
      validateAttributionCrosswalkSourceRecord(
        sourceRecord({ attributionTag: "utm=maas_adg_not_exact" }),
      ),
    ).toThrowError(AttributionCrosswalkValidationError);
  });

  it("rejects campaign dimensions that disagree with the source contract", () => {
    expect(() =>
      validateAttributionCrosswalkSourceRecord(
        sourceRecord({ expectedProductSlug: "neck_cream" }),
      ),
    ).toThrowError(/dimensions do not match/u);
  });

  it("rejects inferred or normalized source names", () => {
    expect(() =>
      validateAttributionCrosswalkSourceRecord(
        sourceRecord({ adGroupName: " Exact Ad Group " }),
      ),
    ).toThrowError(/exact source text/u);
  });

  it("rejects invalid effective windows", () => {
    expect(() =>
      validateAttributionCrosswalkSourceRecord(
        sourceRecord({
          effectiveFrom: new Date("2026-07-29T00:00:00.000Z"),
          effectiveTo: new Date("2026-07-28T00:00:00.000Z"),
        }),
      ),
    ).toThrowError(/effectiveTo/u);
  });
});

function sourceRecord(
  overrides: Partial<AttributionCrosswalkSourceRecordInput> = {},
): AttributionCrosswalkSourceRecordInput {
  return {
    attributionTag: "maas_adg_unit_test",
    campaignName: "EYEGEL_META_USA_20260324",
    adGroupName: "Exact Ad Group_EGTE9999",
    expectedProductSlug: "eye_gel",
    expectedChannelSlug: "meta",
    expectedCountryCode: "USA",
    sourceKind: "amazon_attribution_tag_registry",
    sourceRecordId: "unit-test-record",
    sourceStatus: "unknown",
    sourceUpdatedAt: null,
    verifiedAt: new Date("2026-07-28T22:26:14.000Z"),
    effectiveFrom: new Date("2026-07-28T22:26:14.000Z"),
    ...overrides,
  };
}
