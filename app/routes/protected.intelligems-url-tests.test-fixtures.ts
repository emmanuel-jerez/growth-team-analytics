import type {
  IntelligemsExperienceUrlComparison,
  IntelligemsLocalCroMemberGapRow,
  IntelligemsUrlComparisonMemberRow,
  IntelligemsUrlMappingComparison,
} from "~/lib/intelligems-url-testing/comparison.types";
import type { IntelligemsJulyRolloutDryRun } from "~/lib/intelligems-url-testing/rollout.types";

export function sampleRollout(): IntelligemsJulyRolloutDryRun {
  return {
    window: {
      label: "July 2026",
      startsAt: new Date("2026-07-01T07:00:00.000Z"),
      endsBefore: new Date("2026-08-01T07:00:00.000Z"),
    },
    totals: {
      candidates: 1,
      eligible: 0,
      excluded: 1,
      ignored: 0,
      blocked: 0,
    },
    experiences: [
      {
        experienceId: "exp-1",
        name: "Summer LP test",
        status: "started",
        startedAt: new Date("2026-07-10T18:00:00.000Z"),
        endedAt: null,
        classification: "excluded",
        reasonCode: "excluded_non_attribution",
        message:
          "The Intelligems experience is explicitly excluded from Attribution reporting.",
        effectiveControlUrl: "https://example.com/control",
        disposition: {
          value: "excluded_non_attribution",
          reason: "Marketing-approved Shopify-funnel experience.",
          actorKind: "system",
          actorClerkUserId: null,
          actorEmail: null,
          createdAt: new Date("2026-07-29T18:00:00.000Z"),
          historyCount: 1,
        },
        latestAttempt: {
          result: "skipped",
          reasonCode: null,
          lastObservedAt: new Date("2026-07-29T18:30:00.000Z"),
          occurrenceCount: 1,
          notificationStatus: "not_required",
        },
        members: [
          {
            variationId: "control-variation",
            redirectId: "control-redirect",
            variationName: "Control",
            isControl: true,
            effectiveUrl: "https://example.com/control",
            identityResolution: { status: "missing_live_evidence" },
            latestCaptureStatus: "blocked",
            latestCaptureErrorCode: "missing_live_evidence",
            lastLiveCaptureAt: null,
          },
          {
            variationId: "var-a",
            redirectId: "redirect-a",
            variationName: "Variant A",
            isControl: false,
            effectiveUrl: "https://example.com/variant-a",
            identityResolution: {
              status: "resolved",
              identity: {
                campaignName: "NECKCREAM_META_USA_20260601",
                adGroupName: "BOF English",
                amazonAttributionKey:
                  "NECKCREAM_META_USA_20260601::BOF English",
                canonicalAdGroupKey: "NECKCREAM_META_USA_20260601|BOF ENGLISH",
                productSlug: "neck_cream",
                channelSlug: "meta",
                countryCode: "USA",
              },
            },
            latestCaptureStatus: "captured_tag",
            latestCaptureErrorCode: null,
            lastLiveCaptureAt: new Date("2026-07-20T18:00:00.000Z"),
          },
        ],
      },
    ],
  };
}

export function sampleComparison(): IntelligemsUrlMappingComparison {
  const mismatchedRow: IntelligemsUrlComparisonMemberRow = {
    kind: "intelligems_member",
    experienceId: "exp-1",
    experienceName: "Summer LP test",
    experienceType: "content/url",
    experienceStatus: "started",
    startedOn: "2026-06-01",
    endedOn: null,
    memberId: "member-1",
    variationId: "var-a",
    redirectId: "redirect-a",
    variationName: "Variant A",
    isControl: false,
    splitPercentage: "50.00",
    originUrl: "https://example.com/control",
    destinationUrl: "https://example.com/variant-a?utm_source=intelligems",
    normalizedOriginUrl: "https://example.com/control",
    normalizedDestinationUrl: "https://example.com/variant-a",
    matchedDestinationUrlMapping: null,
    matchedDestinationUrlMappings: [],
    matchedMetaAdGroupUrlMapping: null,
    matchedMetaAdGroupUrlMappings: [],
    matchedCroSplitTest: {
      id: "cro-test-1",
      name: "Summer LP test",
      productSlug: "neck_cream",
      channelSlug: "meta",
      controlUrl: "https://example.com/control",
      startsOn: "2026-06-01",
      endsOn: null,
      status: "active",
      version: 1,
    },
    matchedCroSplitTestMember: null,
    mismatchReasons: [
      {
        code: "missing_product_url_mapping",
        message:
          "No active product URL mapping matches this Intelligems destination URL.",
      },
      {
        code: "missing_meta_ad_group_url_mapping",
        message:
          "No effective Meta ad-group URL mapping matches this Intelligems destination URL for the experience start date.",
      },
    ],
    suggestedActions: [
      {
        code: "create_destination_url_mapping",
        message: "Create a destination URL mapping after operator review.",
        targetUrl: "https://example.com/variant-a",
        localCroSplitTestId: "cro-test-1",
        localCroSplitTestMemberId: null,
      },
      {
        code: "create_meta_ad_group_url_mapping",
        message: "Create a Meta ad-group URL mapping after operator review.",
        targetUrl: "https://example.com/variant-a",
        localCroSplitTestId: "cro-test-1",
        localCroSplitTestMemberId: null,
      },
    ],
  };
  const readyRow: IntelligemsUrlComparisonMemberRow = {
    ...mismatchedRow,
    memberId: "member-2",
    variationId: "var-b",
    redirectId: "redirect-b",
    variationName: "Variant B",
    destinationUrl: "https://example.com/variant-b",
    normalizedDestinationUrl: "https://example.com/variant-b",
    matchedDestinationUrlMapping: {
      id: "mapping-1",
      destinationUrl: "https://example.com/variant-b",
      channelSlug: "meta",
      countryCode: "USA",
      productSlug: "neck_cream",
      label: "Variant B mapping",
    },
    matchedDestinationUrlMappings: [
      {
        id: "mapping-1",
        destinationUrl: "https://example.com/variant-b",
        channelSlug: "meta",
        countryCode: "USA",
        productSlug: "neck_cream",
        label: "Variant B mapping",
      },
    ],
    matchedMetaAdGroupUrlMapping: {
      channelSlug: "meta",
      destinationUrl: "https://example.com/variant-b",
      effectiveFrom: "2026-06-01",
      campaignName: "NECKCREAM_META_USA_20260601",
      adGroupName: "BOF English",
      canonicalAdGroupKey: "NECKCREAM_META_USA_20260601|BOF ENGLISH",
      productSlug: "neck_cream",
      countryCode: "USA",
      label: "BOF English",
      uniqueUrlId: "url-1",
    },
    matchedMetaAdGroupUrlMappings: [
      {
        channelSlug: "meta",
        destinationUrl: "https://example.com/variant-b",
        effectiveFrom: "2026-06-01",
        campaignName: "NECKCREAM_META_USA_20260601",
        adGroupName: "BOF English",
        canonicalAdGroupKey: "NECKCREAM_META_USA_20260601|BOF ENGLISH",
        productSlug: "neck_cream",
        countryCode: "USA",
        label: "BOF English",
        uniqueUrlId: "url-1",
      },
    ],
    matchedCroSplitTestMember: {
      id: "cro-member-1",
      testId: "cro-test-1",
      role: "variant",
      destinationUrl: "https://example.com/variant-b",
      splitPercentage: "50.00",
      amazonAttributionCampaignName: "NECKCREAM_META_USA_20260601",
      amazonAttributionAdGroupName: "BOF English",
      canonicalAdGroupKey: "NECKCREAM_META_USA_20260601|BOF ENGLISH",
    },
    mismatchReasons: [],
    suggestedActions: [],
  };
  const localGapRow: IntelligemsLocalCroMemberGapRow = {
    kind: "local_cro_member",
    experienceId: "exp-1",
    experienceName: "Summer LP test",
    experienceType: "content/url",
    experienceStatus: "started",
    startedOn: "2026-06-01",
    endedOn: null,
    normalizedDestinationUrl: "https://example.com/local-only",
    matchedCroSplitTest: {
      id: "cro-test-1",
      name: "Summer LP test",
      productSlug: "neck_cream",
      channelSlug: "meta",
      controlUrl: "https://example.com/control",
      startsOn: "2026-06-01",
      endsOn: null,
      status: "active",
      version: 1,
    },
    matchedCroSplitTestMember: {
      id: "cro-member-gap",
      testId: "cro-test-1",
      role: "variant",
      destinationUrl: "https://example.com/local-only",
      splitPercentage: "50.00",
      amazonAttributionCampaignName: "NECKCREAM_META_USA_20260601",
      amazonAttributionAdGroupName: "TOF English",
      canonicalAdGroupKey: "NECKCREAM_META_USA_20260601|TOF ENGLISH",
    },
    mismatchReasons: [
      {
        code: "local_cro_member_missing_from_intelligems",
        message:
          "Local CRO split-test member does not appear in the latest Intelligems split URL members for this experience.",
      },
    ],
    suggestedActions: [
      {
        code: "reconcile_local_cro_member_from_intelligems",
        message:
          "Reconcile this experience to replace local CRO members with the latest Intelligems split URLs.",
        targetUrl: "https://example.com/local-only",
        localCroSplitTestId: "cro-test-1",
        localCroSplitTestMemberId: "cro-member-gap",
      },
    ],
  };
  const experience: IntelligemsExperienceUrlComparison = {
    experienceId: "exp-1",
    name: "Summer LP test",
    type: "content/url",
    status: "started",
    startedOn: "2026-06-01",
    endedOn: null,
    fetchedAt: new Date("2026-06-02T16:00:00.000Z"),
    rows: [mismatchedRow, readyRow, localGapRow],
    mismatchReasons: [
      ...mismatchedRow.mismatchReasons,
      ...localGapRow.mismatchReasons,
    ],
    suggestedActions: [
      ...mismatchedRow.suggestedActions,
      ...localGapRow.suggestedActions,
    ],
  };

  const comparison: IntelligemsUrlMappingComparison = {
    experiences: [experience],
    rows: experience.rows,
    totals: {
      experienceCount: 1,
      rowCount: 3,
      mismatchedRowCount: 2,
      suggestedActionCount: 3,
    },
  };
  // Mirrors fetchIntelligemsUrlMappingComparison: `rows` is a compatibility
  // accessor that must stay out of the serialized loader payload.
  Object.defineProperty(comparison, "rows", {
    configurable: false,
    enumerable: false,
    value: experience.rows,
    writable: false,
  });
  return comparison;
}
