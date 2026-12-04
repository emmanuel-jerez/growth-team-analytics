import type { IntelligemsAutomationCandidate } from "./automatic-reconciliation.types";
import type { IntelligemsExperienceDispositionValue } from "./resolution-state.types";

export const INTELLIGEMS_INITIAL_ROLLOUT_WINDOW = {
  label: "July 2026",
  startsAt: new Date("2026-07-01T07:00:00.000Z"),
  endsBefore: new Date("2026-08-01T07:00:00.000Z"),
} as const;

export interface IntelligemsApprovedRolloutDisposition {
  experienceId: string;
  expectedName: string;
  disposition: Exclude<IntelligemsExperienceDispositionValue, "default">;
  reason: string;
}

export const INTELLIGEMS_APPROVED_ROLLOUT_DISPOSITIONS: readonly IntelligemsApprovedRolloutDisposition[] =
  [
    {
      experienceId: "0592eabb-3e5e-4d2e-9cc5-567ee1a4f7fb",
      expectedName: "Dev Installation Test - Split URL",
      disposition: "ignored",
      reason:
        "Development installation experience; excluded from the July 2026 production rollout.",
    },
    {
      experienceId: "21c6e940-c3f3-4ffa-bc8b-2cf2ca788327",
      expectedName:
        "Neck Cream: Advertorial to Bundle vs. Listicle Featuring Single Pack",
      disposition: "excluded_non_attribution",
      reason:
        "Marketing-approved Shopify-funnel experience; excluded from Amazon Attribution reporting.",
    },
    {
      experienceId: "af647922-7438-43ac-a1be-13fb143ff690",
      expectedName: "Eye Gel: Single Pack Control VS Pop-Up Upsell",
      disposition: "excluded_non_attribution",
      reason:
        "Marketing-approved Shopify-funnel experience; excluded from Amazon Attribution reporting.",
    },
    {
      experienceId: "dff562e1-4ef2-435e-8871-73db523fe75e",
      expectedName: "Test #1: Eye Gel: Control vs Upsell vs Sub Only",
      disposition: "excluded_non_attribution",
      reason:
        "Marketing-approved Shopify-funnel experience; excluded from Amazon Attribution reporting.",
    },
    {
      experienceId: "3be8f9f5-9314-4d36-bd10-5180b41bcece",
      expectedName:
        "Test #2: Eye Gel Control Upsell vs 2 Free Gifts + 50% Off Third",
      disposition: "excluded_non_attribution",
      reason:
        "Marketing-approved Shopify-funnel experience; excluded from Amazon Attribution reporting.",
    },
    {
      experienceId: "c0437794-118a-44e8-840d-3f2085729dfb",
      expectedName:
        "Test #3: Eye Gel Control vs Rebill 23.99 vs. OTP inflation (no shipping) vs Rebill 29.99",
      disposition: "excluded_non_attribution",
      reason:
        "Marketing-approved Shopify-funnel experience; excluded from Amazon Attribution reporting.",
    },
  ];

export function isIntelligemsInitialRolloutCandidate(
  candidate: IntelligemsAutomationCandidate,
): boolean {
  if (
    candidate.type !== "content/url" ||
    (candidate.status !== "started" && candidate.status !== "ended")
  ) {
    return false;
  }

  const lifecycleStart = candidate.startedAt ?? candidate.endedAt;
  if (lifecycleStart === null) return false;

  if (candidate.endedAt === null) {
    if (candidate.status === "ended") {
      return (
        candidate.startedAt !== null &&
        candidate.startedAt >= INTELLIGEMS_INITIAL_ROLLOUT_WINDOW.startsAt &&
        candidate.startedAt < INTELLIGEMS_INITIAL_ROLLOUT_WINDOW.endsBefore
      );
    }
    return lifecycleStart < INTELLIGEMS_INITIAL_ROLLOUT_WINDOW.endsBefore;
  }

  return (
    lifecycleStart < INTELLIGEMS_INITIAL_ROLLOUT_WINDOW.endsBefore &&
    candidate.endedAt >= INTELLIGEMS_INITIAL_ROLLOUT_WINDOW.startsAt
  );
}
