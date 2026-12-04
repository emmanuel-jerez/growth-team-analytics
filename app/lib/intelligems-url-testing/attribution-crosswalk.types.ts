import type { IntelligemsResolutionErrorCode } from "./resolution-state.types";

export const ATTRIBUTION_CROSSWALK_SOURCE_KINDS = [
  "amazon_attribution_tag_registry",
] as const;

export type AttributionCrosswalkSourceKind =
  (typeof ATTRIBUTION_CROSSWALK_SOURCE_KINDS)[number];

export const ATTRIBUTION_CROSSWALK_SOURCE_STATUSES = [
  "active",
  "inactive",
  "unknown",
] as const;

export type AttributionCrosswalkSourceStatus =
  (typeof ATTRIBUTION_CROSSWALK_SOURCE_STATUSES)[number];

export interface AttributionCrosswalkSourceRecordInput {
  attributionTag: string;
  campaignName: string;
  adGroupName: string;
  expectedProductSlug: string;
  expectedChannelSlug: "meta" | "tiktok";
  expectedCountryCode: "USA";
  sourceKind: AttributionCrosswalkSourceKind;
  sourceRecordId: string;
  sourceStatus: AttributionCrosswalkSourceStatus;
  sourceUpdatedAt: Date | null;
  verifiedAt: Date;
  effectiveFrom: Date;
  effectiveTo?: Date | null;
}

export interface ValidatedAttributionCrosswalkRecord {
  attributionTag: string;
  campaignName: string;
  adGroupName: string;
  amazonAttributionKey: string;
  canonicalAdGroupKey: string;
  productSlug: string;
  channelSlug: "meta" | "tiktok";
  countryCode: "USA";
  sourceKind: AttributionCrosswalkSourceKind;
  sourceRecordId: string;
  sourceStatus: AttributionCrosswalkSourceStatus;
  sourceUpdatedAt: Date | null;
  firstVerifiedAt: Date;
  lastVerifiedAt: Date;
  effectiveFrom: Date;
  effectiveTo: Date | null;
  effectiveToInferred: boolean;
}

export interface ResolvedAttributionCrosswalkIdentity {
  status: "resolved";
  attributionTag: string;
  campaignName: string;
  adGroupName: string;
  amazonAttributionKey: string;
  canonicalAdGroupKey: string;
  productSlug: string;
  channelSlug: "meta" | "tiktok";
  countryCode: "USA";
  sourceKind: AttributionCrosswalkSourceKind;
  sourceRecordId: string;
  sourceUpdatedAt: Date | null;
  verifiedAt: Date;
  effectiveFrom: Date;
  effectiveTo: Date | null;
  effectiveToInferred: boolean;
}

export interface BlockedAttributionCrosswalkIdentity {
  status: "blocked";
  attributionTag: string;
  errorCode: Extract<
    IntelligemsResolutionErrorCode,
    | "crosswalk_missing"
    | "crosswalk_conflict"
    | "crosswalk_inactive"
    | "reporting_identity_conflict"
  >;
}

export type AttributionCrosswalkResolution =
  ResolvedAttributionCrosswalkIdentity | BlockedAttributionCrosswalkIdentity;

export interface AttributionCrosswalkRequest {
  attributionTag: string;
  observedAt: Date;
}

export interface AttributionCrosswalkDao {
  importSourceRecords(
    inputs: readonly AttributionCrosswalkSourceRecordInput[],
  ): Promise<{ recordsImported: number }>;
  resolveAttributionTag(
    input: AttributionCrosswalkRequest,
  ): Promise<AttributionCrosswalkResolution>;
  /**
   * Batched form of `resolveAttributionTag`: resolves every request with two
   * round trips total (one crosswalk read, one reporting-identity read)
   * instead of two per request. Keyed by `attributionCrosswalkRequestKey`.
   */
  resolveAttributionTags(
    requests: readonly AttributionCrosswalkRequest[],
  ): Promise<ReadonlyMap<string, AttributionCrosswalkResolution>>;
}
