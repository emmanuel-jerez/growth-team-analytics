import { describe, expect, it } from "vitest";
import { canonicalizeAttributionAdGroup } from "./attribution-ad-group-canonicalizer.server";
import type { CanonicalAttributionAdGroupIdentity } from "./attribution-ad-group-canonicalizer.types";

describe("canonicalizeAttributionAdGroup", () => {
  it("strips trailing tracking suffixes from Attribution ad-group names", () => {
    const campaignName = "NECKCREAM_META_USA_20260203";
    const withAlphaNumeric: CanonicalAttributionAdGroupIdentity =
      canonicalizeAttributionAdGroup(campaignName, "BOF_ENGLISH_CSC_NCBE1002");
    const withNumeric: CanonicalAttributionAdGroupIdentity =
      canonicalizeAttributionAdGroup(campaignName, "BOF_ENGLISH_CSC_1002");
    const withoutSuffix: CanonicalAttributionAdGroupIdentity =
      canonicalizeAttributionAdGroup(campaignName, "BOF_ENGLISH_CSC");

    expect(withAlphaNumeric.canonicalBaseName).toBe("BOF_ENGLISH_CSC");
    expect(withNumeric.canonicalBaseName).toBe("BOF_ENGLISH_CSC");
    expect(withoutSuffix.canonicalBaseName).toBe("BOF_ENGLISH_CSC");
    expect(withAlphaNumeric.canonicalAdGroupKey).toBe(
      "NECKCREAM_META_USA_20260203|BOF_ENGLISH_CSC",
    );
    expect(withNumeric.canonicalAdGroupKey).toBe(
      withAlphaNumeric.canonicalAdGroupKey,
    );
    expect(withoutSuffix.canonicalAdGroupKey).toBe(
      withAlphaNumeric.canonicalAdGroupKey,
    );
  });

  it("keeps campaign context in the canonical key", () => {
    const neck: CanonicalAttributionAdGroupIdentity =
      canonicalizeAttributionAdGroup(
        "NECKCREAM_META_USA_20260203",
        "BOF_ENGLISH_CSC_1002",
      );
    const belly: CanonicalAttributionAdGroupIdentity =
      canonicalizeAttributionAdGroup(
        "BELLYCREAM_META_USA_20260203",
        "BOF_ENGLISH_CSC_1002",
      );

    expect(neck.canonicalBaseName).toBe(belly.canonicalBaseName);
    expect(neck.canonicalAdGroupKey).not.toBe(belly.canonicalAdGroupKey);
  });

  it("keeps distinct non-tracking angle text distinct", () => {
    const csc: CanonicalAttributionAdGroupIdentity =
      canonicalizeAttributionAdGroup(
        "NECKCREAM_META_USA_20260203",
        "BOF_ENGLISH_CSC",
      );
    const seasonal: CanonicalAttributionAdGroupIdentity =
      canonicalizeAttributionAdGroup(
        "NECKCREAM_META_USA_20260203",
        "BOF_ENGLISH_SEASONAL",
      );

    expect(csc.canonicalAdGroupKey).not.toBe(seasonal.canonicalAdGroupKey);
  });
});
