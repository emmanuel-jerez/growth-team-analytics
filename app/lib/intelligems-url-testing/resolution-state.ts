import type {
  IntelligemsAutomationResult,
  IntelligemsNotificationStatus,
  IntelligemsResolutionCaptureStatus,
} from "./resolution-state.types";

export const SUCCESSFUL_INTELLIGEMS_RESOLUTION_CAPTURE_STATUSES: readonly IntelligemsResolutionCaptureStatus[] =
  ["captured_tag", "report_resolved"];

export function isSuccessfulIntelligemsResolutionCaptureStatus(
  status: IntelligemsResolutionCaptureStatus,
): boolean {
  return SUCCESSFUL_INTELLIGEMS_RESOLUTION_CAPTURE_STATUSES.includes(status);
}

export function initialIntelligemsNotificationStatus(
  result: IntelligemsAutomationResult,
): IntelligemsNotificationStatus {
  return result === "blocked" ? "pending" : "not_required";
}
