import type { IntelligemsExperienceDispositionValue } from "./resolution-state.types";
import type { IntelligemsAutomationReasonCode } from "./resolution-state.types";

export interface IntelligemsReportingIdentity {
  campaignName: string;
  adGroupName: string;
  amazonAttributionKey: string;
  canonicalAdGroupKey: string;
  productSlug: string;
  channelSlug: string;
  countryCode: string;
}

export type IntelligemsMemberIdentityResolution =
  | {
      status: "resolved";
      identity: IntelligemsReportingIdentity;
    }
  | {
      status:
        | "missing_live_evidence"
        | "capture_failed"
        | "ambiguous_attribution_tags"
        | "missing_attribution_tag"
        | "missing_reporting_identity"
        | "conflicting_reporting_identity";
    };

export interface IntelligemsEligibilityMemberInput {
  variationId: string;
  redirectId: string;
  variationName: string;
  isControl: boolean;
  skip: boolean | null;
  effectiveUrl: string | null;
  splitPercentage: string | null;
  identityResolution: IntelligemsMemberIdentityResolution;
}

export type IntelligemsControlMappingResolution =
  | {
      status: "matched";
      controlUrl: string;
      identity: IntelligemsReportingIdentity;
    }
  | {
      status: "missing" | "ambiguous" | "non_exact";
    };

export interface IntelligemsEligibilityLocalTest {
  id: string;
  version: number;
  status: string;
  winnerMemberId: string | null;
  linkedByExperienceId: boolean;
}

export interface IntelligemsAutomationEligibilityInput {
  experienceId: string;
  type: string;
  status: string;
  disposition: IntelligemsExperienceDispositionValue;
  members: readonly IntelligemsEligibilityMemberInput[];
  controlMapping: IntelligemsControlMappingResolution;
  localTests: readonly IntelligemsEligibilityLocalTest[];
}

export interface IntelligemsEligibleMember {
  variationId: string;
  redirectId: string;
  variationName: string;
  role: "control" | "variant";
  effectiveUrl: string;
  splitPercentage: string | null;
  identity: IntelligemsReportingIdentity;
}

export type IntelligemsAutomationEligibilityDecision =
  | {
      status: "eligible";
      productSlug: string;
      channelSlug: string;
      countryCode: string;
      controlUrl: string;
      members: IntelligemsEligibleMember[];
      targetTest: IntelligemsEligibilityLocalTest | null;
    }
  | {
      status: "ineligible";
      result: "blocked" | "ignored" | "excluded";
      reasonCode: IntelligemsAutomationReasonCode;
      message: string;
    };

const CONTENT_URL_EXPERIENCE_TYPE = "content/url";
const SUPPORTED_LIFECYCLE_STATUSES: ReadonlySet<string> = new Set([
  "started",
  "ended",
]);

export function evaluateIntelligemsAutomationEligibility(
  input: IntelligemsAutomationEligibilityInput,
): IntelligemsAutomationEligibilityDecision {
  if (input.type !== CONTENT_URL_EXPERIENCE_TYPE) {
    return blocked(
      "unsupported_experience_type",
      `Intelligems experience type ${input.type} is not supported.`,
    );
  }
  if (!SUPPORTED_LIFECYCLE_STATUSES.has(input.status)) {
    return blocked(
      "unsupported_lifecycle_status",
      `Intelligems lifecycle status ${input.status} is not supported.`,
    );
  }
  if (input.disposition === "ignored") {
    return {
      status: "ineligible",
      result: "ignored",
      reasonCode: "ignored",
      message: "The Intelligems experience is explicitly ignored.",
    };
  }
  if (input.disposition === "excluded_non_attribution") {
    return {
      status: "ineligible",
      result: "excluded",
      reasonCode: "excluded_non_attribution",
      message:
        "The Intelligems experience is explicitly excluded from Attribution reporting.",
    };
  }

  const controls = input.members.filter((member) => member.isControl);
  if (controls.length !== 1) {
    return blocked(
      "invalid_control_count",
      "Automatic reconciliation requires exactly one Intelligems control member.",
    );
  }
  const variants = input.members.filter((member) => !member.isControl);
  if (variants.length === 0) {
    return blocked(
      "missing_variant",
      "Automatic reconciliation requires at least one Intelligems variant member.",
    );
  }

  for (const member of variants) {
    if (member.skip === true) {
      return blocked(
        "skipped_non_control",
        `${member.variationName} is a skipped non-control member.`,
      );
    }
  }
  for (const member of input.members) {
    if (member.effectiveUrl === null) {
      return blocked(
        "missing_effective_url",
        `${member.variationName} has no effective URL.`,
      );
    }
  }

  const effectiveUrls = input.members.map((member) => member.effectiveUrl);
  if (new Set(effectiveUrls).size !== effectiveUrls.length) {
    return blocked(
      "duplicate_member_destination",
      "Intelligems members must have distinct effective URLs.",
    );
  }

  if (input.controlMapping.status !== "matched") {
    if (input.controlMapping.status === "ambiguous") {
      return blocked(
        "ambiguous_control_mapping",
        "Multiple effective Meta mappings exactly match the control URL.",
      );
    }
    if (input.controlMapping.status === "non_exact") {
      return blocked(
        "non_exact_control_mapping",
        "The control Meta mapping matches only after URL normalization.",
      );
    }
    return blocked(
      "missing_control_mapping",
      "No effective Meta mapping exactly matches the control URL.",
    );
  }

  const control = controls[0];
  if (control === undefined || control.effectiveUrl === null) {
    return blocked(
      "missing_effective_url",
      "The Intelligems control has no effective URL.",
    );
  }
  const controlIdentity = input.controlMapping.identity;
  if (control.effectiveUrl !== input.controlMapping.controlUrl) {
    return blocked(
      "missing_control_mapping",
      "The effective control member URL does not exactly match the mapped control URL.",
    );
  }
  const eligibleMembers: IntelligemsEligibleMember[] = [];
  for (const member of input.members) {
    if (member.effectiveUrl === null) {
      return blocked(
        "missing_effective_url",
        `${member.variationName} has no effective URL.`,
      );
    }
    const identity =
      member.isControl && member.skip === true
        ? controlIdentity
        : resolvedIdentity(member);
    if ("reasonCode" in identity) {
      return blocked(identity.reasonCode, identity.message);
    }
    if (member.isControl && !sameReportingIdentity(identity, controlIdentity)) {
      return blocked(
        "conflicting_reporting_identity",
        "The captured control identity conflicts with its exact Meta mapping.",
      );
    }
    if (!sameAnalyticsDimensions(identity, controlIdentity)) {
      return blocked(
        "conflicting_analytics_dimensions",
        `${member.variationName} resolves outside the control product, channel, or country.`,
      );
    }
    eligibleMembers.push({
      variationId: member.variationId,
      redirectId: member.redirectId,
      variationName: member.variationName,
      role: member.isControl ? "control" : "variant",
      effectiveUrl: member.effectiveUrl,
      splitPercentage: member.splitPercentage,
      identity,
    });
  }

  const linkedTests = input.localTests.filter(
    (test) => test.linkedByExperienceId,
  );
  if (linkedTests.length > 1) {
    return blocked(
      "duplicate_local_test",
      "Multiple local CRO tests are linked to the Intelligems experience.",
    );
  }
  const targetTest = linkedTests[0] ?? null;
  const unlinkedTests = input.localTests.filter(
    (test) => !test.linkedByExperienceId,
  );
  if (unlinkedTests.length > 0) {
    return blocked(
      "duplicate_local_test",
      "A local CRO test overlaps the Intelligems experience without its stable source link.",
    );
  }
  if (targetTest?.status === "archived") {
    return blocked(
      "archived_local_test",
      "The linked CRO split test is archived and cannot be reconciled automatically.",
    );
  }
  if (targetTest !== null && targetTest.winnerMemberId !== null) {
    return blocked(
      "winner_protected",
      "The linked CRO split test already has a winner decision.",
    );
  }

  return {
    status: "eligible",
    productSlug: controlIdentity.productSlug,
    channelSlug: controlIdentity.channelSlug,
    countryCode: controlIdentity.countryCode,
    controlUrl: input.controlMapping.controlUrl,
    members: eligibleMembers,
    targetTest,
  };
}

function resolvedIdentity(member: IntelligemsEligibilityMemberInput):
  | IntelligemsReportingIdentity
  | {
      reasonCode: IntelligemsAutomationReasonCode;
      message: string;
    } {
  if (member.identityResolution.status === "resolved") {
    return member.identityResolution.identity;
  }
  return {
    reasonCode: member.identityResolution.status,
    message: `${member.variationName} is blocked by ${member.identityResolution.status}.`,
  };
}

function sameReportingIdentity(
  left: IntelligemsReportingIdentity,
  right: IntelligemsReportingIdentity,
): boolean {
  return (
    left.amazonAttributionKey === right.amazonAttributionKey &&
    left.campaignName === right.campaignName &&
    left.adGroupName === right.adGroupName &&
    left.canonicalAdGroupKey === right.canonicalAdGroupKey
  );
}

function sameAnalyticsDimensions(
  left: IntelligemsReportingIdentity,
  right: IntelligemsReportingIdentity,
): boolean {
  return (
    left.productSlug === right.productSlug &&
    left.channelSlug === right.channelSlug &&
    left.countryCode === right.countryCode
  );
}

function blocked(
  reasonCode: IntelligemsAutomationReasonCode,
  message: string,
): IntelligemsAutomationEligibilityDecision {
  return { status: "ineligible", result: "blocked", reasonCode, message };
}
