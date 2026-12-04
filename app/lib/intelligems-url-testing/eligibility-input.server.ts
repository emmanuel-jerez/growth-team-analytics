import { buildAmazonAttributionMemberKey } from "../cro-split-tests/cro-split-test-validation";
import type {
  CroSplitTest,
  IntelligemsExperienceDisposition,
  IntelligemsMemberResolutionObservation,
  IntelligemsSplitUrlMember,
  MetaAdGroupUrlMapping,
} from "../db/db.types";
import { normalizeDestinationUrl } from "../ingest/meta-creative-url.server";
import { pacificDateString } from "../time/marketplace-date.server";
import { attributionCrosswalkRequestKey } from "./attribution-crosswalk.server";
import type {
  AttributionCrosswalkRequest,
  AttributionCrosswalkResolution,
} from "./attribution-crosswalk.types";
import type { IntelligemsAutomationCandidate } from "./automatic-reconciliation.types";
import type {
  IntelligemsAutomationEligibilityInput,
  IntelligemsControlMappingResolution,
  IntelligemsEligibilityLocalTest,
  IntelligemsEligibilityMemberInput,
  IntelligemsMemberIdentityResolution,
} from "./eligibility.server";

/** The prefetched rows one candidate's eligibility input is folded from. */
export interface IntelligemsEligibilityInputSources {
  members: readonly IntelligemsSplitUrlMember[];
  observationsByMember: ReadonlyMap<
    string,
    IntelligemsMemberResolutionObservation[]
  >;
  dispositionHistory: readonly IntelligemsExperienceDisposition[];
  mappings: readonly MetaAdGroupUrlMapping[];
  localTests: readonly CroSplitTest[];
  crosswalkResolutions: ReadonlyMap<string, AttributionCrosswalkResolution>;
  today: string;
}

/**
 * Folds one candidate's prefetched rows into its eligibility input. Pure by
 * construction: the batch loader hoists every read, and this decides nothing
 * that needs another one.
 */
export function buildIntelligemsEligibilityInput(
  candidate: IntelligemsAutomationCandidate,
  sources: IntelligemsEligibilityInputSources,
): IntelligemsAutomationEligibilityInput {
  const controlMapping = resolveControlMapping(sources.mappings, {
    members: sources.members,
    evaluationDate:
      candidate.startedAt === null
        ? sources.today
        : pacificDateString(candidate.startedAt),
  });
  return {
    experienceId: candidate.experienceId,
    type: candidate.type,
    status: candidate.status,
    disposition: dispositionValue(sources.dispositionHistory[0] ?? null),
    members: sources.members.map((member): IntelligemsEligibilityMemberInput =>
      eligibilityMember(
        member,
        sources.observationsByMember.get(
          intelligemsMemberSourceKey(member.variationId, member.redirectId),
        ) ?? [],
        sources.crosswalkResolutions,
      ),
    ),
    controlMapping,
    localTests: selectEligibilityLocalTests(sources.localTests, {
      candidate,
      members: sources.members,
      controlMapping,
      today: sources.today,
    }),
  };
}

/**
 * The crosswalk lookups a member set needs, deduped by the batch resolver.
 * Planning these before any resolution is what lets them be batched.
 */
export function collectIntelligemsCrosswalkRequests(
  members: readonly IntelligemsSplitUrlMember[],
  observationsByMember: ReadonlyMap<
    string,
    IntelligemsMemberResolutionObservation[]
  >,
): AttributionCrosswalkRequest[] {
  const requests: AttributionCrosswalkRequest[] = [];
  for (const member of members) {
    const evidence = selectMemberIdentityEvidence(
      observationsByMember.get(
        intelligemsMemberSourceKey(member.variationId, member.redirectId),
      ) ?? [],
    );
    if (evidence.kind === "crosswalk") {
      requests.push({
        attributionTag: evidence.attributionTag,
        observedAt: evidence.observedAt,
      });
    }
  }
  return requests;
}

function eligibilityMember(
  member: IntelligemsSplitUrlMember,
  observations: readonly IntelligemsMemberResolutionObservation[],
  crosswalkResolutions: ReadonlyMap<string, AttributionCrosswalkResolution>,
): IntelligemsEligibilityMemberInput {
  return {
    variationId: member.variationId,
    redirectId: member.redirectId,
    variationName: member.variationName,
    isControl: member.isControl,
    skip: member.skip,
    effectiveUrl:
      member.isControl && member.skip === true
        ? member.normalizedOriginUrl
        : member.normalizedDestinationUrl,
    splitPercentage: member.splitPercentage,
    identityResolution: memberIdentityResolution(
      observations,
      crosswalkResolutions,
    ),
  };
}

function memberIdentityResolution(
  observations: readonly IntelligemsMemberResolutionObservation[],
  crosswalkResolutions: ReadonlyMap<string, AttributionCrosswalkResolution>,
): IntelligemsMemberIdentityResolution {
  const evidence = selectMemberIdentityEvidence(observations);
  if (evidence.kind === "status") return { status: evidence.status };

  const crosswalk = crosswalkResolutions.get(
    attributionCrosswalkRequestKey(evidence),
  );
  if (crosswalk === undefined || crosswalk.status === "blocked") {
    return {
      status:
        crosswalk?.errorCode === "crosswalk_conflict" ||
        crosswalk?.errorCode === "reporting_identity_conflict"
          ? "conflicting_reporting_identity"
          : "missing_reporting_identity",
    };
  }
  return {
    status: "resolved",
    identity: {
      campaignName: crosswalk.campaignName,
      adGroupName: crosswalk.adGroupName,
      amazonAttributionKey: crosswalk.amazonAttributionKey,
      canonicalAdGroupKey: crosswalk.canonicalAdGroupKey,
      productSlug: crosswalk.productSlug,
      channelSlug: crosswalk.channelSlug,
      countryCode: crosswalk.countryCode,
    },
  };
}

type IntelligemsMemberIdentityEvidence =
  | {
      kind: "status";
      status: Exclude<
        IntelligemsMemberIdentityResolution["status"],
        "resolved"
      >;
    }
  | ({ kind: "crosswalk" } & AttributionCrosswalkRequest);

/**
 * Decides, from stored observations alone, whether a member's identity is
 * already settled or still needs one crosswalk lookup. Splitting this out is
 * what lets the lookups be batched.
 */
function selectMemberIdentityEvidence(
  observations: readonly IntelligemsMemberResolutionObservation[],
): IntelligemsMemberIdentityEvidence {
  const latest = observations[0];
  const successfulIndex = observations.findIndex(
    (observation) =>
      observation.liveCapture &&
      (observation.captureStatus === "captured_tag" ||
        observation.captureStatus === "report_resolved"),
  );
  const ambiguityIndex = observations.findIndex(
    (observation) => observation.errorCode === "ambiguous_attribution_tags",
  );
  if (
    ambiguityIndex >= 0 &&
    (successfulIndex < 0 || ambiguityIndex < successfulIndex)
  ) {
    return { kind: "status", status: "ambiguous_attribution_tags" };
  }
  const successful =
    successfulIndex < 0 ? undefined : observations[successfulIndex];
  if (successful === undefined) {
    if (latest?.errorCode === "no_attribution_link") {
      return { kind: "status", status: "missing_attribution_tag" };
    }
    if (latest?.captureStatus === "failed") {
      return { kind: "status", status: "capture_failed" };
    }
    return { kind: "status", status: "missing_live_evidence" };
  }
  if (successful.attributionTag === null) {
    return { kind: "status", status: "missing_attribution_tag" };
  }
  return {
    kind: "crosswalk",
    attributionTag: successful.attributionTag,
    observedAt: successful.observedAt,
  };
}

function resolveControlMapping(
  mappings: readonly MetaAdGroupUrlMapping[],
  input: {
    members: readonly IntelligemsSplitUrlMember[];
    evaluationDate: string;
  },
): IntelligemsControlMappingResolution {
  const controls = input.members.filter((member) => member.isControl);
  const control = controls[0];
  const controlUrl =
    controls.length === 1
      ? (control?.normalizedOriginUrl ??
        control?.normalizedDestinationUrl ??
        null)
      : null;
  if (controlUrl === null) return { status: "missing" };

  const normalizedMatches = mappings.filter(
    (mapping) =>
      mapping.effectiveFrom <= input.evaluationDate &&
      normalizeDestinationUrl(mapping.destinationUrl) === controlUrl,
  );
  const latestEffectiveFrom = normalizedMatches[0]?.effectiveFrom;
  if (latestEffectiveFrom === undefined) return { status: "missing" };
  const latest = normalizedMatches.filter(
    (mapping) => mapping.effectiveFrom === latestEffectiveFrom,
  );
  if (latest.length !== 1) return { status: "ambiguous" };
  const mapping = latest[0];
  if (mapping === undefined) return { status: "missing" };
  if (mapping.destinationUrl !== controlUrl) return { status: "non_exact" };
  return {
    status: "matched",
    controlUrl,
    identity: {
      campaignName: mapping.campaignName,
      adGroupName: mapping.adGroupName,
      amazonAttributionKey: buildAmazonAttributionMemberKey({
        campaignName: mapping.campaignName,
        adGroupName: mapping.adGroupName,
      }),
      canonicalAdGroupKey: mapping.canonicalAdGroupKey,
      productSlug: mapping.productSlug,
      channelSlug: mapping.channelSlug,
      countryCode: mapping.countryCode,
    },
  };
}

function selectEligibilityLocalTests(
  rows: readonly CroSplitTest[],
  input: {
    candidate: IntelligemsAutomationCandidate;
    members: readonly IntelligemsSplitUrlMember[];
    controlMapping: IntelligemsControlMappingResolution;
    today: string;
  },
): IntelligemsEligibilityLocalTest[] {
  const control = input.members.find((member) => member.isControl);
  const controlUrl =
    control?.normalizedOriginUrl ?? control?.normalizedDestinationUrl ?? null;
  const startsOn =
    input.candidate.startedAt === null
      ? input.today
      : pacificDateString(input.candidate.startedAt);
  const endsOn =
    input.candidate.endedAt === null
      ? null
      : pacificDateString(input.candidate.endedAt);
  return rows.flatMap((test): IntelligemsEligibilityLocalTest[] => {
    const linkedByExperienceId =
      test.intelligemsExperienceId === input.candidate.experienceId;
    const overlaps =
      test.status !== "archived" &&
      input.controlMapping.status === "matched" &&
      controlUrl !== null &&
      test.intelligemsExperienceId === null &&
      test.controlUrl === controlUrl &&
      test.productSlug === input.controlMapping.identity.productSlug &&
      test.channelSlug === input.controlMapping.identity.channelSlug &&
      dateWindowsOverlap(test, startsOn, endsOn);
    if (!linkedByExperienceId && !overlaps) return [];
    return [
      {
        id: test.id,
        version: test.version,
        status: test.status,
        winnerMemberId: test.winnerMemberId,
        linkedByExperienceId,
      },
    ];
  });
}

function dispositionValue(
  disposition: IntelligemsExperienceDisposition | null,
): "default" | "ignored" | "excluded_non_attribution" {
  if (
    disposition?.disposition === "ignored" ||
    disposition?.disposition === "excluded_non_attribution"
  ) {
    return disposition.disposition;
  }
  return "default";
}

function dateWindowsOverlap(
  test: CroSplitTest,
  startsOn: string,
  endsOn: string | null,
): boolean {
  const testEnd = test.endsOn ?? "9999-12-31";
  const candidateEnd = endsOn ?? "9999-12-31";
  return test.startsOn <= candidateEnd && testEnd >= startsOn;
}

export function intelligemsMemberSourceKey(
  variationId: string | null,
  redirectId: string | null,
): string {
  return `${variationId ?? ""}\u0000${redirectId ?? ""}`;
}

export function groupIntelligemsRowsBy<Row>(
  rows: readonly Row[],
  keyOf: (row: Row) => string,
): ReadonlyMap<string, Row[]> {
  const grouped = new Map<string, Row[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const bucket = grouped.get(key) ?? [];
    bucket.push(row);
    grouped.set(key, bucket);
  }
  return grouped;
}
