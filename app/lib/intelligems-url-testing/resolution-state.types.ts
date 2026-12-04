import type {
  IntelligemsAutomationAttempt,
  IntelligemsExperienceDisposition,
  IntelligemsMemberResolutionObservation,
} from "../db";

export const INTELLIGEMS_RESOLUTION_CAPTURE_STATUSES = [
  "captured_tag",
  "report_resolved",
  "blocked",
  "failed",
] as const;

export type IntelligemsResolutionCaptureStatus =
  (typeof INTELLIGEMS_RESOLUTION_CAPTURE_STATUSES)[number];

export const INTELLIGEMS_RESOLUTION_METHODS = [
  "live_http",
  "historical_import",
  "verified_crosswalk",
] as const;

export type IntelligemsResolutionMethod =
  (typeof INTELLIGEMS_RESOLUTION_METHODS)[number];

export const INTELLIGEMS_RESOLUTION_ERROR_CODES = [
  "missing_effective_url",
  "invalid_effective_url",
  "disallowed_host",
  "private_network_denied",
  "redirect_limit_exceeded",
  "body_limit_exceeded",
  "timeout",
  "http_error",
  "unsupported_page",
  "no_attribution_link",
  "ambiguous_attribution_tags",
  "missing_live_evidence",
  "skipped_redirect",
  "crosswalk_missing",
  "crosswalk_conflict",
  "crosswalk_inactive",
  "reporting_identity_conflict",
] as const;

export type IntelligemsResolutionErrorCode =
  (typeof INTELLIGEMS_RESOLUTION_ERROR_CODES)[number];

export const INTELLIGEMS_EXPERIENCE_DISPOSITIONS = [
  "default",
  "ignored",
  "excluded_non_attribution",
] as const;

export type IntelligemsExperienceDispositionValue =
  (typeof INTELLIGEMS_EXPERIENCE_DISPOSITIONS)[number];

export type IntelligemsDispositionActorKind = "system" | "user";

export const INTELLIGEMS_AUTOMATION_RESULTS = [
  "reconciled",
  "blocked",
  "skipped",
  "unchanged",
] as const;

export type IntelligemsAutomationResult =
  (typeof INTELLIGEMS_AUTOMATION_RESULTS)[number];

export const INTELLIGEMS_AUTOMATION_REASON_CODES = [
  "unsupported_experience_type",
  "invalid_control_count",
  "missing_variant",
  "unsupported_lifecycle_status",
  "ignored",
  "excluded_non_attribution",
  "missing_control_mapping",
  "ambiguous_control_mapping",
  "non_exact_control_mapping",
  "missing_effective_url",
  "skipped_non_control",
  "duplicate_member_destination",
  "missing_live_evidence",
  "capture_failed",
  "ambiguous_attribution_tags",
  "missing_attribution_tag",
  "missing_reporting_identity",
  "conflicting_reporting_identity",
  "conflicting_analytics_dimensions",
  "duplicate_local_test",
  "archived_local_test",
  "winner_protected",
  "generated_draft_invalid",
  "optimistic_concurrency_conflict",
] as const;

export type IntelligemsAutomationReasonCode =
  (typeof INTELLIGEMS_AUTOMATION_REASON_CODES)[number];

export type IntelligemsNotificationStatus =
  "not_required" | "pending" | "sent" | "failed";

interface IntelligemsResolutionObservationInputBase {
  experienceId: string;
  variationId: string;
  redirectId: string;
  ingestRunId: string;
  effectiveUrl: string | null;
  urlGeniusUrl?: string | null;
  finalAllowedUrl?: string | null;
  attributionTag?: string | null;
  amazonAttributionCampaignName?: string | null;
  amazonAttributionAdGroupName?: string | null;
  amazonAttributionKey?: string | null;
  canonicalAdGroupKey?: string | null;
  resolutionMethod?: IntelligemsResolutionMethod | null;
  sanitizedEvidence?: unknown;
  observedAt?: Date;
  liveCapture: boolean;
  errorCode?: IntelligemsResolutionErrorCode | null;
}

export type AppendIntelligemsResolutionObservationInput =
  IntelligemsResolutionObservationInputBase &
    (
      | {
          captureStatus: "captured_tag";
          attributionTag: string;
          errorCode?: null;
        }
      | {
          captureStatus: "report_resolved";
          attributionTag: string;
          amazonAttributionCampaignName: string;
          amazonAttributionAdGroupName: string;
          amazonAttributionKey: string;
          errorCode?: null;
        }
      | {
          captureStatus: "blocked" | "failed";
          errorCode: IntelligemsResolutionErrorCode;
        }
    );

export interface AppendIntelligemsExperienceDispositionInput {
  experienceId: string;
  disposition: IntelligemsExperienceDispositionValue;
  reason: string;
  actorKind: IntelligemsDispositionActorKind;
  actorClerkUserId?: string | null;
  actorEmail?: string | null;
  createdAt?: Date;
}

interface IntelligemsAutomationAttemptInputBase {
  experienceId: string;
  fingerprint: string;
  observedAt?: Date;
  lastIngestRunId?: string | null;
  notificationStatus?: IntelligemsNotificationStatus;
}

export type RecordIntelligemsAutomationAttemptInput =
  IntelligemsAutomationAttemptInputBase &
    (
      | {
          result: "blocked";
          reasonCode: IntelligemsAutomationReasonCode;
        }
      | {
          result: Exclude<IntelligemsAutomationResult, "blocked">;
          reasonCode?: null;
        }
    );

export interface UpdateIntelligemsAttemptNotificationInput {
  attemptId: string;
  notificationStatus: IntelligemsNotificationStatus;
  notifiedAt?: Date | null;
}

export interface IntelligemsResolutionStateDao {
  appendObservation(
    input: AppendIntelligemsResolutionObservationInput,
  ): Promise<IntelligemsMemberResolutionObservation>;
  loadLastSuccessfulLiveCapture(input: {
    experienceId: string;
    variationId: string;
    redirectId: string;
  }): Promise<IntelligemsMemberResolutionObservation | null>;
  appendDisposition(
    input: AppendIntelligemsExperienceDispositionInput,
  ): Promise<IntelligemsExperienceDisposition>;
  loadCurrentDisposition(
    experienceId: string,
  ): Promise<IntelligemsExperienceDisposition | null>;
  recordAttempt(
    input: RecordIntelligemsAutomationAttemptInput,
  ): Promise<IntelligemsAutomationAttempt>;
  updateAttemptNotification(
    input: UpdateIntelligemsAttemptNotificationInput,
  ): Promise<IntelligemsAutomationAttempt>;
}
