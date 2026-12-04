import { asc, eq, ne } from "drizzle-orm";

import type { Database } from "../db";
import {
  croSplitTestMembers,
  croSplitTests,
  destinationUrlMappings,
  intelligemsExperienceSnapshots,
  intelligemsSplitUrlMembers,
  metaAdGroupUrlMappings,
} from "../db/schema";
import { normalizeDestinationUrl } from "../ingest/meta-creative-url.server";
import { pacificDateString } from "../time/marketplace-date.server";
import type {
  CroSplitTestComparisonInput,
  CroSplitTestMemberComparisonInput,
  DestinationUrlMappingComparisonInput,
  IntelligemsExperienceUrlComparison,
  IntelligemsLocalCroMemberGapRow,
  IntelligemsSplitUrlMemberComparisonInput,
  IntelligemsUrlComparisonExperienceInput,
  IntelligemsUrlComparisonMemberRow,
  IntelligemsUrlMappingComparison,
  IntelligemsUrlMappingComparisonInput,
  IntelligemsUrlMismatchReason,
  IntelligemsUrlMismatchReasonCode,
  IntelligemsUrlSuggestedAction,
  IntelligemsUrlSuggestedActionCode,
  MatchedCroSplitTest,
  MatchedCroSplitTestMember,
  MatchedDestinationUrlMapping,
  MatchedMetaAdGroupUrlMapping,
  MetaAdGroupUrlMappingComparisonInput,
} from "./comparison.types";

interface ComparisonIndexes {
  destinationMappingsByUrl: ReadonlyMap<
    string,
    readonly DestinationUrlMappingComparisonInput[]
  >;
  metaAdGroupMappingsByUrl: ReadonlyMap<
    string,
    readonly MetaAdGroupUrlMappingComparisonInput[]
  >;
  croTestsById: ReadonlyMap<string, CroSplitTestComparisonInput>;
  croTestsByControlUrl: ReadonlyMap<
    string,
    readonly CroSplitTestComparisonInput[]
  >;
  croMembersByTestId: ReadonlyMap<
    string,
    readonly CroSplitTestMemberComparisonInput[]
  >;
  croMembersByDestinationUrl: ReadonlyMap<
    string,
    readonly CroSplitTestMemberComparisonInput[]
  >;
}

interface ExperienceLifecycle {
  startedOn: string | null;
  endedOn: string | null;
  evaluationDate: string;
}

interface MemberComparisonContext {
  experience: IntelligemsUrlComparisonExperienceInput;
  lifecycle: ExperienceLifecycle;
  member: IntelligemsSplitUrlMemberComparisonInput;
  indexes: ComparisonIndexes;
}

interface LocalCroMemberGapContext {
  experience: IntelligemsUrlComparisonExperienceInput;
  lifecycle: ExperienceLifecycle;
  localTest: CroSplitTestComparisonInput;
  localMember: CroSplitTestMemberComparisonInput;
  normalizedDestinationUrl: string;
}

const CONTENT_URL_EXPERIENCE_TYPE = "content/url";
const FALLBACK_EVALUATION_DATE = "9999-12-31";

export interface IntelligemsUrlMappingComparisonDataset {
  comparison: IntelligemsUrlMappingComparison;
  metaAdGroupUrlMappings: readonly MetaAdGroupUrlMappingComparisonInput[];
}

export async function fetchIntelligemsUrlMappingComparison(
  db: Database,
  input: { evaluationDate?: string | undefined } = {},
): Promise<IntelligemsUrlMappingComparison> {
  const dataset: IntelligemsUrlMappingComparisonDataset =
    await fetchIntelligemsUrlMappingComparisonDataset(db, input);
  return dataset.comparison;
}

export async function fetchIntelligemsUrlMappingComparisonDataset(
  db: Database,
  input: { evaluationDate?: string | undefined } = {},
): Promise<IntelligemsUrlMappingComparisonDataset> {
  const [
    experiences,
    splitUrlMembers,
    destinationMappings,
    adGroupMappings,
    localTests,
    localMembers,
  ] = await Promise.all([
    db
      .select({
        experienceId: intelligemsExperienceSnapshots.experienceId,
        name: intelligemsExperienceSnapshots.name,
        type: intelligemsExperienceSnapshots.type,
        category: intelligemsExperienceSnapshots.category,
        status: intelligemsExperienceSnapshots.status,
        startedAt: intelligemsExperienceSnapshots.startedAt,
        pausedAt: intelligemsExperienceSnapshots.pausedAt,
        endedAt: intelligemsExperienceSnapshots.endedAt,
        lastUpdatedAt: intelligemsExperienceSnapshots.lastUpdatedAt,
        fetchedAt: intelligemsExperienceSnapshots.fetchedAt,
      })
      .from(intelligemsExperienceSnapshots)
      .orderBy(asc(intelligemsExperienceSnapshots.name)),
    db
      .select({
        id: intelligemsSplitUrlMembers.id,
        experienceId: intelligemsSplitUrlMembers.experienceId,
        variationId: intelligemsSplitUrlMembers.variationId,
        redirectId: intelligemsSplitUrlMembers.redirectId,
        variationName: intelligemsSplitUrlMembers.variationName,
        isControl: intelligemsSplitUrlMembers.isControl,
        splitPercentage: intelligemsSplitUrlMembers.splitPercentage,
        displayOrder: intelligemsSplitUrlMembers.displayOrder,
        redirectGroup: intelligemsSplitUrlMembers.redirectGroup,
        originUrl: intelligemsSplitUrlMembers.originUrl,
        destinationUrl: intelligemsSplitUrlMembers.destinationUrl,
        queryParams: intelligemsSplitUrlMembers.queryParams,
        redirectType: intelligemsSplitUrlMembers.redirectType,
        filterType: intelligemsSplitUrlMembers.filterType,
        redirectOnce: intelligemsSplitUrlMembers.redirectOnce,
        skip: intelligemsSplitUrlMembers.skip,
        normalizedOriginUrl: intelligemsSplitUrlMembers.normalizedOriginUrl,
        normalizedDestinationUrl:
          intelligemsSplitUrlMembers.normalizedDestinationUrl,
        fetchedAt: intelligemsSplitUrlMembers.fetchedAt,
        ingestRunId: intelligemsSplitUrlMembers.ingestRunId,
      })
      .from(intelligemsSplitUrlMembers)
      .orderBy(
        asc(intelligemsSplitUrlMembers.experienceId),
        asc(intelligemsSplitUrlMembers.displayOrder),
        asc(intelligemsSplitUrlMembers.variationName),
      ),
    db
      .select({
        id: destinationUrlMappings.id,
        destinationUrl: destinationUrlMappings.destinationUrl,
        channelSlug: destinationUrlMappings.channelSlug,
        countryCode: destinationUrlMappings.countryCode,
        productSlug: destinationUrlMappings.productSlug,
        label: destinationUrlMappings.label,
        status: destinationUrlMappings.status,
      })
      .from(destinationUrlMappings)
      .where(eq(destinationUrlMappings.status, "active")),
    db
      .select({
        channelSlug: metaAdGroupUrlMappings.channelSlug,
        destinationUrl: metaAdGroupUrlMappings.destinationUrl,
        effectiveFrom: metaAdGroupUrlMappings.effectiveFrom,
        campaignName: metaAdGroupUrlMappings.campaignName,
        adGroupName: metaAdGroupUrlMappings.adGroupName,
        canonicalAdGroupKey: metaAdGroupUrlMappings.canonicalAdGroupKey,
        productSlug: metaAdGroupUrlMappings.productSlug,
        countryCode: metaAdGroupUrlMappings.countryCode,
        label: metaAdGroupUrlMappings.label,
        uniqueUrlId: metaAdGroupUrlMappings.uniqueUrlId,
      })
      .from(metaAdGroupUrlMappings)
      .orderBy(
        asc(metaAdGroupUrlMappings.destinationUrl),
        asc(metaAdGroupUrlMappings.effectiveFrom),
      ),
    db
      .select({
        id: croSplitTests.id,
        name: croSplitTests.name,
        productSlug: croSplitTests.productSlug,
        channelSlug: croSplitTests.channelSlug,
        controlUrl: croSplitTests.controlUrl,
        startsOn: croSplitTests.startsOn,
        endsOn: croSplitTests.endsOn,
        status: croSplitTests.status,
        version: croSplitTests.version,
      })
      .from(croSplitTests)
      .where(ne(croSplitTests.status, "archived")),
    db
      .select({
        id: croSplitTestMembers.id,
        testId: croSplitTestMembers.testId,
        role: croSplitTestMembers.role,
        destinationUrl: croSplitTestMembers.destinationUrl,
        splitPercentage: croSplitTestMembers.splitPercentage,
        amazonAttributionCampaignName:
          croSplitTestMembers.amazonAttributionCampaignName,
        amazonAttributionAdGroupName:
          croSplitTestMembers.amazonAttributionAdGroupName,
        canonicalAdGroupKey: croSplitTestMembers.canonicalAdGroupKey,
      })
      .from(croSplitTestMembers),
  ]);

  const comparison: IntelligemsUrlMappingComparison =
    buildIntelligemsUrlMappingComparison({
      experiences,
      splitUrlMembers,
      destinationUrlMappings: destinationMappings,
      metaAdGroupUrlMappings: adGroupMappings,
      croSplitTests: localTests,
      croSplitTestMembers: localMembers,
      evaluationDate: input.evaluationDate,
    });

  return {
    comparison,
    metaAdGroupUrlMappings: adGroupMappings,
  };
}

export function buildIntelligemsUrlMappingComparison(
  input: IntelligemsUrlMappingComparisonInput,
): IntelligemsUrlMappingComparison {
  const indexes = buildIndexes(input);
  const membersByExperience = groupBy(
    input.splitUrlMembers,
    (member: IntelligemsSplitUrlMemberComparisonInput): string =>
      member.experienceId,
  );
  const fallbackEvaluationDate =
    input.evaluationDate ?? isoDateFromDate(new Date());
  const experiences = [...input.experiences]
    .sort(compareExperiences)
    .map(
      (
        experience: IntelligemsUrlComparisonExperienceInput,
      ): IntelligemsExperienceUrlComparison => {
        const lifecycle = buildLifecycle(experience, fallbackEvaluationDate);
        const members = membersByExperience.get(experience.experienceId) ?? [];
        return buildExperienceComparison({
          experience,
          lifecycle,
          members: [...members].sort(compareMembers),
          indexes,
        });
      },
    );
  const rows = experiences.flatMap(
    (experience: IntelligemsExperienceUrlComparison) => experience.rows,
  );

  const comparison: IntelligemsUrlMappingComparison = {
    experiences,
    rows,
    totals: {
      experienceCount: experiences.length,
      rowCount: rows.length,
      mismatchedRowCount: rows.filter(
        (row): boolean => row.mismatchReasons.length > 0,
      ).length,
      suggestedActionCount: rows.reduce(
        (total: number, row): number => total + row.suggestedActions.length,
        0,
      ),
    },
  };
  Object.defineProperty(comparison, "rows", {
    configurable: false,
    enumerable: false,
    value: rows,
    writable: false,
  });
  return comparison;
}

function buildExperienceComparison(input: {
  experience: IntelligemsUrlComparisonExperienceInput;
  lifecycle: ExperienceLifecycle;
  members: readonly IntelligemsSplitUrlMemberComparisonInput[];
  indexes: ComparisonIndexes;
}): IntelligemsExperienceUrlComparison {
  const memberRows = input.members.map(
    (member: IntelligemsSplitUrlMemberComparisonInput) =>
      buildMemberComparisonRow({
        experience: input.experience,
        lifecycle: input.lifecycle,
        member,
        indexes: input.indexes,
      }),
  );
  const matchedTestIds = new Set<string>();
  const intelligemsDestinationUrls = new Set<string>();
  for (const row of memberRows) {
    if (row.normalizedDestinationUrl !== null) {
      intelligemsDestinationUrls.add(row.normalizedDestinationUrl);
    }
    if (row.matchedCroSplitTest !== null) {
      matchedTestIds.add(row.matchedCroSplitTest.id);
    }
  }
  const localGapRows = buildLocalCroMemberGapRows({
    experience: input.experience,
    lifecycle: input.lifecycle,
    indexes: input.indexes,
    matchedTestIds,
    intelligemsDestinationUrls,
  });
  const rows = [...memberRows, ...localGapRows];

  return {
    experienceId: input.experience.experienceId,
    name: input.experience.name,
    type: input.experience.type,
    status: input.experience.status,
    startedOn: input.lifecycle.startedOn,
    endedOn: input.lifecycle.endedOn,
    fetchedAt: input.experience.fetchedAt,
    rows,
    mismatchReasons: uniqueReasons(rows.flatMap((row) => row.mismatchReasons)),
    suggestedActions: uniqueActions(
      rows.flatMap((row) => row.suggestedActions),
    ),
  };
}

function buildMemberComparisonRow(
  input: MemberComparisonContext,
): IntelligemsUrlComparisonMemberRow {
  const member = normalizeComparisonMemberUrls(input.member);
  const destinationMappings = findDestinationMappings(
    input.indexes,
    member.normalizedDestinationUrl,
  );
  const destinationMapping = destinationMappings[0] ?? null;
  const croSplitTestCandidates = findCroSplitTestCandidates({
    indexes: input.indexes,
    normalizedOriginUrl: member.normalizedOriginUrl,
    normalizedDestinationUrl: member.normalizedDestinationUrl,
    lifecycle: input.lifecycle,
  });
  const matchedCroSplitTest = croSplitTestCandidates[0] ?? null;
  const matchedCroSplitTestMember =
    member.normalizedDestinationUrl === null || matchedCroSplitTest === null
      ? null
      : findCroMemberForUrl(
          input.indexes,
          matchedCroSplitTest.id,
          member.normalizedDestinationUrl,
        );
  const metaAdGroupMappings = findEffectiveMetaAdGroupMappings({
    indexes: input.indexes,
    normalizedDestinationUrl: member.normalizedDestinationUrl,
    evaluationDate: input.lifecycle.evaluationDate,
    channelSlug:
      destinationMapping?.channelSlug ?? matchedCroSplitTest?.channelSlug,
  });
  const metaAdGroupMapping = metaAdGroupMappings[0] ?? null;
  const mismatchReasons = memberMismatchReasons({
    experience: input.experience,
    lifecycle: input.lifecycle,
    member,
    destinationMappings,
    metaAdGroupMappings,
    matchedCroSplitTest,
    matchedCroSplitTestMember,
    croSplitTestCandidateCount: croSplitTestCandidates.length,
  });
  const originTargetUrl = member.normalizedOriginUrl ?? member.originUrl;
  const destinationTargetUrl =
    member.normalizedDestinationUrl ?? member.destinationUrl;
  const defaultTargetUrl = destinationTargetUrl ?? originTargetUrl;

  return {
    kind: "intelligems_member",
    experienceId: input.experience.experienceId,
    experienceName: input.experience.name,
    experienceType: input.experience.type,
    experienceStatus: input.experience.status,
    startedOn: input.lifecycle.startedOn,
    endedOn: input.lifecycle.endedOn,
    memberId: member.id,
    variationId: member.variationId,
    redirectId: member.redirectId,
    variationName: member.variationName,
    isControl: member.isControl,
    splitPercentage: member.splitPercentage,
    originUrl: member.originUrl,
    destinationUrl: member.destinationUrl,
    normalizedOriginUrl: member.normalizedOriginUrl,
    normalizedDestinationUrl: member.normalizedDestinationUrl,
    matchedDestinationUrlMapping:
      destinationMapping === null
        ? null
        : toMatchedDestinationUrlMapping(destinationMapping),
    matchedDestinationUrlMappings: destinationMappings.map(
      toMatchedDestinationUrlMapping,
    ),
    matchedMetaAdGroupUrlMapping:
      metaAdGroupMapping === null
        ? null
        : toMatchedMetaAdGroupUrlMapping(metaAdGroupMapping),
    matchedMetaAdGroupUrlMappings: metaAdGroupMappings.map(
      toMatchedMetaAdGroupUrlMapping,
    ),
    matchedCroSplitTest:
      matchedCroSplitTest === null
        ? null
        : toMatchedCroSplitTest(matchedCroSplitTest),
    matchedCroSplitTestMember:
      matchedCroSplitTestMember === null
        ? null
        : toMatchedCroSplitTestMember(matchedCroSplitTestMember),
    mismatchReasons,
    suggestedActions: actionsForReasons({
      reasons: mismatchReasons,
      defaultTargetUrl,
      originTargetUrl,
      destinationTargetUrl,
      localCroSplitTestId: matchedCroSplitTest?.id ?? null,
      localCroSplitTestMemberId: matchedCroSplitTestMember?.id ?? null,
    }),
  };
}

function buildLocalCroMemberGapRows(input: {
  experience: IntelligemsUrlComparisonExperienceInput;
  lifecycle: ExperienceLifecycle;
  indexes: ComparisonIndexes;
  matchedTestIds: ReadonlySet<string>;
  intelligemsDestinationUrls: ReadonlySet<string>;
}): IntelligemsLocalCroMemberGapRow[] {
  const rows: IntelligemsLocalCroMemberGapRow[] = [];
  const sortedTestIds = [...input.matchedTestIds].sort();
  for (const testId of sortedTestIds) {
    const localTest = input.indexes.croTestsById.get(testId);
    if (localTest === undefined) continue;
    const localMembers = input.indexes.croMembersByTestId.get(testId) ?? [];
    for (const localMember of localMembers) {
      const normalizedDestinationUrl = normalizeDestinationUrl(
        localMember.destinationUrl,
      );
      if (normalizedDestinationUrl === null) continue;
      if (input.intelligemsDestinationUrls.has(normalizedDestinationUrl)) {
        continue;
      }
      rows.push(
        buildLocalCroMemberGapRow({
          experience: input.experience,
          lifecycle: input.lifecycle,
          localTest,
          localMember,
          normalizedDestinationUrl,
        }),
      );
    }
  }
  return rows.sort(compareLocalGapRows);
}

function normalizeComparisonMemberUrls(
  member: IntelligemsSplitUrlMemberComparisonInput,
): IntelligemsSplitUrlMemberComparisonInput {
  return {
    ...member,
    normalizedOriginUrl:
      member.normalizedOriginUrl ?? normalizeNullableUrl(member.originUrl),
    normalizedDestinationUrl:
      member.normalizedDestinationUrl ??
      normalizeNullableUrl(member.destinationUrl),
  };
}

function buildLocalCroMemberGapRow(
  input: LocalCroMemberGapContext,
): IntelligemsLocalCroMemberGapRow {
  const mismatchReasons = [
    reason(
      "local_cro_member_missing_from_intelligems",
      "Local derived CRO member does not appear in the latest Intelligems split URL members for this experience.",
    ),
  ];
  return {
    kind: "local_cro_member",
    experienceId: input.experience.experienceId,
    experienceName: input.experience.name,
    experienceType: input.experience.type,
    experienceStatus: input.experience.status,
    startedOn: input.lifecycle.startedOn,
    endedOn: input.lifecycle.endedOn,
    normalizedDestinationUrl: input.normalizedDestinationUrl,
    matchedCroSplitTest: toMatchedCroSplitTest(input.localTest),
    matchedCroSplitTestMember: toMatchedCroSplitTestMember(input.localMember),
    mismatchReasons,
    suggestedActions: actionsForReasons({
      reasons: mismatchReasons,
      defaultTargetUrl: input.normalizedDestinationUrl,
      localCroSplitTestId: input.localTest.id,
      localCroSplitTestMemberId: input.localMember.id,
    }),
  };
}

function memberMismatchReasons(input: {
  experience: IntelligemsUrlComparisonExperienceInput;
  lifecycle: ExperienceLifecycle;
  member: IntelligemsSplitUrlMemberComparisonInput;
  destinationMappings: readonly DestinationUrlMappingComparisonInput[];
  metaAdGroupMappings: readonly MetaAdGroupUrlMappingComparisonInput[];
  matchedCroSplitTest: CroSplitTestComparisonInput | null;
  matchedCroSplitTestMember: CroSplitTestMemberComparisonInput | null;
  croSplitTestCandidateCount: number;
}): IntelligemsUrlMismatchReason[] {
  const reasons: IntelligemsUrlMismatchReason[] = [];

  if (input.experience.type !== CONTENT_URL_EXPERIENCE_TYPE) {
    reasons.push(
      reason(
        "unsupported_experience_type",
        `Intelligems experience type ${input.experience.type} is not supported by the URL mapping comparison model.`,
      ),
    );
  }
  if (input.member.skip === true) {
    reasons.push(
      reason(
        "skipped_redirect",
        "Intelligems marks this redirect as skipped, so local mappings should be reviewed before trusting it.",
      ),
    );
  }
  if (input.member.normalizedOriginUrl === null) {
    reasons.push(
      reason(
        "missing_normalized_origin_url",
        "Intelligems origin URL is missing or could not be normalized.",
      ),
    );
  }
  if (input.member.normalizedDestinationUrl === null) {
    reasons.push(
      reason(
        "missing_normalized_destination_url",
        "Intelligems destination URL is missing or could not be normalized.",
      ),
    );
  }
  if (
    input.member.normalizedDestinationUrl !== null &&
    input.destinationMappings.length === 0
  ) {
    reasons.push(
      reason(
        "missing_product_url_mapping",
        "No active product URL mapping matches this Intelligems destination URL.",
      ),
    );
  }
  if (input.destinationMappings.length > 1) {
    reasons.push(
      reason(
        "ambiguous_product_url_mapping",
        "Multiple active product URL mappings normalize to this Intelligems destination URL.",
      ),
    );
  }
  if (
    input.member.normalizedDestinationUrl !== null &&
    input.metaAdGroupMappings.length === 0
  ) {
    reasons.push(
      reason(
        "missing_meta_ad_group_url_mapping",
        "No effective Meta ad-group URL mapping matches this Intelligems destination URL for the experience start date.",
      ),
    );
  }
  if (input.metaAdGroupMappings.length > 1) {
    reasons.push(
      reason(
        "ambiguous_meta_ad_group_url_mapping",
        "Multiple effective Meta ad-group URL mappings normalize to this Intelligems destination URL.",
      ),
    );
  }
  if (input.croSplitTestCandidateCount > 1) {
    reasons.push(
      reason(
        "ambiguous_cro_split_test_mapping",
        "Multiple local CRO split tests match this Intelligems origin or destination URL.",
      ),
    );
  }
  if (
    rawDestinationDiffers({
      rawDestinationUrl: input.member.destinationUrl,
      normalizedDestinationUrl: input.member.normalizedDestinationUrl,
      localDestinationUrls: [
        ...input.destinationMappings.map(
          (mapping: DestinationUrlMappingComparisonInput): string =>
            mapping.destinationUrl,
        ),
        input.matchedCroSplitTestMember?.destinationUrl ?? null,
      ],
    })
  ) {
    reasons.push(
      reason(
        "raw_destination_url_differs",
        "Destination URLs normalize to the same value but differ in raw form.",
      ),
    );
  }
  if (
    rawUrlHasSearchParams(input.member.destinationUrl) ||
    queryParamsHaveEntries(input.member.queryParams)
  ) {
    reasons.push(
      reason(
        "destination_query_params_present",
        "Intelligems destination URL or redirect query parameter configuration includes query parameters that local mappings ignore during normalization.",
      ),
    );
  }

  return uniqueReasons(reasons);
}

function buildIndexes(
  input: IntelligemsUrlMappingComparisonInput,
): ComparisonIndexes {
  const destinationMappingsByUrl = new Map<
    string,
    DestinationUrlMappingComparisonInput[]
  >();
  for (const mapping of input.destinationUrlMappings) {
    if (mapping.status !== "active") continue;
    const normalizedUrl = normalizeDestinationUrl(mapping.destinationUrl);
    if (normalizedUrl === null) continue;
    const existing = destinationMappingsByUrl.get(normalizedUrl) ?? [];
    existing.push(mapping);
    destinationMappingsByUrl.set(normalizedUrl, existing);
  }

  const metaAdGroupMappingsByUrl = new Map<
    string,
    MetaAdGroupUrlMappingComparisonInput[]
  >();
  for (const mapping of input.metaAdGroupUrlMappings) {
    const normalizedUrl = normalizeDestinationUrl(mapping.destinationUrl);
    if (normalizedUrl === null) continue;
    const existing = metaAdGroupMappingsByUrl.get(normalizedUrl) ?? [];
    existing.push(mapping);
    metaAdGroupMappingsByUrl.set(normalizedUrl, existing);
  }
  for (const mappings of metaAdGroupMappingsByUrl.values()) {
    mappings.sort((left, right): number =>
      right.effectiveFrom.localeCompare(left.effectiveFrom),
    );
  }

  const croTestsById = new Map<string, CroSplitTestComparisonInput>();
  const croTestsByControlUrl = new Map<string, CroSplitTestComparisonInput[]>();
  for (const test of input.croSplitTests) {
    if (test.status === "archived") continue;
    croTestsById.set(test.id, test);
    const normalizedControlUrl = normalizeDestinationUrl(test.controlUrl);
    if (normalizedControlUrl === null) continue;
    const existing = croTestsByControlUrl.get(normalizedControlUrl) ?? [];
    existing.push(test);
    croTestsByControlUrl.set(normalizedControlUrl, existing);
  }

  const croMembersByTestId = new Map<
    string,
    CroSplitTestMemberComparisonInput[]
  >();
  const croMembersByDestinationUrl = new Map<
    string,
    CroSplitTestMemberComparisonInput[]
  >();
  for (const member of input.croSplitTestMembers) {
    const byTest = croMembersByTestId.get(member.testId) ?? [];
    byTest.push(member);
    croMembersByTestId.set(member.testId, byTest);

    const normalizedDestinationUrl = normalizeDestinationUrl(
      member.destinationUrl,
    );
    if (normalizedDestinationUrl === null) continue;
    const byUrl =
      croMembersByDestinationUrl.get(normalizedDestinationUrl) ?? [];
    byUrl.push(member);
    croMembersByDestinationUrl.set(normalizedDestinationUrl, byUrl);
  }

  return {
    destinationMappingsByUrl,
    metaAdGroupMappingsByUrl,
    croTestsById,
    croTestsByControlUrl,
    croMembersByTestId,
    croMembersByDestinationUrl,
  };
}

function findDestinationMappings(
  indexes: ComparisonIndexes,
  normalizedDestinationUrl: string | null,
): readonly DestinationUrlMappingComparisonInput[] {
  if (normalizedDestinationUrl === null) return [];
  return indexes.destinationMappingsByUrl.get(normalizedDestinationUrl) ?? [];
}

function findEffectiveMetaAdGroupMappings(input: {
  indexes: ComparisonIndexes;
  normalizedDestinationUrl: string | null;
  evaluationDate: string;
  channelSlug: string | undefined;
}): readonly MetaAdGroupUrlMappingComparisonInput[] {
  if (input.normalizedDestinationUrl === null) return [];
  const mappings =
    input.indexes.metaAdGroupMappingsByUrl.get(
      input.normalizedDestinationUrl,
    ) ?? [];
  const matchingChannel =
    input.channelSlug === undefined
      ? mappings
      : mappings.filter(
          (mapping: MetaAdGroupUrlMappingComparisonInput): boolean =>
            mapping.channelSlug === input.channelSlug,
        );
  const effective = matchingChannel.filter(
    (mapping: MetaAdGroupUrlMappingComparisonInput): boolean =>
      mapping.effectiveFrom <= input.evaluationDate,
  );
  const latestEffectiveFrom = effective[0]?.effectiveFrom;
  if (latestEffectiveFrom === undefined) return [];
  return effective.filter(
    (mapping: MetaAdGroupUrlMappingComparisonInput): boolean =>
      mapping.effectiveFrom === latestEffectiveFrom,
  );
}

function findCroSplitTestCandidates(input: {
  indexes: ComparisonIndexes;
  normalizedOriginUrl: string | null;
  normalizedDestinationUrl: string | null;
  lifecycle: ExperienceLifecycle;
}): CroSplitTestComparisonInput[] {
  const candidates = new Map<string, CroSplitTestComparisonInput>();
  if (input.normalizedOriginUrl !== null) {
    for (const test of input.indexes.croTestsByControlUrl.get(
      input.normalizedOriginUrl,
    ) ?? []) {
      candidates.set(test.id, test);
    }
  }
  if (input.normalizedDestinationUrl !== null) {
    for (const member of input.indexes.croMembersByDestinationUrl.get(
      input.normalizedDestinationUrl,
    ) ?? []) {
      const test = input.indexes.croTestsById.get(member.testId);
      if (test !== undefined) candidates.set(test.id, test);
    }
  }

  return [...candidates.values()]
    .filter((test: CroSplitTestComparisonInput): boolean =>
      croTestOverlapsLifecycle(test, input.lifecycle),
    )
    .sort(
      (left: CroSplitTestComparisonInput, right: CroSplitTestComparisonInput) =>
        compareCroTestCandidates({
          left,
          right,
          lifecycle: input.lifecycle,
          normalizedOriginUrl: input.normalizedOriginUrl,
        }),
    );
}

function compareCroTestCandidates(input: {
  left: CroSplitTestComparisonInput;
  right: CroSplitTestComparisonInput;
  lifecycle: ExperienceLifecycle;
  normalizedOriginUrl: string | null;
}): number {
  const leftScore = croTestCandidateScore({
    test: input.left,
    lifecycle: input.lifecycle,
    normalizedOriginUrl: input.normalizedOriginUrl,
  });
  const rightScore = croTestCandidateScore({
    test: input.right,
    lifecycle: input.lifecycle,
    normalizedOriginUrl: input.normalizedOriginUrl,
  });
  if (rightScore !== leftScore) return rightScore - leftScore;
  const startCompare = input.right.startsOn.localeCompare(input.left.startsOn);
  if (startCompare !== 0) return startCompare;
  return input.left.id.localeCompare(input.right.id);
}

function croTestCandidateScore(input: {
  test: CroSplitTestComparisonInput;
  lifecycle: ExperienceLifecycle;
  normalizedOriginUrl: string | null;
}): number {
  let score = 0;
  const normalizedControlUrl = normalizeDestinationUrl(input.test.controlUrl);
  if (
    input.normalizedOriginUrl !== null &&
    normalizedControlUrl === input.normalizedOriginUrl
  ) {
    score += 4;
  }
  if (croTestOverlapsLifecycle(input.test, input.lifecycle)) score += 2;
  if (input.test.status === "active" || input.test.status === "completed") {
    score += 1;
  }
  return score;
}

function findCroMemberForUrl(
  indexes: ComparisonIndexes,
  testId: string,
  normalizedDestinationUrl: string,
): CroSplitTestMemberComparisonInput | null {
  const members = indexes.croMembersByTestId.get(testId) ?? [];
  return (
    members.find((member: CroSplitTestMemberComparisonInput): boolean => {
      return (
        normalizeDestinationUrl(member.destinationUrl) ===
        normalizedDestinationUrl
      );
    }) ?? null
  );
}

function buildLifecycle(
  experience: IntelligemsUrlComparisonExperienceInput,
  fallbackEvaluationDate: string,
): ExperienceLifecycle {
  const startedOn = isoDateFromDateOrNull(experience.startedAt);
  const endedOn = isoDateFromDateOrNull(experience.endedAt);
  return {
    startedOn,
    endedOn,
    evaluationDate: startedOn ?? fallbackEvaluationDate,
  };
}

function croTestOverlapsLifecycle(
  test: CroSplitTestComparisonInput,
  lifecycle: ExperienceLifecycle,
): boolean {
  const lifecycleStart = lifecycle.startedOn ?? "0000-01-01";
  const lifecycleEnd = lifecycle.endedOn ?? FALLBACK_EVALUATION_DATE;
  const testEnd = test.endsOn ?? FALLBACK_EVALUATION_DATE;
  return test.startsOn <= lifecycleEnd && testEnd >= lifecycleStart;
}

function normalizeNullableUrl(value: string | null): string | null {
  if (value === null) return null;
  return normalizeDestinationUrl(value);
}

function rawDestinationDiffers(input: {
  rawDestinationUrl: string | null;
  normalizedDestinationUrl: string | null;
  localDestinationUrls: readonly (string | null)[];
}): boolean {
  if (
    input.rawDestinationUrl === null ||
    input.normalizedDestinationUrl === null
  ) {
    return false;
  }
  const trimmedRaw = input.rawDestinationUrl.trim();
  if (
    trimmedRaw !== input.normalizedDestinationUrl &&
    normalizeDestinationUrl(trimmedRaw) === input.normalizedDestinationUrl
  ) {
    return true;
  }
  for (const localUrl of input.localDestinationUrls) {
    if (localUrl === null) continue;
    if (
      localUrl !== trimmedRaw &&
      normalizeDestinationUrl(localUrl) === input.normalizedDestinationUrl
    ) {
      return true;
    }
  }
  return false;
}

function rawUrlHasSearchParams(value: string | null): boolean {
  if (value === null) return false;
  try {
    return new URL(value).searchParams.size > 0;
  } catch {
    return false;
  }
}

function queryParamsHaveEntries(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "string") return value.trim().length > 0;
  if (typeof value === "object" && value !== null) {
    return Object.keys(value).length > 0;
  }
  return false;
}

function actionsForReasons(input: {
  reasons: readonly IntelligemsUrlMismatchReason[];
  defaultTargetUrl: string | null;
  originTargetUrl?: string | null | undefined;
  destinationTargetUrl?: string | null | undefined;
  localCroSplitTestId: string | null;
  localCroSplitTestMemberId: string | null;
}): IntelligemsUrlSuggestedAction[] {
  const actions = input.reasons.map(
    (
      reasonEntry: IntelligemsUrlMismatchReason,
    ): IntelligemsUrlSuggestedAction =>
      actionForReason({
        reasonCode: reasonEntry.code,
        targetUrl: targetUrlForReason({
          reasonCode: reasonEntry.code,
          defaultTargetUrl: input.defaultTargetUrl,
          originTargetUrl: input.originTargetUrl,
          destinationTargetUrl: input.destinationTargetUrl,
        }),
        localCroSplitTestId: input.localCroSplitTestId,
        localCroSplitTestMemberId: input.localCroSplitTestMemberId,
      }),
  );
  return uniqueActions(actions);
}

function targetUrlForReason(input: {
  reasonCode: IntelligemsUrlMismatchReasonCode;
  defaultTargetUrl: string | null;
  originTargetUrl?: string | null | undefined;
  destinationTargetUrl?: string | null | undefined;
}): string | null {
  switch (input.reasonCode) {
    case "missing_normalized_origin_url":
      return input.originTargetUrl ?? input.defaultTargetUrl;
    case "missing_normalized_destination_url":
    case "missing_product_url_mapping":
    case "ambiguous_product_url_mapping":
    case "missing_meta_ad_group_url_mapping":
    case "ambiguous_meta_ad_group_url_mapping":
    case "raw_destination_url_differs":
    case "destination_query_params_present":
      return input.destinationTargetUrl ?? input.defaultTargetUrl;
    case "unsupported_experience_type":
    case "skipped_redirect":
    case "ambiguous_cro_split_test_mapping":
    case "local_cro_member_missing_from_intelligems":
      return input.defaultTargetUrl;
  }
}

function actionForReason(input: {
  reasonCode: IntelligemsUrlMismatchReasonCode;
  targetUrl: string | null;
  localCroSplitTestId: string | null;
  localCroSplitTestMemberId: string | null;
}): IntelligemsUrlSuggestedAction {
  const code = actionCodeForReason(input.reasonCode);
  return {
    code,
    message: actionMessage(code),
    targetUrl: input.targetUrl,
    localCroSplitTestId: input.localCroSplitTestId,
    localCroSplitTestMemberId: input.localCroSplitTestMemberId,
  };
}

function actionCodeForReason(
  reasonCode: IntelligemsUrlMismatchReasonCode,
): IntelligemsUrlSuggestedActionCode {
  switch (reasonCode) {
    case "unsupported_experience_type":
      return "review_unsupported_experience_type";
    case "skipped_redirect":
      return "review_skipped_redirect";
    case "missing_normalized_origin_url":
    case "missing_normalized_destination_url":
      return "fix_intelligems_redirect_url";
    case "missing_product_url_mapping":
      return "create_destination_url_mapping";
    case "ambiguous_product_url_mapping":
      return "review_duplicate_product_url_mappings";
    case "missing_meta_ad_group_url_mapping":
      return "create_meta_ad_group_url_mapping";
    case "ambiguous_meta_ad_group_url_mapping":
      return "review_duplicate_meta_ad_group_url_mappings";
    case "ambiguous_cro_split_test_mapping":
      return "review_duplicate_local_cro_split_tests";
    case "local_cro_member_missing_from_intelligems":
      return "reconcile_local_cro_member_from_intelligems";
    case "raw_destination_url_differs":
    case "destination_query_params_present":
      return "review_destination_url_canonicalization";
  }
}

function actionMessage(code: IntelligemsUrlSuggestedActionCode): string {
  switch (code) {
    case "review_unsupported_experience_type":
      return "Review whether this Intelligems experience type should be included before creating local mappings.";
    case "review_skipped_redirect":
      return "Review the skipped Intelligems redirect before trusting or copying it into local mappings.";
    case "fix_intelligems_redirect_url":
      return "Fix or review the Intelligems redirect URL before using it as local mapping evidence.";
    case "create_destination_url_mapping":
      return "Create or restore an active product URL mapping for this destination URL.";
    case "review_duplicate_product_url_mappings":
      return "Review active product URL mappings that normalize to the same destination URL.";
    case "create_meta_ad_group_url_mapping":
      return "Create an effective Meta ad-group URL mapping for this destination URL.";
    case "review_duplicate_meta_ad_group_url_mappings":
      return "Review effective Meta ad-group URL mappings that normalize to the same destination URL.";
    case "review_duplicate_local_cro_split_tests":
      return "Review duplicate local CRO split tests before reconciling this Intelligems experience.";
    case "reconcile_local_cro_member_from_intelligems":
      return "Reconcile this experience to replace local CRO members with the latest Intelligems split URLs.";
    case "review_destination_url_canonicalization":
      return "Review raw URL and query parameter differences before deciding whether local mappings need changes.";
  }
}

function toMatchedDestinationUrlMapping(
  mapping: DestinationUrlMappingComparisonInput,
): MatchedDestinationUrlMapping {
  return {
    id: mapping.id,
    destinationUrl: mapping.destinationUrl,
    channelSlug: mapping.channelSlug,
    countryCode: mapping.countryCode,
    productSlug: mapping.productSlug,
    label: mapping.label,
  };
}

function toMatchedMetaAdGroupUrlMapping(
  mapping: MetaAdGroupUrlMappingComparisonInput,
): MatchedMetaAdGroupUrlMapping {
  return {
    channelSlug: mapping.channelSlug,
    destinationUrl: mapping.destinationUrl,
    effectiveFrom: mapping.effectiveFrom,
    campaignName: mapping.campaignName,
    adGroupName: mapping.adGroupName,
    canonicalAdGroupKey: mapping.canonicalAdGroupKey,
    productSlug: mapping.productSlug,
    countryCode: mapping.countryCode,
    label: mapping.label,
    uniqueUrlId: mapping.uniqueUrlId,
  };
}

function toMatchedCroSplitTest(
  test: CroSplitTestComparisonInput,
): MatchedCroSplitTest {
  return {
    id: test.id,
    name: test.name,
    productSlug: test.productSlug,
    channelSlug: test.channelSlug,
    controlUrl: test.controlUrl,
    startsOn: test.startsOn,
    endsOn: test.endsOn,
    status: test.status,
    version: test.version,
  };
}

function toMatchedCroSplitTestMember(
  member: CroSplitTestMemberComparisonInput,
): MatchedCroSplitTestMember {
  return {
    id: member.id,
    testId: member.testId,
    role: member.role,
    destinationUrl: member.destinationUrl,
    splitPercentage: member.splitPercentage,
    amazonAttributionCampaignName: member.amazonAttributionCampaignName,
    amazonAttributionAdGroupName: member.amazonAttributionAdGroupName,
    canonicalAdGroupKey: member.canonicalAdGroupKey,
  };
}

function reason(
  code: IntelligemsUrlMismatchReasonCode,
  message: string,
): IntelligemsUrlMismatchReason {
  return { code, message };
}

function uniqueReasons(
  reasons: readonly IntelligemsUrlMismatchReason[],
): IntelligemsUrlMismatchReason[] {
  const byCode = new Map<string, IntelligemsUrlMismatchReason>();
  for (const entry of reasons) {
    if (byCode.has(entry.code)) continue;
    byCode.set(entry.code, entry);
  }
  return [...byCode.values()];
}

function uniqueActions(
  actions: readonly IntelligemsUrlSuggestedAction[],
): IntelligemsUrlSuggestedAction[] {
  const byKey = new Map<string, IntelligemsUrlSuggestedAction>();
  for (const action of actions) {
    const key = [
      action.code,
      action.targetUrl ?? "",
      action.localCroSplitTestId ?? "",
      action.localCroSplitTestMemberId ?? "",
    ].join("|");
    if (byKey.has(key)) continue;
    byKey.set(key, action);
  }
  return [...byKey.values()];
}

function compareExperiences(
  left: IntelligemsUrlComparisonExperienceInput,
  right: IntelligemsUrlComparisonExperienceInput,
): number {
  const nameCompare = left.name.localeCompare(right.name);
  if (nameCompare !== 0) return nameCompare;
  return left.experienceId.localeCompare(right.experienceId);
}

function compareMembers(
  left: IntelligemsSplitUrlMemberComparisonInput,
  right: IntelligemsSplitUrlMemberComparisonInput,
): number {
  const leftOrder = left.displayOrder ?? Number.MAX_SAFE_INTEGER;
  const rightOrder = right.displayOrder ?? Number.MAX_SAFE_INTEGER;
  if (leftOrder !== rightOrder) return leftOrder - rightOrder;
  const nameCompare = left.variationName.localeCompare(right.variationName);
  if (nameCompare !== 0) return nameCompare;
  return left.redirectId.localeCompare(right.redirectId);
}

function compareLocalGapRows(
  left: IntelligemsLocalCroMemberGapRow,
  right: IntelligemsLocalCroMemberGapRow,
): number {
  const testCompare = left.matchedCroSplitTest.id.localeCompare(
    right.matchedCroSplitTest.id,
  );
  if (testCompare !== 0) return testCompare;
  return left.matchedCroSplitTestMember.id.localeCompare(
    right.matchedCroSplitTestMember.id,
  );
}

function groupBy<T>(
  values: readonly T[],
  keyForValue: (value: T) => string,
): Map<string, T[]> {
  const grouped = new Map<string, T[]>();
  for (const value of values) {
    const key = keyForValue(value);
    const existing = grouped.get(key) ?? [];
    existing.push(value);
    grouped.set(key, existing);
  }
  return grouped;
}

function isoDateFromDateOrNull(value: Date | null): string | null {
  if (value === null) return null;
  return isoDateFromDate(value);
}

function isoDateFromDate(value: Date): string {
  return pacificDateString(value);
}
