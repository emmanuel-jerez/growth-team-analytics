import { describe, expect, it } from "vitest";

import {
  buildControlMappingsByExperienceId,
  buildIntelligemsCroAdGroupAnnotations,
} from "./ad-group-annotations.server";
import type {
  IntelligemsExperienceUrlComparison,
  IntelligemsUrlComparisonMemberRow,
  IntelligemsUrlMappingComparison,
  MatchedCroSplitTestMember,
  MatchedMetaAdGroupUrlMapping,
} from "./comparison.types";

const EXPERIENCE_ID = "exp-intelligems";
const CONTROL_URL = "https://amazon.beautyco.example/control";
const VARIANT_URL = "https://amazon.beautyco.example/variant";
const CONTROL_KEY = "NECKCREAM_META_USA_20260701|CONTROL";
const VARIANT_KEY = "NECKCREAM_META_USA_20260701|VARIANT";

describe("buildIntelligemsCroAdGroupAnnotations", () => {
  it("labels control and variant ad groups from Intelligems URL members", () => {
    const controlMapping = metaMapping({
      destinationUrl: CONTROL_URL,
      canonicalAdGroupKey: CONTROL_KEY,
      adGroupName: "TOF_ENGLISH_7 REASONS WHY",
    });
    const variantMapping = metaMapping({
      destinationUrl: VARIANT_URL,
      canonicalAdGroupKey: VARIANT_KEY,
      adGroupName: "TOF_ENGLISH_7 REASONS WHY_CONTROL FOR TEST NEW",
    });
    const comparison = comparisonForExperiences([
      experienceForRows([
        memberRow({
          memberId: "member-control",
          variationName: "Control",
          isControl: true,
          destinationUrl: CONTROL_URL,
          normalizedDestinationUrl: CONTROL_URL,
          metaMapping: controlMapping,
        }),
        memberRow({
          memberId: "member-variant",
          variationName: "Variant",
          destinationUrl: VARIANT_URL,
          normalizedDestinationUrl: VARIANT_URL,
          metaMapping: variantMapping,
        }),
      ]),
    ]);

    expect(
      buildIntelligemsCroAdGroupAnnotations({
        comparison,
        controlMappingsByExperienceId: new Map([
          [EXPERIENCE_ID, controlMapping],
        ]),
        query: { since: "2026-07-01", until: "2026-07-31" },
      }),
    ).toEqual({
      [CONTROL_KEY]: [
        {
          testId: EXPERIENCE_ID,
          testName: "Intelligems LP test",
          testStatus: "active",
          memberId: "member-control",
          memberRole: "control",
          isWinner: false,
          winnerMemberId: null,
          winnerEffectiveDate: null,
          winnerChosenAt: null,
        },
      ],
      [VARIANT_KEY]: [
        {
          testId: EXPERIENCE_ID,
          testName: "Intelligems LP test",
          testStatus: "active",
          memberId: "member-variant",
          memberRole: "variant",
          isWinner: false,
          winnerMemberId: null,
          winnerEffectiveDate: null,
          winnerChosenAt: null,
        },
      ],
    });
  });

  it("ignores stale local CRO member roles when labeling Intelligems variants", () => {
    const variantMapping = metaMapping({
      destinationUrl: VARIANT_URL,
      canonicalAdGroupKey: VARIANT_KEY,
    });
    const comparison = comparisonForExperiences([
      experienceForRows([
        memberRow({
          memberId: "member-variant",
          destinationUrl: VARIANT_URL,
          normalizedDestinationUrl: VARIANT_URL,
          metaMapping: variantMapping,
          matchedCroSplitTestMember: localMember({ role: "control" }),
        }),
      ]),
    ]);

    const annotations = buildIntelligemsCroAdGroupAnnotations({
      comparison,
      controlMappingsByExperienceId: new Map(),
      query: { since: "2026-07-01", until: "2026-07-31" },
    });

    expect(annotations[VARIANT_KEY]?.[0]?.memberRole).toBe("variant");
  });

  it("skips ambiguous Meta ad-group mappings instead of guessing a label", () => {
    const primaryMapping = metaMapping({
      destinationUrl: VARIANT_URL,
      canonicalAdGroupKey: VARIANT_KEY,
    });
    const duplicateMapping = metaMapping({
      destinationUrl: VARIANT_URL,
      canonicalAdGroupKey: `${VARIANT_KEY}_DUPLICATE`,
    });
    const comparison = comparisonForExperiences([
      experienceForRows([
        memberRow({
          memberId: "member-variant",
          destinationUrl: VARIANT_URL,
          normalizedDestinationUrl: VARIANT_URL,
          metaMapping: primaryMapping,
          metaMappings: [primaryMapping, duplicateMapping],
        }),
      ]),
    ]);

    expect(
      buildIntelligemsCroAdGroupAnnotations({
        comparison,
        controlMappingsByExperienceId: new Map(),
        query: { since: "2026-07-01", until: "2026-07-31" },
      }),
    ).toEqual({});
  });
});

describe("buildControlMappingsByExperienceId", () => {
  it("selects the latest exact mapping effective at each experience start", () => {
    const comparison = comparisonForExperiences([
      experienceForRows([
        memberRow({
          memberId: "member-control",
          destinationUrl: CONTROL_URL,
          normalizedDestinationUrl: CONTROL_URL,
          isControl: true,
        }),
      ]),
    ]);
    const historical = metaMapping({
      destinationUrl: CONTROL_URL,
      canonicalAdGroupKey: `${CONTROL_KEY}_HISTORICAL`,
      effectiveFrom: "2026-06-01",
    });
    const effectiveAtStart = metaMapping({
      destinationUrl: CONTROL_URL,
      canonicalAdGroupKey: CONTROL_KEY,
      effectiveFrom: "2026-07-01",
    });
    const future = metaMapping({
      destinationUrl: CONTROL_URL,
      canonicalAdGroupKey: `${CONTROL_KEY}_FUTURE`,
      effectiveFrom: "2026-07-02",
    });
    const normalizedOnly = metaMapping({
      destinationUrl: `${CONTROL_URL}/`,
      canonicalAdGroupKey: `${CONTROL_KEY}_NORMALIZED_ONLY`,
      effectiveFrom: "2026-07-01",
    });

    const mappings = buildControlMappingsByExperienceId(
      comparison,
      [future, historical, normalizedOnly, effectiveAtStart],
      { since: "2026-07-01", until: "2026-07-31" },
    );

    expect(mappings.get(EXPERIENCE_ID)).toEqual(effectiveAtStart);
  });
});

function comparisonForExperiences(
  experiences: readonly IntelligemsExperienceUrlComparison[],
): IntelligemsUrlMappingComparison {
  const rows = experiences.flatMap(
    (experience: IntelligemsExperienceUrlComparison) => experience.rows,
  );
  return {
    experiences: [...experiences],
    rows,
    totals: {
      experienceCount: experiences.length,
      rowCount: rows.length,
      mismatchedRowCount: 0,
      suggestedActionCount: 0,
    },
  };
}

function experienceForRows(
  rows: readonly IntelligemsUrlComparisonMemberRow[],
): IntelligemsExperienceUrlComparison {
  return {
    experienceId: EXPERIENCE_ID,
    name: "Intelligems LP test",
    type: "content/url",
    status: "started",
    startedOn: "2026-07-01",
    endedOn: null,
    fetchedAt: new Date("2026-07-01T12:00:00.000Z"),
    rows: [...rows],
    mismatchReasons: [],
    suggestedActions: [],
  };
}

function memberRow(overrides: {
  memberId: string;
  destinationUrl: string;
  normalizedDestinationUrl: string;
  variationName?: string | undefined;
  isControl?: boolean | undefined;
  metaMapping?: MatchedMetaAdGroupUrlMapping | null | undefined;
  metaMappings?: readonly MatchedMetaAdGroupUrlMapping[] | undefined;
  matchedCroSplitTestMember?: MatchedCroSplitTestMember | null | undefined;
}): IntelligemsUrlComparisonMemberRow {
  const metaMapping = overrides.metaMapping ?? null;
  return {
    kind: "intelligems_member",
    experienceId: EXPERIENCE_ID,
    experienceName: "Intelligems LP test",
    experienceType: "content/url",
    experienceStatus: "started",
    startedOn: "2026-07-01",
    endedOn: null,
    memberId: overrides.memberId,
    variationId: `${overrides.memberId}-variation`,
    redirectId: `${overrides.memberId}-redirect`,
    variationName: overrides.variationName ?? "Variant",
    isControl: overrides.isControl ?? false,
    splitPercentage: "50.00",
    originUrl: CONTROL_URL,
    destinationUrl: overrides.destinationUrl,
    normalizedOriginUrl: CONTROL_URL,
    normalizedDestinationUrl: overrides.normalizedDestinationUrl,
    matchedDestinationUrlMapping: null,
    matchedDestinationUrlMappings: [],
    matchedMetaAdGroupUrlMapping: metaMapping,
    matchedMetaAdGroupUrlMappings:
      overrides.metaMappings === undefined
        ? metaMapping === null
          ? []
          : [metaMapping]
        : [...overrides.metaMappings],
    matchedCroSplitTest: null,
    matchedCroSplitTestMember: overrides.matchedCroSplitTestMember ?? null,
    mismatchReasons: [],
    suggestedActions: [],
  };
}

function metaMapping(overrides: {
  destinationUrl: string;
  canonicalAdGroupKey: string;
  adGroupName?: string | undefined;
  effectiveFrom?: string | undefined;
}): MatchedMetaAdGroupUrlMapping {
  return {
    channelSlug: "meta",
    destinationUrl: overrides.destinationUrl,
    effectiveFrom: overrides.effectiveFrom ?? "2026-07-01",
    campaignName: "NECKCREAM_META_USA_20260701",
    adGroupName: overrides.adGroupName ?? "Variant ad group",
    canonicalAdGroupKey: overrides.canonicalAdGroupKey,
    productSlug: "neck_cream",
    countryCode: "USA",
    label: null,
    uniqueUrlId: null,
  };
}

function localMember(overrides: {
  role: MatchedCroSplitTestMember["role"];
}): MatchedCroSplitTestMember {
  return {
    id: "local-member",
    testId: "local-test",
    role: overrides.role,
    destinationUrl: VARIANT_URL,
    splitPercentage: "50.00",
    amazonAttributionCampaignName: "NECKCREAM_META_USA_20260701",
    amazonAttributionAdGroupName: "Stale local role",
    canonicalAdGroupKey: VARIANT_KEY,
  };
}
