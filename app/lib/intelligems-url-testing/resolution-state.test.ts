import { describe, expect, it } from "vitest";

import {
  initialIntelligemsNotificationStatus,
  isSuccessfulIntelligemsResolutionCaptureStatus,
} from "./resolution-state";
import {
  INTELLIGEMS_AUTOMATION_REASON_CODES,
  INTELLIGEMS_EXPERIENCE_DISPOSITIONS,
  INTELLIGEMS_RESOLUTION_ERROR_CODES,
} from "./resolution-state.types";

describe("Intelligems resolution state", () => {
  it("distinguishes durable success evidence from blocked attempts", () => {
    expect(isSuccessfulIntelligemsResolutionCaptureStatus("captured_tag")).toBe(
      true,
    );
    expect(
      isSuccessfulIntelligemsResolutionCaptureStatus("report_resolved"),
    ).toBe(true);
    expect(isSuccessfulIntelligemsResolutionCaptureStatus("blocked")).toBe(
      false,
    );
    expect(isSuccessfulIntelligemsResolutionCaptureStatus("failed")).toBe(
      false,
    );
  });

  it("marks only blocked automation outcomes as alertable by default", () => {
    expect(initialIntelligemsNotificationStatus("blocked")).toBe("pending");
    expect(initialIntelligemsNotificationStatus("reconciled")).toBe(
      "not_required",
    );
    expect(initialIntelligemsNotificationStatus("skipped")).toBe(
      "not_required",
    );
    expect(initialIntelligemsNotificationStatus("unchanged")).toBe(
      "not_required",
    );
  });

  it("keeps disposition and reason vocabularies unique", () => {
    expect(new Set(INTELLIGEMS_EXPERIENCE_DISPOSITIONS).size).toBe(
      INTELLIGEMS_EXPERIENCE_DISPOSITIONS.length,
    );
    expect(new Set(INTELLIGEMS_RESOLUTION_ERROR_CODES).size).toBe(
      INTELLIGEMS_RESOLUTION_ERROR_CODES.length,
    );
    expect(new Set(INTELLIGEMS_AUTOMATION_REASON_CODES).size).toBe(
      INTELLIGEMS_AUTOMATION_REASON_CODES.length,
    );
  });
});
