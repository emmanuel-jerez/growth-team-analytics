export type IntelligemsUrlMismatchReasonCode =
  | "unsupported_experience_type"
  | "skipped_redirect"
  | "missing_normalized_origin_url"
  | "missing_normalized_destination_url"
  | "missing_product_url_mapping"
  | "missing_meta_ad_group_url_mapping"
  | "ambiguous_product_url_mapping"
  | "ambiguous_meta_ad_group_url_mapping"
  | "ambiguous_cro_split_test_mapping"
  | "local_cro_member_missing_from_intelligems"
  | "raw_destination_url_differs"
  | "destination_query_params_present";

export type IntelligemsUrlSuggestedActionCode =
  | "review_unsupported_experience_type"
  | "review_skipped_redirect"
  | "fix_intelligems_redirect_url"
  | "create_destination_url_mapping"
  | "create_meta_ad_group_url_mapping"
  | "review_duplicate_product_url_mappings"
  | "review_duplicate_meta_ad_group_url_mappings"
  | "review_duplicate_local_cro_split_tests"
  | "reconcile_local_cro_member_from_intelligems"
  | "review_destination_url_canonicalization";

export interface IntelligemsUrlComparisonExperienceInput {
  experienceId: string;
  name: string;
  type: string;
  category: string;
  status: string;
  startedAt: Date | null;
  pausedAt: Date | null;
  endedAt: Date | null;
  lastUpdatedAt: Date | null;
  fetchedAt: Date;
}

export interface IntelligemsSplitUrlMemberComparisonInput {
  id: string;
  experienceId: string;
  variationId: string;
  redirectId: string;
  variationName: string;
  isControl: boolean;
  splitPercentage: string | null;
  displayOrder: number | null;
  redirectGroup: number | null;
  originUrl: string | null;
  destinationUrl: string | null;
  queryParams: unknown;
  redirectType: string | null;
  filterType: string | null;
  redirectOnce: boolean | null;
  skip: boolean | null;
  normalizedOriginUrl: string | null;
  normalizedDestinationUrl: string | null;
  fetchedAt: Date;
  ingestRunId: string | null;
}

export interface DestinationUrlMappingComparisonInput {
  id: string;
  destinationUrl: string;
  channelSlug: string;
  countryCode: string;
  productSlug: string;
  label: string;
  status: string;
}

export interface MetaAdGroupUrlMappingComparisonInput {
  channelSlug: string;
  destinationUrl: string;
  effectiveFrom: string;
  campaignName: string;
  adGroupName: string;
  canonicalAdGroupKey: string;
  productSlug: string;
  countryCode: string;
  label: string | null;
  uniqueUrlId: string | null;
}

export interface CroSplitTestComparisonInput {
  id: string;
  name: string;
  productSlug: string;
  channelSlug: string;
  controlUrl: string;
  startsOn: string;
  endsOn: string | null;
  status: string;
  version: number;
}

export interface CroSplitTestMemberComparisonInput {
  id: string;
  testId: string;
  role: string;
  destinationUrl: string;
  splitPercentage: string | null;
  amazonAttributionCampaignName: string;
  amazonAttributionAdGroupName: string;
  canonicalAdGroupKey: string | null;
}

export interface IntelligemsUrlMappingComparisonInput {
  experiences: readonly IntelligemsUrlComparisonExperienceInput[];
  splitUrlMembers: readonly IntelligemsSplitUrlMemberComparisonInput[];
  destinationUrlMappings: readonly DestinationUrlMappingComparisonInput[];
  metaAdGroupUrlMappings: readonly MetaAdGroupUrlMappingComparisonInput[];
  croSplitTests: readonly CroSplitTestComparisonInput[];
  croSplitTestMembers: readonly CroSplitTestMemberComparisonInput[];
  evaluationDate?: string | undefined;
}

export interface IntelligemsUrlMismatchReason {
  code: IntelligemsUrlMismatchReasonCode;
  message: string;
}

export interface IntelligemsUrlSuggestedAction {
  code: IntelligemsUrlSuggestedActionCode;
  message: string;
  targetUrl: string | null;
  localCroSplitTestId: string | null;
  localCroSplitTestMemberId: string | null;
}

export interface MatchedDestinationUrlMapping {
  id: string;
  destinationUrl: string;
  channelSlug: string;
  countryCode: string;
  productSlug: string;
  label: string;
}

export interface MatchedMetaAdGroupUrlMapping {
  channelSlug: string;
  destinationUrl: string;
  effectiveFrom: string;
  campaignName: string;
  adGroupName: string;
  canonicalAdGroupKey: string;
  productSlug: string;
  countryCode: string;
  label: string | null;
  uniqueUrlId: string | null;
}

export interface MatchedCroSplitTest {
  id: string;
  name: string;
  productSlug: string;
  channelSlug: string;
  controlUrl: string;
  startsOn: string;
  endsOn: string | null;
  status: string;
  version: number;
}

export interface MatchedCroSplitTestMember {
  id: string;
  testId: string;
  role: string;
  destinationUrl: string;
  splitPercentage: string | null;
  amazonAttributionCampaignName: string;
  amazonAttributionAdGroupName: string;
  canonicalAdGroupKey: string | null;
}

export interface IntelligemsUrlComparisonMemberRow {
  kind: "intelligems_member";
  experienceId: string;
  experienceName: string;
  experienceType: string;
  experienceStatus: string;
  startedOn: string | null;
  endedOn: string | null;
  memberId: string;
  variationId: string;
  redirectId: string;
  variationName: string;
  isControl: boolean;
  splitPercentage: string | null;
  originUrl: string | null;
  destinationUrl: string | null;
  normalizedOriginUrl: string | null;
  normalizedDestinationUrl: string | null;
  matchedDestinationUrlMapping: MatchedDestinationUrlMapping | null;
  matchedDestinationUrlMappings: MatchedDestinationUrlMapping[];
  matchedMetaAdGroupUrlMapping: MatchedMetaAdGroupUrlMapping | null;
  matchedMetaAdGroupUrlMappings: MatchedMetaAdGroupUrlMapping[];
  matchedCroSplitTest: MatchedCroSplitTest | null;
  matchedCroSplitTestMember: MatchedCroSplitTestMember | null;
  mismatchReasons: IntelligemsUrlMismatchReason[];
  suggestedActions: IntelligemsUrlSuggestedAction[];
}

export interface IntelligemsLocalCroMemberGapRow {
  kind: "local_cro_member";
  experienceId: string;
  experienceName: string;
  experienceType: string;
  experienceStatus: string;
  startedOn: string | null;
  endedOn: string | null;
  normalizedDestinationUrl: string;
  matchedCroSplitTest: MatchedCroSplitTest;
  matchedCroSplitTestMember: MatchedCroSplitTestMember;
  mismatchReasons: IntelligemsUrlMismatchReason[];
  suggestedActions: IntelligemsUrlSuggestedAction[];
}

export type IntelligemsUrlComparisonRow =
  IntelligemsUrlComparisonMemberRow | IntelligemsLocalCroMemberGapRow;

export interface IntelligemsExperienceUrlComparison {
  experienceId: string;
  name: string;
  type: string;
  status: string;
  startedOn: string | null;
  endedOn: string | null;
  fetchedAt: Date;
  rows: IntelligemsUrlComparisonRow[];
  mismatchReasons: IntelligemsUrlMismatchReason[];
  suggestedActions: IntelligemsUrlSuggestedAction[];
}

export interface IntelligemsUrlMappingComparisonTotals {
  experienceCount: number;
  rowCount: number;
  mismatchedRowCount: number;
  suggestedActionCount: number;
}

export interface IntelligemsUrlMappingComparison {
  experiences: IntelligemsExperienceUrlComparison[];
  /** @deprecated Read rows from each experience. This compatibility accessor is not serialized. */
  rows: IntelligemsUrlComparisonRow[];
  totals: IntelligemsUrlMappingComparisonTotals;
}
