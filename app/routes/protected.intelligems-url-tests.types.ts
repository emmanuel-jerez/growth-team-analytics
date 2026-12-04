import type { IntelligemsUrlMappingComparison } from "~/lib/intelligems-url-testing/comparison.types";
import type {
  IntelligemsUrlTestReconciliationOperation,
  IntelligemsUrlTestReconciliationPreview,
} from "~/lib/intelligems-url-testing/reconciliation.server";
import type { IntelligemsJulyRolloutDryRun } from "~/lib/intelligems-url-testing/rollout.types";

export interface IntelligemsUrlTestReviewLoaderData {
  comparison: IntelligemsUrlMappingComparison;
  rollout: IntelligemsJulyRolloutDryRun;
  canMutate: boolean;
  schemaWarning: string | null;
}

export interface IntelligemsUrlTestReviewFilters {
  search: string;
  status: "all" | "needs_review" | "ready";
}

export type IntelligemsUrlTestReviewActionData =
  | {
      status: "preview";
      preview: IntelligemsUrlTestReconciliationPreview;
    }
  | {
      status: "success";
      operation: IntelligemsUrlTestReconciliationOperation;
      testId: string;
      message: string;
      warnings: string[];
    }
  | {
      status: "disposition_updated";
      experienceId: string;
      message: string;
    }
  | {
      status: "invalid";
      errors: string[];
    }
  | {
      status: "conflict";
      message: string;
    }
  | {
      status: "not_found";
      message: string;
    }
  | {
      status: "unauthorized";
      message: string;
    };
