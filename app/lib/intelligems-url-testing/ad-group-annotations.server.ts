import type {
  CroSplitTestAdGroupAnnotation,
  CroSplitTestAdGroupAnnotationsByKey,
} from "../attribution/cro-split-test-reporting.types";
import type { CroSplitTestStatus } from "../cro-split-tests/cro-split-test-validation.types";
import type { Database } from "../db";
import { fetchCachedAdGroupAnnotationInput } from "./ad-group-annotation-input-cache.server";
import {
  fetchIntelligemsUrlMappingComparisonDataset,
  type IntelligemsUrlMappingComparisonDataset,
} from "./comparison.server";
import type {
  IntelligemsExperienceUrlComparison,
  IntelligemsUrlComparisonMemberRow,
  IntelligemsUrlMappingComparison,
  MatchedMetaAdGroupUrlMapping,
  MetaAdGroupUrlMappingComparisonInput,
} from "./comparison.types";

const CONTENT_URL_EXPERIENCE_TYPE = "content/url";

export interface IntelligemsCroAdGroupAnnotationQuery {
  since: string;
  until: string;
  channelSlug?: "meta" | undefined;
}

export interface BuildIntelligemsCroAdGroupAnnotationsInput {
  comparison: IntelligemsUrlMappingComparison;
  controlMappingsByExperienceId: ReadonlyMap<
    string,
    MatchedMetaAdGroupUrlMapping
  >;
  query: IntelligemsCroAdGroupAnnotationQuery;
}

export async function fetchIntelligemsCroAdGroupAnnotations(
  db: Database,
  query: IntelligemsCroAdGroupAnnotationQuery,
): Promise<CroSplitTestAdGroupAnnotationsByKey> {
  const dataset: IntelligemsUrlMappingComparisonDataset =
    await fetchCachedAdGroupAnnotationInput(db, () =>
      fetchIntelligemsUrlMappingComparisonDataset(db),
    );
  const controlMappingsByExperienceId = buildControlMappingsByExperienceId(
    dataset.comparison,
    dataset.metaAdGroupUrlMappings,
    query,
  );

  return buildIntelligemsCroAdGroupAnnotations({
    comparison: dataset.comparison,
    controlMappingsByExperienceId,
    query,
  });
}

export function buildIntelligemsCroAdGroupAnnotations(
  input: BuildIntelligemsCroAdGroupAnnotationsInput,
): CroSplitTestAdGroupAnnotationsByKey {
  const annotationsByKey: Record<string, CroSplitTestAdGroupAnnotation[]> = {};
  const channelSlug = input.query.channelSlug ?? "meta";

  for (const experience of input.comparison.experiences) {
    if (!experienceCanAnnotate(experience, input.query)) continue;

    const status = annotationStatus(experience);
    if (status === null) continue;

    const rows = memberRowsForExperience(experience);
    const controlUrl = controlUrlForRows(rows);
    if (controlUrl === null) continue;

    const controlMapping =
      input.controlMappingsByExperienceId.get(experience.experienceId) ?? null;
    if (controlMapping !== null && controlMapping.channelSlug === channelSlug) {
      appendAnnotation(annotationsByKey, controlMapping.canonicalAdGroupKey, {
        testId: experience.experienceId,
        testName: experience.name,
        testStatus: status,
        memberId: controlMemberId(experience, rows, controlUrl),
        memberRole: "control",
        isWinner: false,
        winnerMemberId: null,
        winnerEffectiveDate: null,
        winnerChosenAt: null,
      });
    }

    for (const row of rows) {
      if (row.normalizedDestinationUrl === null) continue;
      if (row.normalizedDestinationUrl === controlUrl) continue;
      if (row.matchedMetaAdGroupUrlMappings.length !== 1) continue;

      const metaMapping = row.matchedMetaAdGroupUrlMappings[0];
      if (
        metaMapping === undefined ||
        metaMapping.channelSlug !== channelSlug
      ) {
        continue;
      }
      appendAnnotation(annotationsByKey, metaMapping.canonicalAdGroupKey, {
        testId: experience.experienceId,
        testName: experience.name,
        testStatus: status,
        memberId: row.memberId,
        memberRole: "variant",
        isWinner: false,
        winnerMemberId: null,
        winnerEffectiveDate: null,
        winnerChosenAt: null,
      });
    }
  }

  return sortAnnotationsByKey(annotationsByKey);
}

export function buildControlMappingsByExperienceId(
  comparison: IntelligemsUrlMappingComparison,
  mappings: readonly MetaAdGroupUrlMappingComparisonInput[],
  query: IntelligemsCroAdGroupAnnotationQuery,
): Map<string, MatchedMetaAdGroupUrlMapping> {
  const mappingsByExperienceId = new Map<
    string,
    MatchedMetaAdGroupUrlMapping
  >();
  const channelSlug = query.channelSlug ?? "meta";
  const mappingsByDestinationUrl = indexMappingsByDestinationUrl(
    mappings,
    channelSlug,
  );

  for (const experience of comparison.experiences) {
    if (!experienceCanAnnotate(experience, query)) continue;

    const rows = memberRowsForExperience(experience);
    const controlUrl = controlUrlForRows(rows);
    if (controlUrl === null) continue;

    const candidates = mappingsByDestinationUrl.get(controlUrl) ?? [];
    const evaluationDate = experience.startedOn ?? query.until;
    const mapping: MetaAdGroupUrlMappingComparisonInput | undefined =
      candidates.find(
        (candidate: MetaAdGroupUrlMappingComparisonInput): boolean =>
          candidate.effectiveFrom <= evaluationDate,
      );
    if (mapping === undefined) continue;
    mappingsByExperienceId.set(experience.experienceId, mapping);
  }

  return mappingsByExperienceId;
}

function indexMappingsByDestinationUrl(
  mappings: readonly MetaAdGroupUrlMappingComparisonInput[],
  channelSlug: "meta",
): ReadonlyMap<string, readonly MetaAdGroupUrlMappingComparisonInput[]> {
  const byDestinationUrl = new Map<
    string,
    MetaAdGroupUrlMappingComparisonInput[]
  >();
  for (const mapping of mappings) {
    if (mapping.channelSlug !== channelSlug) continue;
    const existing = byDestinationUrl.get(mapping.destinationUrl) ?? [];
    existing.push(mapping);
    byDestinationUrl.set(mapping.destinationUrl, existing);
  }
  for (const candidates of byDestinationUrl.values()) {
    candidates.sort(
      (
        left: MetaAdGroupUrlMappingComparisonInput,
        right: MetaAdGroupUrlMappingComparisonInput,
      ): number => right.effectiveFrom.localeCompare(left.effectiveFrom),
    );
  }
  return byDestinationUrl;
}

function memberRowsForExperience(
  experience: IntelligemsExperienceUrlComparison,
): IntelligemsUrlComparisonMemberRow[] {
  return experience.rows.filter(
    (row): row is IntelligemsUrlComparisonMemberRow =>
      row.kind === "intelligems_member",
  );
}

function controlUrlForRows(
  rows: readonly IntelligemsUrlComparisonMemberRow[],
): string | null {
  const controlUrls = [
    ...new Set(
      rows.flatMap((row: IntelligemsUrlComparisonMemberRow): string[] =>
        row.normalizedOriginUrl === null ? [] : [row.normalizedOriginUrl],
      ),
    ),
  ];
  return controlUrls.length === 1 ? (controlUrls[0] ?? null) : null;
}

function controlMemberId(
  experience: IntelligemsExperienceUrlComparison,
  rows: readonly IntelligemsUrlComparisonMemberRow[],
  controlUrl: string,
): string {
  const controlRow =
    rows.find(
      (row: IntelligemsUrlComparisonMemberRow): boolean =>
        row.normalizedDestinationUrl === controlUrl,
    ) ??
    rows.find(
      (row: IntelligemsUrlComparisonMemberRow): boolean => row.isControl,
    ) ??
    null;
  return controlRow?.memberId ?? `${experience.experienceId}:control`;
}

function annotationStatus(
  experience: IntelligemsExperienceUrlComparison,
): Extract<CroSplitTestStatus, "active" | "completed"> | null {
  if (experience.status === "ended") return "completed";
  if (experience.status === "started") return "active";
  return null;
}

function experienceCanAnnotate(
  experience: IntelligemsExperienceUrlComparison,
  query: IntelligemsCroAdGroupAnnotationQuery,
): boolean {
  if (experience.type !== CONTENT_URL_EXPERIENCE_TYPE) return false;
  if (annotationStatus(experience) === null) return false;
  return experienceOverlapsQuery(experience, query);
}

function experienceOverlapsQuery(
  experience: IntelligemsExperienceUrlComparison,
  query: IntelligemsCroAdGroupAnnotationQuery,
): boolean {
  if (experience.startedOn === null) return false;
  if (experience.startedOn > query.until) return false;
  if (experience.endedOn !== null && experience.endedOn < query.since) {
    return false;
  }
  return true;
}

function appendAnnotation(
  annotationsByKey: Record<string, CroSplitTestAdGroupAnnotation[]>,
  canonicalAdGroupKey: string,
  annotation: CroSplitTestAdGroupAnnotation,
): void {
  const annotations = annotationsByKey[canonicalAdGroupKey] ?? [];
  if (
    annotations.some(
      (existing: CroSplitTestAdGroupAnnotation): boolean =>
        existing.testId === annotation.testId &&
        existing.memberId === annotation.memberId &&
        existing.memberRole === annotation.memberRole,
    )
  ) {
    return;
  }
  annotations.push(annotation);
  annotationsByKey[canonicalAdGroupKey] = annotations;
}

function sortAnnotationsByKey(
  annotationsByKey: Record<string, CroSplitTestAdGroupAnnotation[]>,
): CroSplitTestAdGroupAnnotationsByKey {
  const sorted: Record<
    string,
    ReadonlyArray<CroSplitTestAdGroupAnnotation>
  > = {};
  for (const canonicalAdGroupKey of Object.keys(annotationsByKey).sort()) {
    sorted[canonicalAdGroupKey] = [
      ...(annotationsByKey[canonicalAdGroupKey] ?? []),
    ].sort(compareAnnotations);
  }
  return sorted;
}

function compareAnnotations(
  left: CroSplitTestAdGroupAnnotation,
  right: CroSplitTestAdGroupAnnotation,
): number {
  const testCompare = left.testName.localeCompare(right.testName);
  if (testCompare !== 0) return testCompare;
  if (left.memberRole !== right.memberRole) {
    return left.memberRole === "control" ? -1 : 1;
  }
  return left.memberId.localeCompare(right.memberId);
}
