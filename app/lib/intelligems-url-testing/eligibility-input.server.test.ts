import { describe, expect, it } from "vitest";

import type {
  CroSplitTest,
  IntelligemsExperienceDisposition,
  IntelligemsMemberResolutionObservation,
  IntelligemsSplitUrlMember,
  MetaAdGroupUrlMapping,
} from "../db/db.types";
import { attributionCrosswalkRequestKey } from "./attribution-crosswalk.server";
import type { AttributionCrosswalkResolution } from "./attribution-crosswalk.types";
import type { IntelligemsAutomationCandidate } from "./automatic-reconciliation.types";
import {
  buildIntelligemsEligibilityInput,
  collectIntelligemsCrosswalkRequests,
  groupIntelligemsRowsBy,
  intelligemsMemberSourceKey,
  type IntelligemsEligibilityInputSources,
} from "./eligibility-input.server";

const EXPERIENCE_ID = "exp-1";
const CONTROL_URL = "https://example.com/control";
const VARIANT_URL = "https://example.com/variant";
const TAG = "maas_adg_eligibility_input";
const OBSERVED_AT = new Date("2026-07-20T12:00:00.000Z");
const IDENTITY = {
  campaignName: "EYEGEL_META_USA_20260324",
  adGroupName: "EGTE4002",
  amazonAttributionKey: "EYEGEL_META_USA_20260324::EGTE4002",
  canonicalAdGroupKey: "EYEGEL_META_USA_20260324|EGTE4002",
  productSlug: "eye_gel",
  channelSlug: "meta",
  countryCode: "USA",
};

describe("buildIntelligemsEligibilityInput", () => {
  it("resolves a member identity from a prefetched crosswalk resolution", () => {
    const input = buildIntelligemsEligibilityInput(
      candidate(),
      sources({
        crosswalkResolutions: resolutions(resolvedCrosswalk()),
      }),
    );

    expect(input.members).toHaveLength(2);
    expect(input.members[0]).toMatchObject({
      variationId: "control",
      isControl: true,
      // A skipped control reports its origin URL, not its destination.
      effectiveUrl: CONTROL_URL,
      identityResolution: { status: "missing_live_evidence" },
    });
    expect(input.members[1]).toMatchObject({
      variationId: "variant",
      effectiveUrl: VARIANT_URL,
      identityResolution: { status: "resolved", identity: IDENTITY },
    });
  });

  it.each([
    ["crosswalk_conflict", "conflicting_reporting_identity"],
    ["reporting_identity_conflict", "conflicting_reporting_identity"],
    ["crosswalk_missing", "missing_reporting_identity"],
    ["crosswalk_inactive", "missing_reporting_identity"],
  ] as const)(
    "maps a %s crosswalk block to %s",
    (errorCode, expectedStatus) => {
      const input = buildIntelligemsEligibilityInput(
        candidate(),
        sources({
          crosswalkResolutions: resolutions({
            status: "blocked",
            attributionTag: TAG,
            errorCode,
          }),
        }),
      );

      expect(input.members[1]?.identityResolution).toEqual({
        status: expectedStatus,
      });
    },
  );

  it("treats a crosswalk resolution the batch never returned as missing", () => {
    const input = buildIntelligemsEligibilityInput(
      candidate(),
      sources({ crosswalkResolutions: new Map() }),
    );

    expect(input.members[1]?.identityResolution).toEqual({
      status: "missing_reporting_identity",
    });
  });

  it.each([
    [
      "an ambiguity newer than the last success",
      [
        observation({
          captureStatus: "failed",
          errorCode: "ambiguous_attribution_tags",
        }),
        observation({ captureStatus: "captured_tag", attributionTag: TAG }),
      ],
      "ambiguous_attribution_tags",
    ],
    [
      "a missing attribution link",
      [
        observation({
          captureStatus: "failed",
          errorCode: "no_attribution_link",
        }),
      ],
      "missing_attribution_tag",
    ],
    [
      "a failed capture",
      [observation({ captureStatus: "failed", errorCode: "http_error" })],
      "capture_failed",
    ],
    [
      "a success carrying no tag",
      [observation({ captureStatus: "captured_tag", attributionTag: null })],
      "missing_attribution_tag",
    ],
    [
      "a capture that was not live",
      [
        observation({
          captureStatus: "captured_tag",
          attributionTag: TAG,
          liveCapture: false,
        }),
      ],
      "missing_live_evidence",
    ],
  ])("reports %s without a crosswalk lookup", (_, observations, expected) => {
    const variantKey = intelligemsMemberSourceKey("variant", "variant");
    const observationsByMember = new Map([[variantKey, observations]]);

    expect(
      collectIntelligemsCrosswalkRequests(members(), observationsByMember),
    ).toEqual([]);
    expect(
      buildIntelligemsEligibilityInput(
        candidate(),
        sources({ observationsByMember, crosswalkResolutions: new Map() }),
      ).members[1]?.identityResolution,
    ).toEqual({ status: expected });
  });

  it("keeps an older ambiguity from overriding a newer success", () => {
    // Observations arrive newest-first, so a success ahead of the ambiguity
    // means the ambiguity was already resolved.
    const variantKey = intelligemsMemberSourceKey("variant", "variant");
    const observationsByMember = new Map([
      [
        variantKey,
        [
          observation({ captureStatus: "captured_tag", attributionTag: TAG }),
          observation({
            captureStatus: "failed",
            errorCode: "ambiguous_attribution_tags",
          }),
        ],
      ],
    ]);

    expect(
      collectIntelligemsCrosswalkRequests(members(), observationsByMember),
    ).toEqual([{ attributionTag: TAG, observedAt: OBSERVED_AT }]);
    expect(
      buildIntelligemsEligibilityInput(
        candidate(),
        sources({
          observationsByMember,
          crosswalkResolutions: resolutions(resolvedCrosswalk()),
        }),
      ).members[1]?.identityResolution,
    ).toMatchObject({ status: "resolved" });
  });

  it("matches the control against the newest mapping effective on the start date", () => {
    const input = buildIntelligemsEligibilityInput(
      candidate(),
      sources({
        mappings: [
          mapping({ effectiveFrom: "2026-07-01" }),
          mapping({ effectiveFrom: "2026-01-01", productSlug: "stale" }),
        ],
      }),
    );

    expect(input.controlMapping).toMatchObject({
      status: "matched",
      controlUrl: CONTROL_URL,
      identity: { productSlug: "eye_gel" },
    });
  });

  it("ignores a mapping that only becomes effective after the start date", () => {
    expect(
      buildIntelligemsEligibilityInput(
        candidate(),
        sources({ mappings: [mapping({ effectiveFrom: "2026-08-01" })] }),
      ).controlMapping,
    ).toEqual({ status: "missing" });
  });

  it("fails closed when two mappings share the newest effective date", () => {
    expect(
      buildIntelligemsEligibilityInput(
        candidate(),
        sources({
          mappings: [
            mapping({ effectiveFrom: "2026-07-01" }),
            mapping({ effectiveFrom: "2026-07-01", adGroupName: "EGTE4003" }),
          ],
        }),
      ).controlMapping,
    ).toEqual({ status: "ambiguous" });
  });

  it("reports a non-exact match when only the normalized URLs agree", () => {
    expect(
      buildIntelligemsEligibilityInput(
        candidate(),
        sources({
          mappings: [
            mapping({
              effectiveFrom: "2026-07-01",
              destinationUrl: `${CONTROL_URL}?utm_source=meta`,
            }),
          ],
        }),
      ).controlMapping,
    ).toEqual({ status: "non_exact" });
  });

  it("refuses to pick a control when the experience has more than one", () => {
    const twoControls = members().map((member) => ({
      ...member,
      isControl: true,
    }));

    expect(
      buildIntelligemsEligibilityInput(
        candidate(),
        sources({
          members: twoControls,
          mappings: [mapping({ effectiveFrom: "2026-07-01" })],
        }),
      ).controlMapping,
    ).toEqual({ status: "missing" });
  });

  it("selects local tests linked by experience id and by overlapping window", () => {
    const input = buildIntelligemsEligibilityInput(
      candidate(),
      sources({
        mappings: [mapping({ effectiveFrom: "2026-07-01" })],
        localTests: [
          localTest({ id: "linked", intelligemsExperienceId: EXPERIENCE_ID }),
          localTest({ id: "overlapping" }),
          localTest({ id: "archived", status: "archived" }),
          localTest({ id: "other-product", productSlug: "neck_cream" }),
          localTest({
            id: "past",
            startsOn: "2026-01-01",
            endsOn: "2026-02-01",
          }),
        ],
      }),
    );

    expect(input.localTests).toEqual([
      expect.objectContaining({ id: "linked", linkedByExperienceId: true }),
      expect.objectContaining({
        id: "overlapping",
        linkedByExperienceId: false,
      }),
    ]);
  });

  it("treats an open-ended local test as overlapping an open-ended candidate", () => {
    const input = buildIntelligemsEligibilityInput(
      { ...candidate(), startedAt: null, endedAt: null },
      sources({
        today: "2026-07-20",
        mappings: [mapping({ effectiveFrom: "2026-07-01" })],
        localTests: [localTest({ id: "open", endsOn: null })],
      }),
    );

    expect(input.localTests).toHaveLength(1);
  });

  it.each([
    ["ignored", "ignored"],
    ["excluded_non_attribution", "excluded_non_attribution"],
    ["default", "default"],
    ["something_else", "default"],
  ])("reads the newest disposition %s as %s", (stored, expected) => {
    const input = buildIntelligemsEligibilityInput(
      candidate(),
      sources({
        dispositionHistory: [
          disposition(stored),
          disposition("excluded_non_attribution"),
        ],
      }),
    );

    expect(input.disposition).toBe(expected);
  });

  it("defaults the disposition when the experience has no history", () => {
    expect(
      buildIntelligemsEligibilityInput(candidate(), sources({})).disposition,
    ).toBe("default");
  });
});

describe("groupIntelligemsRowsBy", () => {
  it("preserves the source order inside each bucket", () => {
    const grouped = groupIntelligemsRowsBy(
      [
        { id: "a", key: "one" },
        { id: "b", key: "two" },
        { id: "c", key: "one" },
      ],
      (row) => row.key,
    );

    expect(grouped.get("one")?.map((row) => row.id)).toEqual(["a", "c"]);
    expect(grouped.get("two")?.map((row) => row.id)).toEqual(["b"]);
    expect(grouped.get("missing")).toBeUndefined();
  });
});

describe("intelligemsMemberSourceKey", () => {
  it("separates the two identifiers so they cannot run together", () => {
    expect(intelligemsMemberSourceKey("a", "b")).not.toBe(
      intelligemsMemberSourceKey("ab", null),
    );
    expect(intelligemsMemberSourceKey("a", "b")).toBe(
      intelligemsMemberSourceKey("a", "b"),
    );
  });
});

function candidate(): IntelligemsAutomationCandidate {
  return {
    experienceId: EXPERIENCE_ID,
    name: "Summer LP test",
    type: "content/url",
    status: "started",
    startedAt: new Date("2026-07-10T12:00:00.000Z"),
    endedAt: new Date("2026-07-30T12:00:00.000Z"),
  };
}

function sources(
  overrides: Partial<IntelligemsEligibilityInputSources>,
): IntelligemsEligibilityInputSources {
  return {
    members: members(),
    observationsByMember: new Map([
      [
        intelligemsMemberSourceKey("variant", "variant"),
        [observation({ captureStatus: "captured_tag", attributionTag: TAG })],
      ],
    ]),
    dispositionHistory: [],
    mappings: [],
    localTests: [],
    crosswalkResolutions: new Map(),
    today: "2026-07-29",
    ...overrides,
  };
}

function members(): IntelligemsSplitUrlMember[] {
  return [
    member({
      variationId: "control",
      redirectId: "control",
      variationName: "Control",
      isControl: true,
      skip: true,
      normalizedDestinationUrl: null,
    }),
    member({
      variationId: "variant",
      redirectId: "variant",
      variationName: "Variant",
      isControl: false,
      skip: false,
    }),
  ];
}

function member(
  overrides: Partial<IntelligemsSplitUrlMember>,
): IntelligemsSplitUrlMember {
  return {
    id: "member-1",
    experienceId: EXPERIENCE_ID,
    variationId: "variant",
    redirectId: "variant",
    variationName: "Variant",
    isControl: false,
    splitPercentage: "50.00",
    displayOrder: 0,
    redirectGroup: null,
    originUrl: CONTROL_URL,
    destinationUrl: VARIANT_URL,
    queryParams: [],
    redirectType: null,
    filterType: null,
    redirectOnce: null,
    skip: false,
    normalizedOriginUrl: CONTROL_URL,
    normalizedDestinationUrl: VARIANT_URL,
    fetchedAt: OBSERVED_AT,
    ingestRunId: "run-1",
    ...overrides,
  };
}

function observation(
  overrides: Partial<IntelligemsMemberResolutionObservation>,
): IntelligemsMemberResolutionObservation {
  return {
    id: "observation-1",
    experienceId: EXPERIENCE_ID,
    variationId: "variant",
    redirectId: "variant",
    ingestRunId: "run-1",
    effectiveUrl: VARIANT_URL,
    captureStatus: "captured_tag",
    urlGeniusUrl: null,
    finalAllowedUrl: null,
    attributionTag: null,
    amazonAttributionCampaignName: null,
    amazonAttributionAdGroupName: null,
    amazonAttributionKey: null,
    canonicalAdGroupKey: null,
    resolutionMethod: null,
    sanitizedEvidence: {},
    observedAt: OBSERVED_AT,
    liveCapture: true,
    errorCode: null,
    createdAt: OBSERVED_AT,
    ...overrides,
  };
}

function mapping(
  overrides: Partial<MetaAdGroupUrlMapping>,
): MetaAdGroupUrlMapping {
  return {
    channelSlug: IDENTITY.channelSlug,
    destinationUrl: CONTROL_URL,
    effectiveFrom: "2026-07-01",
    campaignName: IDENTITY.campaignName,
    adGroupName: IDENTITY.adGroupName,
    canonicalAdGroupKey: IDENTITY.canonicalAdGroupKey,
    productSlug: IDENTITY.productSlug,
    countryCode: IDENTITY.countryCode,
    label: null,
    uniqueUrlId: null,
    ...overrides,
  };
}

function localTest(overrides: Partial<CroSplitTest>): CroSplitTest {
  return {
    id: "cro-1",
    name: "Summer LP test",
    productSlug: IDENTITY.productSlug,
    channelSlug: IDENTITY.channelSlug,
    controlUrl: CONTROL_URL,
    startsOn: "2026-07-01",
    endsOn: "2026-08-01",
    splitNotes: null,
    notes: null,
    intelligemsExperienceId: null,
    status: "active",
    winnerMemberId: null,
    winnerEffectiveDate: null,
    winnerChosenAt: null,
    winnerChosenByClerkUserId: null,
    winnerChosenByEmail: null,
    version: 1,
    createdAt: OBSERVED_AT,
    updatedAt: OBSERVED_AT,
    createdByClerkUserId: null,
    updatedByClerkUserId: null,
    createdByEmail: null,
    updatedByEmail: null,
    ...overrides,
  };
}

function disposition(value: string): IntelligemsExperienceDisposition {
  return {
    id: "disposition-1",
    experienceId: EXPERIENCE_ID,
    disposition: value,
    reason: "Recorded during review.",
    actorKind: "system",
    actorClerkUserId: null,
    actorEmail: null,
    createdAt: OBSERVED_AT,
  };
}

function resolvedCrosswalk(): AttributionCrosswalkResolution {
  return {
    status: "resolved",
    attributionTag: TAG,
    ...IDENTITY,
    channelSlug: "meta",
    countryCode: "USA",
    sourceKind: "amazon_attribution_tag_registry",
    sourceRecordId: "source-1",
    sourceUpdatedAt: null,
    verifiedAt: OBSERVED_AT,
    effectiveFrom: OBSERVED_AT,
    effectiveTo: null,
    effectiveToInferred: false,
  };
}

function resolutions(
  resolution: AttributionCrosswalkResolution,
): ReadonlyMap<string, AttributionCrosswalkResolution> {
  return new Map([
    [
      attributionCrosswalkRequestKey({
        attributionTag: TAG,
        observedAt: OBSERVED_AT,
      }),
      resolution,
    ],
  ]);
}
