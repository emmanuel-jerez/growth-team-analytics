import type { IntelligemsRolloutExperienceReview } from "~/lib/intelligems-url-testing/rollout.types";

export interface AutomationEvidencePanelProps {
  review: IntelligemsRolloutExperienceReview | null;
  canMutate: boolean;
  isResettingDisposition: boolean;
}
