import { getAuth } from "@clerk/react-router/server";

import { isAdminSchemaReadinessError } from "~/lib/admin/route-helpers";
import { db } from "~/lib/db";
import { fetchIntelligemsUrlMappingComparison } from "~/lib/intelligems-url-testing/comparison.server";
import {
  timeServerStep,
  type ServerTimingEntry,
} from "~/lib/routing/server-timing.server";
import {
  createIntelligemsRolloutReadDao,
  runIntelligemsJulyRolloutDryRun,
} from "~/lib/intelligems-url-testing/rollout.server";
import type { IntelligemsJulyRolloutDryRun } from "~/lib/intelligems-url-testing/rollout.types";
import { resolveUrlMappingMutationAccess } from "~/lib/url-mappings/mutation-access.server";

import type { Route } from "./+types/protected.intelligems-url-tests";
import { emptyIntelligemsUrlComparison } from "./protected.intelligems-url-tests.filters";
import type { IntelligemsUrlTestReviewLoaderData } from "./protected.intelligems-url-tests.types";

const SCHEMA_WARNING =
  "The Intelligems URL test review database schema is not ready. Run `pnpm db:migrate` and `pnpm db:seed` against this environment before reviewing synced Intelligems URL tests.";

interface LoadIntelligemsUrlTestReviewDataOptions {
  timings?: ServerTimingEntry[];
}

export async function loadIntelligemsUrlTestReviewData(
  args: Route.LoaderArgs,
  options: LoadIntelligemsUrlTestReviewDataOptions = {},
): Promise<IntelligemsUrlTestReviewLoaderData> {
  const { timings } = options;
  const authPromise = timeServerStep(
    timings,
    "intelligems-url-auth",
    "Intelligems URL review auth",
    getAuth(args),
  );
  // `q` and `status` are deliberately absent here. They never reach a query,
  // and the view reads them from the live URL — on the server render too — so
  // echoing them into the payload would only create a field that goes stale
  // the first time a suppressed navigation changes a filter.
  try {
    const [auth, comparison, rollout] = await Promise.all([
      authPromise,
      timeServerStep(
        timings,
        "intelligems-url-comparison",
        "Intelligems URL comparison",
        fetchIntelligemsUrlMappingComparison(db),
      ),
      timeServerStep(
        timings,
        "intelligems-rollout-dry-run",
        "Intelligems July rollout dry-run",
        runIntelligemsJulyRolloutDryRun({
          dao: createIntelligemsRolloutReadDao(db),
          now: new Date(),
        }),
      ),
    ]);

    return {
      comparison,
      rollout,
      canMutate: resolveUrlMappingMutationAccess(auth).canMutate,
      schemaWarning: null,
    };
  } catch (error: unknown) {
    if (!isIntelligemsUrlReviewSchemaReadinessError(error)) throw error;
    return {
      comparison: emptyIntelligemsUrlComparison(),
      rollout: emptyRollout(),
      canMutate: false,
      schemaWarning: SCHEMA_WARNING,
    };
  }
}

function emptyRollout(): IntelligemsJulyRolloutDryRun {
  return {
    window: {
      label: "July 2026",
      startsAt: new Date("2026-07-01T07:00:00.000Z"),
      endsBefore: new Date("2026-08-01T07:00:00.000Z"),
    },
    totals: {
      candidates: 0,
      eligible: 0,
      excluded: 0,
      ignored: 0,
      blocked: 0,
    },
    experiences: [],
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
