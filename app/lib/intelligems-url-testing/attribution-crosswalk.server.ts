import { and, asc, eq, gt, inArray, isNull, lt, or, sql } from "drizzle-orm";

import { buildAmazonAttributionMemberKey } from "../cro-split-tests/cro-split-test-validation";
import type { Database } from "../db";
import {
  dailyAttributionPerformance,
  intelligemsAttributionCrosswalk,
} from "../db/schema";
import { canonicalizeAttributionAdGroup } from "../ingest/attribution-ad-group-canonicalizer.server";
import { parseAttributionCampaignName } from "../ingest/attribution-campaign-parser.server";
import type {
  AttributionCrosswalkDao,
  AttributionCrosswalkRequest,
  AttributionCrosswalkResolution,
  AttributionCrosswalkSourceRecordInput,
  BlockedAttributionCrosswalkIdentity,
  ResolvedAttributionCrosswalkIdentity,
  ValidatedAttributionCrosswalkRecord,
} from "./attribution-crosswalk.types";

type AttributionCrosswalkRow =
  typeof intelligemsAttributionCrosswalk.$inferSelect;

type ReportingIdentityRow = Pick<
  typeof dailyAttributionPerformance.$inferSelect,
  | "campaignName"
  | "adGroupName"
  | "canonicalAdGroupKey"
  | "productSlug"
  | "channelSlug"
  | "countryCode"
>;

/**
 * Stable identity of a crosswalk lookup. Batched resolution dedupes on this
 * key, so two members observing the same tag at the same instant cost one
 * resolution.
 */
export function attributionCrosswalkRequestKey(
  request: AttributionCrosswalkRequest,
): string {
  return `${request.attributionTag}\u0000${request.observedAt.getTime()}`;
}

const ATTRIBUTION_TAG_RE: RegExp = /^maas_adg_[a-z0-9_-]+$/iu;

export class AttributionCrosswalkValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AttributionCrosswalkValidationError";
  }
}

export function validateAttributionCrosswalkSourceRecord(
  input: AttributionCrosswalkSourceRecordInput,
): ValidatedAttributionCrosswalkRecord {
  requireExactText(input.attributionTag, "attributionTag");
  requireExactText(input.campaignName, "campaignName");
  requireExactText(input.adGroupName, "adGroupName");
  requireExactText(input.sourceRecordId, "sourceRecordId");

  if (!ATTRIBUTION_TAG_RE.test(input.attributionTag)) {
    throw new AttributionCrosswalkValidationError(
      `Invalid exact maas attribution tag "${input.attributionTag}".`,
    );
  }
  if (
    Number.isNaN(input.verifiedAt.getTime()) ||
    Number.isNaN(input.effectiveFrom.getTime()) ||
    (input.sourceUpdatedAt !== null &&
      Number.isNaN(input.sourceUpdatedAt.getTime())) ||
    (input.effectiveTo !== undefined &&
      input.effectiveTo !== null &&
      Number.isNaN(input.effectiveTo.getTime()))
  ) {
    throw new AttributionCrosswalkValidationError(
      "Crosswalk timestamps must be valid dates.",
    );
  }
  if (
    input.effectiveTo !== undefined &&
    input.effectiveTo !== null &&
    input.effectiveTo <= input.effectiveFrom
  ) {
    throw new AttributionCrosswalkValidationError(
      "effectiveTo must be later than effectiveFrom.",
    );
  }

  const parsedCampaign = parseAttributionCampaignName(input.campaignName);
  if (parsedCampaign === null) {
    throw new AttributionCrosswalkValidationError(
      `Campaign "${input.campaignName}" is not a reportable Amazon Attribution campaign.`,
    );
  }
  if (
    parsedCampaign.productSlug !== input.expectedProductSlug ||
    parsedCampaign.channelSlug !== input.expectedChannelSlug ||
    parsedCampaign.country !== input.expectedCountryCode
  ) {
    throw new AttributionCrosswalkValidationError(
      `Campaign dimensions do not match the verified source contract for "${input.campaignName}".`,
    );
  }

  const canonicalIdentity = canonicalizeAttributionAdGroup(
    input.campaignName,
    input.adGroupName,
  );

  return {
    attributionTag: input.attributionTag,
    campaignName: input.campaignName,
    adGroupName: input.adGroupName,
    amazonAttributionKey: buildAmazonAttributionMemberKey({
      campaignName: input.campaignName,
      adGroupName: input.adGroupName,
    }),
    canonicalAdGroupKey: canonicalIdentity.canonicalAdGroupKey,
    productSlug: parsedCampaign.productSlug,
    channelSlug: parsedCampaign.channelSlug,
    countryCode: parsedCampaign.country,
    sourceKind: input.sourceKind,
    sourceRecordId: input.sourceRecordId,
    sourceStatus: input.sourceStatus,
    sourceUpdatedAt: input.sourceUpdatedAt,
    firstVerifiedAt: input.verifiedAt,
    lastVerifiedAt: input.verifiedAt,
    effectiveFrom: input.effectiveFrom,
    effectiveTo: input.effectiveTo ?? null,
    effectiveToInferred: false,
  };
}

export function createAttributionCrosswalkDao(
  db: Database,
): AttributionCrosswalkDao {
  async function resolveAttributionTags(
    requests: readonly AttributionCrosswalkRequest[],
  ): Promise<ReadonlyMap<string, AttributionCrosswalkResolution>> {
    const resolutions = new Map<string, AttributionCrosswalkResolution>();
    const pending = new Map<string, AttributionCrosswalkRequest>();
    for (const request of requests) {
      const key = attributionCrosswalkRequestKey(request);
      if (resolutions.has(key) || pending.has(key)) continue;
      if (
        !ATTRIBUTION_TAG_RE.test(request.attributionTag) ||
        Number.isNaN(request.observedAt.getTime())
      ) {
        resolutions.set(
          key,
          blocked(request.attributionTag, "crosswalk_missing"),
        );
        continue;
      }
      pending.set(key, request);
    }
    if (pending.size === 0) return resolutions;

    const rows = await db
      .select()
      .from(intelligemsAttributionCrosswalk)
      .where(
        inArray(intelligemsAttributionCrosswalk.attributionTag, [
          ...new Set([...pending.values()].map((r) => r.attributionTag)),
        ]),
      );
    const rowsByTag = groupBy(rows, (row) => row.attributionTag);

    // Effective-interval selection moves from the WHERE clause to memory: the
    // batch reads every interval for the requested tags once, then each
    // request picks the interval covering its own observedAt.
    const selected = new Map<string, AttributionCrosswalkRow>();
    for (const [key, request] of pending) {
      const effective = (rowsByTag.get(request.attributionTag) ?? []).filter(
        (row) =>
          row.effectiveFrom <= request.observedAt &&
          (row.effectiveTo === null || row.effectiveTo > request.observedAt),
      );
      const candidate = selectCrosswalkCandidate(effective);
      if (candidate === null || "errorCode" in candidate) {
        resolutions.set(
          key,
          blocked(
            request.attributionTag,
            candidate === null ? "crosswalk_missing" : candidate.errorCode,
          ),
        );
        continue;
      }
      selected.set(key, candidate.row);
    }
    if (selected.size === 0) return resolutions;

    const reportingRowsByIdentity = await loadReportingIdentityRows(db, [
      ...selected.values(),
    ]);
    for (const [key, candidate] of selected) {
      resolutions.set(
        key,
        resolveAgainstReportingIdentity(
          candidate,
          reportingRowsByIdentity.get(reportingIdentityKey(candidate)) ?? [],
        ),
      );
    }
    return resolutions;
  }

  return {
    resolveAttributionTags,

    async resolveAttributionTag(
      input: AttributionCrosswalkRequest,
    ): Promise<AttributionCrosswalkResolution> {
      const resolutions = await resolveAttributionTags([input]);
      return (
        resolutions.get(attributionCrosswalkRequestKey(input)) ??
        blocked(input.attributionTag, "crosswalk_missing")
      );
    },

    async importSourceRecords(
      inputs: readonly AttributionCrosswalkSourceRecordInput[],
    ): Promise<{ recordsImported: number }> {
      const records: ValidatedAttributionCrosswalkRecord[] = inputs.map(
        validateAttributionCrosswalkSourceRecord,
      );

      for (const record of records) {
        const nextRows = await db
          .select({
            effectiveFrom: intelligemsAttributionCrosswalk.effectiveFrom,
          })
          .from(intelligemsAttributionCrosswalk)
          .where(
            and(
              eq(
                intelligemsAttributionCrosswalk.attributionTag,
                record.attributionTag,
              ),
              gt(
                intelligemsAttributionCrosswalk.effectiveFrom,
                record.effectiveFrom,
              ),
            ),
          )
          .orderBy(asc(intelligemsAttributionCrosswalk.effectiveFrom))
          .limit(1);
        const nextEffectiveFrom = nextRows[0]?.effectiveFrom ?? null;
        if (
          record.effectiveTo !== null &&
          nextEffectiveFrom !== null &&
          record.effectiveTo > nextEffectiveFrom
        ) {
          throw new AttributionCrosswalkValidationError(
            `Source record "${record.sourceRecordId}" overlaps a later effective interval.`,
          );
        }
        const normalizedRecord: ValidatedAttributionCrosswalkRecord = {
          ...record,
          effectiveTo: record.effectiveTo ?? nextEffectiveFrom,
          effectiveToInferred:
            record.effectiveTo === null && nextEffectiveFrom !== null,
        };

        const existingRows = await db
          .select()
          .from(intelligemsAttributionCrosswalk)
          .where(
            and(
              eq(
                intelligemsAttributionCrosswalk.sourceKind,
                normalizedRecord.sourceKind,
              ),
              eq(
                intelligemsAttributionCrosswalk.sourceRecordId,
                normalizedRecord.sourceRecordId,
              ),
              eq(
                intelligemsAttributionCrosswalk.effectiveFrom,
                normalizedRecord.effectiveFrom,
              ),
            ),
          )
          .limit(1);
        const existing = existingRows[0];
        if (
          existing !== undefined &&
          (existing.attributionTag !== normalizedRecord.attributionTag ||
            existing.amazonAttributionKey !==
              normalizedRecord.amazonAttributionKey ||
            existing.sourceStatus !== normalizedRecord.sourceStatus ||
            existing.effectiveTo?.getTime() !==
              normalizedRecord.effectiveTo?.getTime() ||
            existing.effectiveToInferred !==
              normalizedRecord.effectiveToInferred)
        ) {
          throw new AttributionCrosswalkValidationError(
            `Source record "${normalizedRecord.sourceRecordId}" changed immutable identity, status, or effective bounds at the same effective time.`,
          );
        }

        const authoritativeOverlaps = await db
          .select({
            sourceRecordId: intelligemsAttributionCrosswalk.sourceRecordId,
          })
          .from(intelligemsAttributionCrosswalk)
          .where(
            and(
              eq(
                intelligemsAttributionCrosswalk.attributionTag,
                normalizedRecord.attributionTag,
              ),
              lt(
                intelligemsAttributionCrosswalk.effectiveFrom,
                normalizedRecord.effectiveFrom,
              ),
              gt(
                intelligemsAttributionCrosswalk.effectiveTo,
                normalizedRecord.effectiveFrom,
              ),
              eq(intelligemsAttributionCrosswalk.effectiveToInferred, false),
            ),
          )
          .limit(1);
        if (authoritativeOverlaps.length > 0) {
          throw new AttributionCrosswalkValidationError(
            `Source record "${normalizedRecord.sourceRecordId}" overlaps authoritative bounds for "${authoritativeOverlaps[0]?.sourceRecordId}".`,
          );
        }

        const closePreviousIntervals = db
          .update(intelligemsAttributionCrosswalk)
          .set({
            effectiveTo: normalizedRecord.effectiveFrom,
            effectiveToInferred: true,
          })
          .where(
            and(
              eq(
                intelligemsAttributionCrosswalk.attributionTag,
                normalizedRecord.attributionTag,
              ),
              lt(
                intelligemsAttributionCrosswalk.effectiveFrom,
                normalizedRecord.effectiveFrom,
              ),
              or(
                isNull(intelligemsAttributionCrosswalk.effectiveTo),
                and(
                  eq(intelligemsAttributionCrosswalk.effectiveToInferred, true),
                  gt(
                    intelligemsAttributionCrosswalk.effectiveTo,
                    normalizedRecord.effectiveFrom,
                  ),
                ),
              ),
            ),
          );
        const upsertCurrentInterval = db
          .insert(intelligemsAttributionCrosswalk)
          .values(normalizedRecord)
          .onConflictDoUpdate({
            target: [
              intelligemsAttributionCrosswalk.sourceKind,
              intelligemsAttributionCrosswalk.sourceRecordId,
              intelligemsAttributionCrosswalk.effectiveFrom,
            ],
            set: {
              sourceUpdatedAt: sql`CASE
                WHEN excluded.source_updated_at IS NULL
                  THEN ${intelligemsAttributionCrosswalk.sourceUpdatedAt}
                WHEN ${intelligemsAttributionCrosswalk.sourceUpdatedAt} IS NULL
                  THEN excluded.source_updated_at
                ELSE GREATEST(
                  ${intelligemsAttributionCrosswalk.sourceUpdatedAt},
                  excluded.source_updated_at
                )
              END`,
              lastVerifiedAt: sql`GREATEST(
                ${intelligemsAttributionCrosswalk.lastVerifiedAt},
                excluded.last_verified_at
              )`,
            },
          });
        await db.batch([closePreviousIntervals, upsertCurrentInterval]);
      }

      return { recordsImported: records.length };
    },
  };
}

/**
 * Picks the one crosswalk interval that speaks for a tag at an instant, or the
 * reason no single interval does. `null` means no interval covered the
 * instant.
 */
function selectCrosswalkCandidate(
  candidates: readonly AttributionCrosswalkRow[],
):
  | { row: AttributionCrosswalkRow }
  | Pick<BlockedAttributionCrosswalkIdentity, "errorCode">
  | null {
  if (candidates.length === 0) return null;

  const identities = new Set(
    candidates.map((candidate) => candidate.amazonAttributionKey),
  );
  if (identities.size !== 1) return { errorCode: "crosswalk_conflict" };

  const sourceStatuses = new Set(
    candidates.map((candidate) => candidate.sourceStatus),
  );
  if (sourceStatuses.size !== 1) return { errorCode: "crosswalk_conflict" };

  const usableCandidates = candidates.filter(
    (candidate) => candidate.sourceStatus !== "inactive",
  );
  if (usableCandidates.length === 0) return { errorCode: "crosswalk_inactive" };

  return { row: newestVerifiedCandidate(usableCandidates) };
}

function resolveAgainstReportingIdentity(
  candidate: AttributionCrosswalkRow,
  reportingRows: readonly ReportingIdentityRow[],
): AttributionCrosswalkResolution {
  if (
    reportingRows.length === 0 ||
    reportingRows.some(
      (row) =>
        row.campaignName !== candidate.campaignName ||
        row.adGroupName !== candidate.adGroupName ||
        row.canonicalAdGroupKey !== candidate.canonicalAdGroupKey ||
        row.productSlug !== candidate.productSlug ||
        row.channelSlug !== candidate.channelSlug ||
        row.countryCode !== candidate.countryCode,
    )
  ) {
    return blocked(candidate.attributionTag, "reporting_identity_conflict");
  }

  if (
    (candidate.channelSlug !== "meta" && candidate.channelSlug !== "tiktok") ||
    candidate.countryCode !== "USA" ||
    candidate.sourceKind !== "amazon_attribution_tag_registry"
  ) {
    return blocked(candidate.attributionTag, "reporting_identity_conflict");
  }

  const resolved: ResolvedAttributionCrosswalkIdentity = {
    status: "resolved",
    attributionTag: candidate.attributionTag,
    campaignName: candidate.campaignName,
    adGroupName: candidate.adGroupName,
    amazonAttributionKey: candidate.amazonAttributionKey,
    canonicalAdGroupKey: candidate.canonicalAdGroupKey,
    productSlug: candidate.productSlug,
    channelSlug: candidate.channelSlug,
    countryCode: candidate.countryCode,
    sourceKind: candidate.sourceKind,
    sourceRecordId: candidate.sourceRecordId,
    sourceUpdatedAt: candidate.sourceUpdatedAt,
    verifiedAt: candidate.lastVerifiedAt,
    effectiveFrom: candidate.effectiveFrom,
    effectiveTo: candidate.effectiveTo,
    effectiveToInferred: candidate.effectiveToInferred,
  };
  return resolved;
}

/**
 * Reads the reporting rows backing every selected crosswalk identity in one
 * query, grouped by the (campaign, ad group) pair the identity check compares
 * against. `selectDistinct` is safe here because the check only asks whether
 * every backing row carries the same dimensions.
 */
async function loadReportingIdentityRows(
  db: Database,
  candidates: readonly AttributionCrosswalkRow[],
): Promise<ReadonlyMap<string, ReportingIdentityRow[]>> {
  const identities = new Map<string, AttributionCrosswalkRow>();
  for (const candidate of candidates) {
    identities.set(reportingIdentityKey(candidate), candidate);
  }
  if (identities.size === 0) return new Map();

  const rows = await db
    .selectDistinct({
      campaignName: dailyAttributionPerformance.campaignName,
      adGroupName: dailyAttributionPerformance.adGroupName,
      canonicalAdGroupKey: dailyAttributionPerformance.canonicalAdGroupKey,
      productSlug: dailyAttributionPerformance.productSlug,
      channelSlug: dailyAttributionPerformance.channelSlug,
      countryCode: dailyAttributionPerformance.countryCode,
    })
    .from(dailyAttributionPerformance)
    .where(
      or(
        ...[...identities.values()].map((candidate) =>
          and(
            eq(
              dailyAttributionPerformance.campaignName,
              candidate.campaignName,
            ),
            eq(dailyAttributionPerformance.adGroupName, candidate.adGroupName),
          ),
        ),
      ),
    );

  return groupBy(rows, reportingIdentityKey);
}

function reportingIdentityKey(row: {
  campaignName: string | null;
  adGroupName: string | null;
}): string {
  return `${row.campaignName ?? ""}\u0000${row.adGroupName ?? ""}`;
}

function groupBy<Row>(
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

function requireExactText(value: string, field: string): void {
  if (value.length === 0 || value.trim() !== value) {
    throw new AttributionCrosswalkValidationError(
      `${field} must be non-empty exact source text without surrounding whitespace.`,
    );
  }
}

function newestVerifiedCandidate<Row extends { lastVerifiedAt: Date }>(
  rows: readonly Row[],
): Row {
  const sorted: Row[] = [...rows].sort(
    (left, right) =>
      right.lastVerifiedAt.getTime() - left.lastVerifiedAt.getTime(),
  );
  const row = sorted[0];
  if (row === undefined) {
    throw new Error("Expected at least one usable crosswalk candidate.");
  }
  return row;
}

function blocked(
  attributionTag: string,
  errorCode:
    | "crosswalk_missing"
    | "crosswalk_conflict"
    | "crosswalk_inactive"
    | "reporting_identity_conflict",
): AttributionCrosswalkResolution {
  return { status: "blocked", attributionTag, errorCode };
}
