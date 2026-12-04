import { describe, expect, it } from "vitest";

import { buildIntelligemsUrlMappingComparison } from "./comparison.server";
import type {
  CroSplitTestComparisonInput,
  CroSplitTestMemberComparisonInput,
  DestinationUrlMappingComparisonInput,
  IntelligemsUrlComparisonExperienceInput,
  IntelligemsSplitUrlMemberComparisonInput,
  IntelligemsUrlComparisonMemberRow,
  IntelligemsUrlComparisonRow,
  IntelligemsUrlMappingComparisonInput,
  IntelligemsUrlMismatchReasonCode,
  IntelligemsUrlSuggestedActionCode,
  MetaAdGroupUrlMappingComparisonInput,
} from "./comparison.types";

const FETCHED_AT = new Date("2026-07-07T19:00:00.000Z");
const STARTED_AT = new Date("2026-07-01T12:00:00.000Z");
const ENDED_AT = new Date("2026-07-14T12:00:00.000Z");

describe("buildIntelligemsUrlMappingComparison", () => {
  it("matches Intelligems split URL members to local URL and CRO mappings", () => {
    const comparison = buildIntelligemsUrlMappingComparison({
      ...baseInput(),
      splitUrlMembers: [buildSplitUrlMember()],
      destinationUrlMappings: [buildDestinationMapping()],
      metaAdGroupUrlMappings: [buildMetaAdGroupMapping()],
      croSplitTests: [buildCroTest()],
      croSplitTestMembers: [buildCroMember()],
    });

    expect(comparison.totals).toEqual({
      experienceCount: 1,
      rowCount: 1,
      mismatchedRowCount: 0,
      suggestedActionCount: 0,
    });
    const row = requireMemberRow(comparison.rows[0]);
    expect(row.matchedDestinationUrlMapping?.productSlug).toBe("neck_cream");
    expect(row.matchedDestinationUrlMappings).toHaveLength(1);
    expect(row.matchedMetaAdGroupUrlMapping?.canonicalAdGroupKey).toBe(
      "NECKCREAM_META_USA_20260701|VARIANT",
    );
    expect(row.matchedMetaAdGroupUrlMappings).toHaveLength(1);
    expect(row.matchedCroSplitTest?.id).toBe("cro-test-1");
    expect(row.matchedCroSplitTestMember?.id).toBe("cro-member-variant");
    expect(reasonCodes(row)).toEqual([]);
  });

  it("normalizes raw Intelligems URLs as a fallback for legacy rows", () => {
    const comparison = buildIntelligemsUrlMappingComparison({
      ...baseInput(),
      splitUrlMembers: [
        buildSplitUrlMember({
          normalizedOriginUrl: null,
          normalizedDestinationUrl: null,
        }),
      ],
      destinationUrlMappings: [buildDestinationMapping()],
      metaAdGroupUrlMappings: [buildMetaAdGroupMapping()],
      croSplitTests: [buildCroTest()],
      croSplitTestMembers: [buildCroMember()],
    });

    const row = requireMemberRow(comparison.rows[0]);
    expect(row.normalizedOriginUrl).toBe("https://amazon.beautyco.example/nc10");
    expect(row.normalizedDestinationUrl).toBe(
      "https://amazon.beautyco.example/nc10-v2",
    );
    expect(row.matchedDestinationUrlMapping?.id).toBe("mapping-1");
    expect(row.matchedMetaAdGroupUrlMapping?.canonicalAdGroupKey).toBe(
      "NECKCREAM_META_USA_20260701|VARIANT",
    );
    expect(reasonCodes(row)).toEqual([]);
  });

  it("classifies missing local mappings and emits suggested action codes", () => {
    const comparison = buildIntelligemsUrlMappingComparison({
      ...baseInput(),
      splitUrlMembers: [
        buildSplitUrlMember({
          destinationUrl: "https://amazon.beautyco.example/missing?utm_source=meta",
          normalizedDestinationUrl: "https://amazon.beautyco.example/missing",
          queryParams: [{ key: "utm_source", value: "meta" }],
        }),
      ],
    });

    const row = requireMemberRow(comparison.rows[0]);
    expect(reasonCodes(row)).toEqual([
      "missing_product_url_mapping",
      "missing_meta_ad_group_url_mapping",
      "raw_destination_url_differs",
      "destination_query_params_present",
    ]);
    expect(actionCodes(row)).toEqual([
      "create_destination_url_mapping",
      "create_meta_ad_group_url_mapping",
      "review_destination_url_canonicalization",
    ]);
  });

  it("classifies local CRO drift as Intelligems-reconcilable state", () => {
    const comparison = buildIntelligemsUrlMappingComparison({
      ...baseInput(),
      splitUrlMembers: [buildSplitUrlMember({ splitPercentage: "40.00" })],
      destinationUrlMappings: [buildDestinationMapping()],
      metaAdGroupUrlMappings: [buildMetaAdGroupMapping()],
      croSplitTests: [
        buildCroTest({
          startsOn: "2026-06-30",
          endsOn: "2026-07-13",
        }),
      ],
      croSplitTestMembers: [
        buildCroMember({ splitPercentage: "50.00" }),
        buildCroMember({
          id: "cro-member-local-only",
          destinationUrl: "https://amazon.beautyco.example/nc10-extra",
          splitPercentage: "50.00",
        }),
      ],
    });

    expect(comparison.rows).toHaveLength(2);
    const intelligemsRow = requireMemberRow(comparison.rows[0]);
    expect(reasonCodes(intelligemsRow)).toEqual([]);
    expect(actionCodes(intelligemsRow)).toEqual([]);

    const localOnlyRow = comparison.rows[1];
    if (
      localOnlyRow === undefined ||
      localOnlyRow.kind !== "local_cro_member"
    ) {
      throw new Error("Expected local CRO member gap row.");
    }
    expect(localOnlyRow.normalizedDestinationUrl).toBe(
      "https://amazon.beautyco.example/nc10-extra",
    );
    expect(reasonCodes(localOnlyRow)).toEqual([
      "local_cro_member_missing_from_intelligems",
    ]);
    expect(actionCodes(localOnlyRow)).toEqual([
      "reconcile_local_cro_member_from_intelligems",
    ]);
  });

  it("keeps destination-only CRO matches ready for reconciliation when the local control URL differs", () => {
    const comparison = buildIntelligemsUrlMappingComparison({
      ...baseInput(),
      splitUrlMembers: [buildSplitUrlMember()],
      destinationUrlMappings: [buildDestinationMapping()],
      metaAdGroupUrlMappings: [buildMetaAdGroupMapping()],
      croSplitTests: [
        buildCroTest({
          controlUrl: "https://amazon.beautyco.example/stale-control",
        }),
      ],
      croSplitTestMembers: [buildCroMember()],
    });

    const row = requireMemberRow(comparison.rows[0]);
    expect(row.matchedCroSplitTest?.id).toBe("cro-test-1");
    expect(row.matchedCroSplitTestMember?.id).toBe("cro-member-variant");
    expect(reasonCodes(row)).toEqual([]);
    expect(actionCodes(row)).toEqual([]);
  });

  it("ignores non-overlapping local CRO tests that reuse the same URLs", () => {
    const comparison = buildIntelligemsUrlMappingComparison({
      ...baseInput(),
      splitUrlMembers: [buildSplitUrlMember()],
      destinationUrlMappings: [buildDestinationMapping()],
      metaAdGroupUrlMappings: [buildMetaAdGroupMapping()],
      croSplitTests: [
        buildCroTest({
          id: "historical-cro-test",
          startsOn: "2026-05-01",
          endsOn: "2026-05-31",
          status: "completed",
        }),
      ],
      croSplitTestMembers: [
        buildCroMember({
          id: "historical-cro-member",
          testId: "historical-cro-test",
        }),
      ],
    });

    const row = requireMemberRow(comparison.rows[0]);
    expect(row.matchedCroSplitTest).toBeNull();
    expect(row.matchedCroSplitTestMember).toBeNull();
    expect(reasonCodes(row)).toEqual([]);
    expect(actionCodes(row)).toEqual([]);
    expect(comparison.rows).toHaveLength(1);
  });

  it("flags ambiguous local CRO tests across origin and destination candidates", () => {
    const comparison = buildIntelligemsUrlMappingComparison({
      ...baseInput(),
      splitUrlMembers: [buildSplitUrlMember()],
      destinationUrlMappings: [buildDestinationMapping()],
      metaAdGroupUrlMappings: [buildMetaAdGroupMapping()],
      croSplitTests: [
        buildCroTest({ id: "cro-test-origin" }),
        buildCroTest({
          id: "cro-test-destination",
          controlUrl: "https://amazon.beautyco.example/stale-control",
        }),
      ],
      croSplitTestMembers: [
        buildCroMember({
          id: "cro-member-destination",
          testId: "cro-test-destination",
        }),
      ],
    });

    const row = requireMemberRow(comparison.rows[0]);
    expect(row.matchedCroSplitTest?.id).toBe("cro-test-origin");
    expect(reasonCodes(row)).toEqual(["ambiguous_cro_split_test_mapping"]);
    expect(actionCodes(row)).toEqual([
      "review_duplicate_local_cro_split_tests",
    ]);
  });

  it("keeps a finite local CRO end date ready for reconciliation when Intelligems has no endedAt", () => {
    const comparison = buildIntelligemsUrlMappingComparison({
      ...baseInput({ endedAt: null }),
      splitUrlMembers: [buildSplitUrlMember()],
      destinationUrlMappings: [buildDestinationMapping()],
      metaAdGroupUrlMappings: [buildMetaAdGroupMapping()],
      croSplitTests: [
        buildCroTest({
          endsOn: "2026-07-14",
        }),
      ],
      croSplitTestMembers: [buildCroMember()],
    });

    const row = requireMemberRow(comparison.rows[0]);
    expect(reasonCodes(row)).toEqual([]);
    expect(actionCodes(row)).toEqual([]);
  });

  it("selects the latest effective Meta ad-group mapping on or before the Intelligems start date", () => {
    const comparison = buildIntelligemsUrlMappingComparison({
      ...baseInput(),
      splitUrlMembers: [buildSplitUrlMember()],
      destinationUrlMappings: [buildDestinationMapping()],
      metaAdGroupUrlMappings: [
        buildMetaAdGroupMapping({
          effectiveFrom: "2026-06-15",
          canonicalAdGroupKey: "NECKCREAM_META_USA_20260701|CURRENT",
        }),
        buildMetaAdGroupMapping({
          effectiveFrom: "2026-07-02",
          canonicalAdGroupKey: "NECKCREAM_META_USA_20260701|FUTURE",
        }),
        buildMetaAdGroupMapping({
          effectiveFrom: "2026-06-01",
          canonicalAdGroupKey: "NECKCREAM_META_USA_20260701|OLDER",
        }),
      ],
      croSplitTests: [buildCroTest()],
      croSplitTestMembers: [buildCroMember()],
    });

    const row = requireMemberRow(comparison.rows[0]);
    expect(row.matchedMetaAdGroupUrlMapping?.canonicalAdGroupKey).toBe(
      "NECKCREAM_META_USA_20260701|CURRENT",
    );
    expect(row.matchedMetaAdGroupUrlMappings).toHaveLength(1);
    expect(reasonCodes(row)).toEqual([]);
  });

  it("flags multiple latest effective Meta ad-group mappings for the same normalized destination URL", () => {
    const comparison = buildIntelligemsUrlMappingComparison({
      ...baseInput(),
      splitUrlMembers: [buildSplitUrlMember()],
      destinationUrlMappings: [buildDestinationMapping()],
      metaAdGroupUrlMappings: [
        buildMetaAdGroupMapping({
          canonicalAdGroupKey: "NECKCREAM_META_USA_20260701|VARIANT_A",
        }),
        buildMetaAdGroupMapping({
          adGroupName: "Variant B _NCBE1003",
          canonicalAdGroupKey: "NECKCREAM_META_USA_20260701|VARIANT_B",
        }),
      ],
      croSplitTests: [buildCroTest()],
      croSplitTestMembers: [buildCroMember()],
    });

    const row = requireMemberRow(comparison.rows[0]);
    expect(
      row.matchedMetaAdGroupUrlMappings.map(
        (mapping): string => mapping.canonicalAdGroupKey,
      ),
    ).toEqual([
      "NECKCREAM_META_USA_20260701|VARIANT_A",
      "NECKCREAM_META_USA_20260701|VARIANT_B",
    ]);
    expect(reasonCodes(row)).toEqual(["ambiguous_meta_ad_group_url_mapping"]);
    expect(actionCodes(row)).toEqual([
      "review_duplicate_meta_ad_group_url_mappings",
    ]);
  });

  it("flags active product URL mappings that normalize to the same destination URL", () => {
    const comparison = buildIntelligemsUrlMappingComparison({
      ...baseInput(),
      splitUrlMembers: [buildSplitUrlMember()],
      destinationUrlMappings: [
        buildDestinationMapping(),
        buildDestinationMapping({
          id: "mapping-duplicate",
          destinationUrl: "https://amazon.beautyco.example/nc10-v2/",
        }),
      ],
      metaAdGroupUrlMappings: [buildMetaAdGroupMapping()],
      croSplitTests: [buildCroTest()],
      croSplitTestMembers: [buildCroMember()],
    });

    const row = requireMemberRow(comparison.rows[0]);
    expect(
      row.matchedDestinationUrlMappings.map((mapping) => mapping.id),
    ).toEqual(["mapping-1", "mapping-duplicate"]);
    expect(reasonCodes(row)).toEqual([
      "ambiguous_product_url_mapping",
      "raw_destination_url_differs",
    ]);
    expect(actionCodes(row)).toEqual([
      "review_duplicate_product_url_mappings",
      "review_destination_url_canonicalization",
    ]);
  });
});

function baseInput(
  experienceOverrides: Partial<IntelligemsUrlComparisonExperienceInput> = {},
): IntelligemsUrlMappingComparisonInput {
  return {
    evaluationDate: "2026-07-07",
    experiences: [buildExperience(experienceOverrides)],
    splitUrlMembers: [],
    destinationUrlMappings: [],
    metaAdGroupUrlMappings: [],
    croSplitTests: [],
    croSplitTestMembers: [],
  };
}

function buildExperience(
  overrides: Partial<IntelligemsUrlComparisonExperienceInput> = {},
): IntelligemsUrlComparisonExperienceInput {
  return {
    experienceId: "exp-1",
    name: "NC URL Test",
    type: "content/url",
    category: "experiment",
    status: "started",
    startedAt: STARTED_AT,
    pausedAt: null,
    endedAt: ENDED_AT,
    lastUpdatedAt: FETCHED_AT,
    fetchedAt: FETCHED_AT,
    ...overrides,
  };
}

function buildSplitUrlMember(
  overrides: Partial<IntelligemsSplitUrlMemberComparisonInput> = {},
): IntelligemsSplitUrlMemberComparisonInput {
  return {
    id: "split-member-1",
    experienceId: "exp-1",
    variationId: "variation-1",
    redirectId: "redirect-1",
    variationName: "Variant",
    isControl: false,
    splitPercentage: "50.00",
    displayOrder: 1,
    redirectGroup: 1,
    originUrl: "https://amazon.beautyco.example/nc10",
    destinationUrl: "https://amazon.beautyco.example/nc10-v2",
    queryParams: [],
    redirectType: "fullReplacement",
    filterType: "matchesExactly",
    redirectOnce: true,
    skip: false,
    normalizedOriginUrl: "https://amazon.beautyco.example/nc10",
    normalizedDestinationUrl: "https://amazon.beautyco.example/nc10-v2",
    fetchedAt: FETCHED_AT,
    ingestRunId: "run-1",
    ...overrides,
  };
}

function buildDestinationMapping(
  overrides: Partial<DestinationUrlMappingComparisonInput> = {},
): DestinationUrlMappingComparisonInput {
  return {
    id: "mapping-1",
    destinationUrl: "https://amazon.beautyco.example/nc10-v2",
    channelSlug: "meta",
    countryCode: "USA",
    productSlug: "neck_cream",
    label: "Neck cream variant",
    status: "active",
    ...overrides,
  };
}

function buildMetaAdGroupMapping(
  overrides: Partial<MetaAdGroupUrlMappingComparisonInput> = {},
): MetaAdGroupUrlMappingComparisonInput {
  return {
    channelSlug: "meta",
    destinationUrl: "https://amazon.beautyco.example/nc10-v2",
    effectiveFrom: "2026-06-01",
    campaignName: "NECKCREAM_META_USA_20260701",
    adGroupName: "Variant _NCBE1002",
    canonicalAdGroupKey: "NECKCREAM_META_USA_20260701|VARIANT",
    productSlug: "neck_cream",
    countryCode: "USA",
    label: "Variant",
    uniqueUrlId: null,
    ...overrides,
  };
}

function buildCroTest(
  overrides: Partial<CroSplitTestComparisonInput> = {},
): CroSplitTestComparisonInput {
  return {
    id: "cro-test-1",
    name: "NC URL Test",
    productSlug: "neck_cream",
    channelSlug: "meta",
    controlUrl: "https://amazon.beautyco.example/nc10",
    startsOn: "2026-07-01",
    endsOn: "2026-07-14",
    status: "active",
    version: 1,
    ...overrides,
  };
}

function buildCroMember(
  overrides: Partial<CroSplitTestMemberComparisonInput> = {},
): CroSplitTestMemberComparisonInput {
  return {
    id: "cro-member-variant",
    testId: "cro-test-1",
    role: "variant",
    destinationUrl: "https://amazon.beautyco.example/nc10-v2",
    splitPercentage: "50.00",
    amazonAttributionCampaignName: "NECKCREAM_META_USA_20260701",
    amazonAttributionAdGroupName: "Variant _NCBE1002",
    canonicalAdGroupKey: "NECKCREAM_META_USA_20260701|VARIANT",
    ...overrides,
  };
}

function requireMemberRow(
  row: IntelligemsUrlComparisonRow | undefined,
): IntelligemsUrlComparisonMemberRow {
  if (row === undefined || row.kind !== "intelligems_member") {
    throw new Error("Expected Intelligems member comparison row.");
  }
  return row;
}

function reasonCodes(
  row: IntelligemsUrlComparisonRow,
): IntelligemsUrlMismatchReasonCode[] {
  return row.mismatchReasons.map(
    (reason): IntelligemsUrlMismatchReasonCode => reason.code,
  );
}

function actionCodes(
  row: IntelligemsUrlComparisonRow,
): IntelligemsUrlSuggestedActionCode[] {
  return row.suggestedActions.map(
    (action): IntelligemsUrlSuggestedActionCode => action.code,
  );
}
