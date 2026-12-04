import { getAuth } from "@clerk/react-router/server";

import { actorFromAdminAuth } from "~/lib/admin/audit-actor.server";
import { isAdminSchemaReadinessError } from "~/lib/admin/route-helpers";
import {
  isTrustedAdminMutationOrigin,
  readOptionalFormString,
  readFormString,
} from "~/lib/admin/route-actions";
import { invalidateCroSplitTestReportCache } from "~/lib/attribution/cro-split-test-report-cache.server";
import { db } from "~/lib/db";
import { invalidateAdGroupAnnotationInputCache } from "~/lib/intelligems-url-testing/ad-group-annotation-input-cache.server";
import {
  confirmIntelligemsExperienceUrlTest,
  previewIntelligemsExperienceUrlTest,
} from "~/lib/intelligems-url-testing/reconciliation.server";
import {
  createIntelligemsRolloutDispositionDao,
  overrideIntelligemsDispositionToDefault,
} from "~/lib/intelligems-url-testing/rollout-dispositions.server";
import { resolveUrlMappingMutationAccess } from "~/lib/url-mappings/mutation-access.server";

import type { Route } from "./+types/protected.intelligems-url-tests";
import type { IntelligemsUrlTestReviewActionData } from "./protected.intelligems-url-tests.types";

const SCHEMA_WARNING =
  "The Intelligems URL test review database schema is not ready. Run `pnpm db:migrate` and `pnpm db:seed` against this environment before reconciling synced Intelligems URL tests.";

export async function runIntelligemsUrlTestReviewAction(
  args: Route.ActionArgs,
): Promise<IntelligemsUrlTestReviewActionData> {
  if (!isTrustedAdminMutationOrigin(args.request)) {
    return {
      status: "unauthorized",
      message: "Request origin could not be verified.",
    };
  }

  const auth = await getAuth(args);
  const mutationAccess = resolveUrlMappingMutationAccess(auth);
  if (!mutationAccess.canMutate) {
    return {
      status: "unauthorized",
      message:
        mutationAccess.denialMessage ??
        "Your account cannot reconcile Intelligems URL tests.",
    };
  }

  const actor = await actorFromAdminAuth(args, auth);
  if (actor === null) {
    return {
      status: "unauthorized",
      message: "A signed-in Clerk user is required.",
    };
  }

  const formData = await args.request.formData();
  const intent = readFormString(formData, "intent");
  if (
    intent !== "preview-reconciliation" &&
    intent !== "confirm-reconciliation" &&
    intent !== "reset-disposition"
  ) {
    return {
      status: "not_found",
      message: "Unknown Intelligems URL test action.",
    };
  }

  const experienceId = readFormString(formData, "experienceId");
  if (experienceId === null) {
    return {
      status: "invalid",
      errors: ["The submitted form was missing an Intelligems experience id."],
    };
  }

  if (intent === "reset-disposition") {
    try {
      return await resetDisposition({
        formData,
        experienceId,
        actor,
      });
    } catch (error: unknown) {
      if (!isIntelligemsUrlReviewSchemaReadinessError(error)) throw error;
      return {
        status: "invalid",
        errors: [SCHEMA_WARNING],
      };
    }
  }

  let result: IntelligemsUrlTestReviewActionData;
  try {
    const currentDisposition =
      await createIntelligemsRolloutDispositionDao(db).loadCurrentDisposition(
        experienceId,
      );
    if (
      currentDisposition !== null &&
      currentDisposition.disposition !== "default"
    ) {
      return {
        status: "invalid",
        errors: [
          "Reset the explicit Intelligems disposition to default before reconciling this experience.",
        ],
      };
    }
    if (intent === "preview-reconciliation") {
      result = await previewIntelligemsExperienceUrlTest(db, {
        experienceId,
      });
    } else {
      const previewFingerprint = readFormString(formData, "previewFingerprint");
      if (previewFingerprint === null) {
        return {
          status: "invalid",
          errors: ["Refresh the reconciliation preview before confirming."],
        };
      }
      result = await confirmIntelligemsExperienceUrlTest(db, {
        experienceId,
        previewFingerprint,
        actor,
      });
    }
  } catch (error: unknown) {
    if (!isIntelligemsUrlReviewSchemaReadinessError(error)) throw error;
    return {
      status: "invalid",
      errors: [SCHEMA_WARNING],
    };
  }
  if (result.status === "success") {
    invalidateCroSplitTestReportCache();
    invalidateAdGroupAnnotationInputCache();
  }
  return result;
}

async function resetDisposition(input: {
  formData: FormData;
  experienceId: string;
  actor: NonNullable<Awaited<ReturnType<typeof actorFromAdminAuth>>>;
}): Promise<IntelligemsUrlTestReviewActionData> {
  const reason = readOptionalFormString(input.formData, "reason");
  const confirmation = readFormString(input.formData, "confirmation");
  const errors: string[] = [];
  if (reason === null) errors.push("Enter a reason for the audited override.");
  if (confirmation !== "confirmed") {
    errors.push(
      "Confirm that this experience should return to default policy.",
    );
  }
  if (errors.length > 0 || reason === null) {
    return { status: "invalid", errors };
  }

  const result = await overrideIntelligemsDispositionToDefault(
    createIntelligemsRolloutDispositionDao(db),
    {
      experienceId: input.experienceId,
      reason,
      actor: input.actor,
    },
  );
  if (result.status === "not_found") {
    return { status: "not_found", message: result.message };
  }
  if (result.status === "invalid") {
    return { status: "invalid", errors: [result.message] };
  }
  return {
    status: "disposition_updated",
    experienceId: input.experienceId,
    message:
      "Disposition reset to default. The next enabled reconciliation cycle will evaluate the stored evidence.",
  };
}

function isIntelligemsUrlReviewSchemaReadinessError(error: unknown): boolean {
  return isAdminSchemaReadinessError(error, [
    "intelligems_experience_snapshots",
    "intelligems_split_url_members",
    "destination_url_mappings",
    "meta_ad_group_url_mappings",
    "cro_split_tests",
    "cro_split_test_members",
    "intelligems_experience_dispositions",
    "intelligems_member_resolution_observations",
    "intelligems_automation_attempts",
    'column "normalized_destination_url"',
  ]);
}
