import type { Database } from "../db";
import { createAttributionCrosswalkDao } from "./attribution-crosswalk.server";
import type { AttributionCrosswalkSourceRecordInput } from "./attribution-crosswalk.types";

const VERIFIED_AT: Date = new Date("2026-07-28T22:26:14.000Z");

/**
 * Read-only snapshot verified in the Amazon Attribution tag registry.
 *
 * `effectiveFrom` is the verification time, not the July experiment start:
 * the audit proved the current tag identities but did not expose tag history
 * or a record-level source-updated timestamp. Ended experiments therefore
 * still require immutable live evidence before historical reconciliation.
 */
export const JULY_2026_EYE_GEL_ATTRIBUTION_CROSSWALK_SOURCE: readonly AttributionCrosswalkSourceRecordInput[] =
  [
    {
      attributionTag: "maas_adg_BA0E11790F0B9F2EC40E0FA535B307E1_afap_abs",
      campaignName: "EYEGEL_META_USA_20260324",
      adGroupName: "TOF_ENGLISH_5 REASONS WHY_EGTE4002",
      expectedProductSlug: "eye_gel",
      expectedChannelSlug: "meta",
      expectedCountryCode: "USA",
      sourceKind: "amazon_attribution_tag_registry",
      sourceRecordId:
        "campaign:583176329202088028/ad-group:TOF_ENGLISH_5 REASONS WHY_EGTE4002",
      sourceStatus: "unknown",
      sourceUpdatedAt: null,
      verifiedAt: VERIFIED_AT,
      effectiveFrom: VERIFIED_AT,
    },
    {
      attributionTag: "maas_adg_C34590E76AA6FA6786580EDE8D0D5283_afap_abs",
      campaignName: "EYEGEL_META_USA_20260324",
      adGroupName: "2.0TOF_ENGLISH_SHOPIFY SINGLE PAGE_EGTE4008",
      expectedProductSlug: "eye_gel",
      expectedChannelSlug: "meta",
      expectedCountryCode: "USA",
      sourceKind: "amazon_attribution_tag_registry",
      sourceRecordId:
        "campaign:583176329202088028/ad-group:2.0TOF_ENGLISH_SHOPIFY SINGLE PAGE_EGTE4008",
      sourceStatus: "unknown",
      sourceUpdatedAt: null,
      verifiedAt: VERIFIED_AT,
      effectiveFrom: VERIFIED_AT,
    },
    {
      attributionTag: "maas_adg_89BEF6B207E349BC007EC4A1FA08A974_afap_abs",
      campaignName: "EYEGEL_META_USA_20260324",
      adGroupName: "2.0TOF_ENGLISH_5 REASONS WHY_CONTROL FOR TEST_EGTE4009",
      expectedProductSlug: "eye_gel",
      expectedChannelSlug: "meta",
      expectedCountryCode: "USA",
      sourceKind: "amazon_attribution_tag_registry",
      sourceRecordId:
        "campaign:583176329202088028/ad-group:2.0TOF_ENGLISH_5 REASONS WHY_CONTROL FOR TEST_EGTE4009",
      sourceStatus: "unknown",
      sourceUpdatedAt: null,
      verifiedAt: VERIFIED_AT,
      effectiveFrom: VERIFIED_AT,
    },
  ];

export async function importBundledVerifiedAttributionCrosswalk(
  db: Database,
): Promise<{ recordsImported: number }> {
  return createAttributionCrosswalkDao(db).importSourceRecords(
    JULY_2026_EYE_GEL_ATTRIBUTION_CROSSWALK_SOURCE,
  );
}
