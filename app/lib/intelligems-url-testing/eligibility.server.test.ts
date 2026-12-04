import { describe, expect, it } from "vitest";

import {
  evaluateIntelligemsAutomationEligibility,
  type IntelligemsAutomationEligibilityInput,
  type IntelligemsEligibilityMemberInput,
  type IntelligemsReportingIdentity,
} from "./eligibility.server";
import type { IntelligemsAutomationReasonCode } from "./resolution-state.types";

const CONTROL_URL = "https://amazon.beautyco.example/control";
const VARIANT_URL = "https://amazon.beautyco.example/variant";

describe("evaluateIntelligemsAutomationEligibility", () => {
  it("returns a stable eligible model for one control and resolved variants", () => {
    const decision = evaluateIntelligemsAutomationEligibility(eligibleInput());

    expect(decision).toMatchObject({
      status: "eligible",
      productSlug: "eye_gel",
      channelSlug: "meta",
      countryCode: "USA",
      controlUrl: CONTROL_URL,
      targetTest: null,
      members: [
        {
          variationId: "control-variation",
          redirectId: "control-redirect",
          role: "control",
          effectiveUrl: CONTROL_URL,
        },
        {
          variationId: "variant-variation",
          redirectId: "variant-redirect",
          role: "variant",
          effectiveUrl: VARIANT_URL,
        },
      ],
    });
  });

  it.each([
    {
      reasonCode: "unsupported_experience_type",
      mutate: (input: IntelligemsAutomationEligibilityInput): void => {
        input.type = "price";
      },
    },
    {
      reasonCode: "unsupported_lifecycle_status",
      mutate: (input: IntelligemsAutomationEligibilityInput): void => {
        input.status = "pending";
      },
    },
    {
      reasonCode: "invalid_control_count",
      mutate: (input: IntelligemsAutomationEligibilityInput): void => {
        input.members = input.members.map((member) => ({
          ...member,
          isControl: false,
        }));
      },
    },
    {
      reasonCode: "missing_variant",
      mutate: (input: IntelligemsAutomationEligibilityInput): void => {
        input.members = [input.members[0] ?? controlMember()];
      },
    },
    {
      reasonCode: "skipped_non_control",
      mutate: (input: IntelligemsAutomationEligibilityInput): void => {
        input.members = replaceVariant(input, { skip: true });
      },
    },
    {
      reasonCode: "missing_effective_url",
      mutate: (input: IntelligemsAutomationEligibilityInput): void => {
        input.members = replaceVariant(input, { effectiveUrl: null });
      },
    },
    {
      reasonCode: "duplicate_member_destination",
      mutate: (input: IntelligemsAutomationEligibilityInput): void => {
        input.members = replaceVariant(input, { effectiveUrl: CONTROL_URL });
      },
    },
    {
      reasonCode: "missing_control_mapping",
      mutate: (input: IntelligemsAutomationEligibilityInput): void => {
        input.controlMapping = { status: "missing" };
      },
    },
    {
      reasonCode: "ambiguous_control_mapping",
      mutate: (input: IntelligemsAutomationEligibilityInput): void => {
        input.controlMapping = { status: "ambiguous" };
      },
    },
    {
      reasonCode: "non_exact_control_mapping",
      mutate: (input: IntelligemsAutomationEligibilityInput): void => {
        input.controlMapping = { status: "non_exact" };
      },
    },
    {
      reasonCode: "missing_live_evidence",
      mutate: (input: IntelligemsAutomationEligibilityInput): void => {
        input.members = replaceVariant(input, {
          identityResolution: { status: "missing_live_evidence" },
        });
      },
    },
    {
      reasonCode: "capture_failed",
      mutate: (input: IntelligemsAutomationEligibilityInput): void => {
        input.members = replaceVariant(input, {
          identityResolution: { status: "capture_failed" },
        });
      },
    },
    {
      reasonCode: "ambiguous_attribution_tags",
      mutate: (input: IntelligemsAutomationEligibilityInput): void => {
        input.members = replaceVariant(input, {
          identityResolution: { status: "ambiguous_attribution_tags" },
        });
      },
    },
    {
      reasonCode: "missing_attribution_tag",
      mutate: (input: IntelligemsAutomationEligibilityInput): void => {
        input.members = replaceVariant(input, {
          identityResolution: { status: "missing_attribution_tag" },
        });
      },
    },
    {
      reasonCode: "missing_reporting_identity",
      mutate: (input: IntelligemsAutomationEligibilityInput): void => {
        input.members = replaceVariant(input, {
          identityResolution: { status: "missing_reporting_identity" },
        });
      },
    },
    {
      reasonCode: "conflicting_reporting_identity",
      mutate: (input: IntelligemsAutomationEligibilityInput): void => {
        input.members = replaceVariant(input, {
          identityResolution: { status: "conflicting_reporting_identity" },
        });
      },
    },
    {
      reasonCode: "conflicting_analytics_dimensions",
      mutate: (input: IntelligemsAutomationEligibilityInput): void => {
        input.members = replaceVariant(input, {
          identityResolution: {
            status: "resolved",
            identity: reportingIdentity({ productSlug: "neck_cream" }),
          },
        });
      },
    },
    {
      reasonCode: "duplicate_local_test",
      mutate: (input: IntelligemsAutomationEligibilityInput): void => {
        input.localTests = [
          {
            id: "legacy-test",
            version: 1,
            status: "active",
            winnerMemberId: null,
            linkedByExperienceId: false,
          },
        ];
      },
    },
    {
      reasonCode: "archived_local_test",
      mutate: (input: IntelligemsAutomationEligibilityInput): void => {
        input.localTests = [
          {
            id: "linked-test",
            version: 3,
            status: "archived",
            winnerMemberId: null,
            linkedByExperienceId: true,
          },
        ];
      },
    },
    {
      reasonCode: "winner_protected",
      mutate: (input: IntelligemsAutomationEligibilityInput): void => {
        input.localTests = [
          {
            id: "linked-test",
            version: 3,
            status: "active",
            winnerMemberId: "winner-member",
            linkedByExperienceId: true,
          },
        ];
      },
    },
  ] satisfies Array<{
    reasonCode: IntelligemsAutomationReasonCode;
    mutate(input: IntelligemsAutomationEligibilityInput): void;
  }>)("blocks with $reasonCode", ({ reasonCode, mutate }) => {
    const input = eligibleInput();
    mutate(input);

    expect(evaluateIntelligemsAutomationEligibility(input)).toMatchObject({
      status: "ineligible",
      reasonCode,
    });
  });

  it.each([
    ["ignored", "ignored"],
    ["excluded_non_attribution", "excluded"],
  ] as const)(
    "classifies %s dispositions without mutation",
    (disposition, result) => {
      const input = eligibleInput();
      input.disposition = disposition;

      expect(evaluateIntelligemsAutomationEligibility(input)).toMatchObject({
        status: "ineligible",
        result,
        reasonCode: disposition,
      });
    },
  );

  it("blocks an unlinked duplicate even when one stable-linked test exists", () => {
    const input = eligibleInput();
    input.localTests = [
      {
        id: "linked-test",
        version: 2,
        status: "active",
        winnerMemberId: null,
        linkedByExperienceId: true,
      },
      {
        id: "unlinked-test",
        version: 1,
        status: "active",
        winnerMemberId: null,
        linkedByExperienceId: false,
      },
    ];

    expect(evaluateIntelligemsAutomationEligibility(input)).toMatchObject({
      status: "ineligible",
      reasonCode: "duplicate_local_test",
    });
  });
});

function eligibleInput(): IntelligemsAutomationEligibilityInput {
  return {
    experienceId: "experience-1",
    type: "content/url",
    status: "started",
    disposition: "default",
    members: [controlMember(), variantMember()],
    controlMapping: {
      status: "matched",
      controlUrl: CONTROL_URL,
      identity: reportingIdentity({
        campaignName: "EYEGEL_META_USA_20260324",
        adGroupName: "CONTROL_EGTE4009",
        amazonAttributionKey: "EYEGEL_META_USA_20260324::CONTROL_EGTE4009",
        canonicalAdGroupKey: "meta|control",
      }),
    },
    localTests: [],
  };
}

function controlMember(): IntelligemsEligibilityMemberInput {
  return {
    variationId: "control-variation",
    redirectId: "control-redirect",
    variationName: "Control",
    isControl: true,
    skip: true,
    effectiveUrl: CONTROL_URL,
    splitPercentage: "50.00",
    identityResolution: { status: "missing_live_evidence" },
  };
}

function variantMember(): IntelligemsEligibilityMemberInput {
  return {
    variationId: "variant-variation",
    redirectId: "variant-redirect",
    variationName: "Variant",
    isControl: false,
    skip: false,
    effectiveUrl: VARIANT_URL,
    splitPercentage: "50.00",
    identityResolution: {
      status: "resolved",
      identity: reportingIdentity(),
    },
  };
}

function reportingIdentity(
  overrides: Partial<IntelligemsReportingIdentity> = {},
): IntelligemsReportingIdentity {
  return {
    campaignName: "EYEGEL_META_USA_20260324",
    adGroupName: "VARIANT_EGTE4008",
    amazonAttributionKey: "EYEGEL_META_USA_20260324::VARIANT_EGTE4008",
    canonicalAdGroupKey: "meta|variant",
    productSlug: "eye_gel",
    channelSlug: "meta",
    countryCode: "USA",
    ...overrides,
  };
}

function replaceVariant(
  input: IntelligemsAutomationEligibilityInput,
  overrides: Partial<IntelligemsEligibilityMemberInput>,
): IntelligemsEligibilityMemberInput[] {
  return input.members.map((member) =>
    member.isControl ? member : { ...member, ...overrides },
  );
}
