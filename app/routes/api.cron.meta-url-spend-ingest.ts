/**
 * Vercel Cron callback for URL-matched Meta spend ingest.
 *
 * Schedule: daily at 14:00 UTC; see `vercel.json`. Vercel cron schedules are
 * UTC-only. The route runs after the daily Attribution ingest and keeps Vercel
 * function config parser-visible.
 *
 * Auth: requires `Authorization: Bearer ${CRON_SECRET}`. Vercel
 * automatically attaches this header to scheduled cron requests when
 * `CRON_SECRET` is set in the project env. Manual triggers must
 * supply the same header. Fails closed if `CRON_SECRET` is unset.
 *
 * The route delegates to `runMetaUrlMatchedSpendIngestWithDefaults`
 * with `unattended=true, isTty=false` so `assertProdSafety` takes the
 * non-interactive prod path. The default ingest window is the last
 * seven marketplace-local days ending on the day the cron runs.
 *
 * A successful run also runs mapping triage, which proposes mappings for
 * unmapped destination URLs and settles proposals a mapping has since answered
 * (`docs/mapping-triage.md`). Like the alerting calls around it, it swallows its
 * own failures so it cannot turn a successful ingest into a failed response.
 */

import { timingSafeEqual } from "node:crypto";

import { logCronRouteError } from "~/lib/cron/error-response.server";
import { runMappingTriage } from "~/lib/mapping-triage/mapping-triage.server";
import {
  observeIngestRecovery,
  reportIngestFailure,
} from "~/lib/operational-alerts/operational-alerts.server";
import { runMetaUrlMatchedSpendIngestWithDefaults } from "~/lib/ingest/meta-url-matched-spend.server";
import { buildMetaUrlCoverageIngestAlert } from "~/lib/meta-url-coverage/coverage-alerts";
import type { CronMetaUrlSpendIngestResponse } from "./api.cron.meta-url-spend-ingest.types";

export const config = { maxDuration: 300 };

const CRON_ROUTE_NAME = "meta-url-spend-ingest";
const PUBLIC_FAILURE_ERROR = "meta url spend ingest failed";

export async function loader({
  request,
}: {
  request: Request;
}): Promise<Response> {
  const cronSecret = process.env["CRON_SECRET"];
  if (cronSecret === undefined || cronSecret === "") {
    console.warn(
      "[cron/meta-url-spend-ingest] CRON_SECRET is not set; refusing to run",
    );
    return jsonResponse(
      { ok: false, error: "CRON_SECRET not configured" },
      401,
    );
  }

  const authHeader = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${cronSecret}`;
  if (!constantTimeEqual(authHeader, expected)) {
    return jsonResponse({ ok: false, error: "unauthorized" }, 401);
  }

  const isVercelCron = request.headers.get("x-vercel-cron") !== null;
  console.log(
    `[cron/meta-url-spend-ingest] triggered (vercel-cron=${String(isVercelCron)})`,
  );

  try {
    const result = await runMetaUrlMatchedSpendIngestWithDefaults({
      databaseUrl: process.env["DATABASE_URL"] ?? "",
      target: process.env["INGEST_TARGET"] ?? "dev",
      unattended: true,
      isTty: false,
      prompt: () =>
        Promise.reject(
          new Error("prompt() is unreachable in the unattended cron path"),
        ),
    });
    const coverageAlert = buildMetaUrlCoverageIngestAlert({
      stats: result.stats,
      coverageDiagnosticsWritten: result.coverageDiagnosticsWritten,
    });
    await observeIngestRecovery({
      source: "meta_ads",
      window: result.window,
    });
    await runMappingTriage({
      runWindow: result.window,
      ingestRunId: result.ingestRunId,
    });
    return jsonResponse(
      {
        ok: true,
        ingestRunId: result.ingestRunId,
        rowsWritten: result.rowsWritten,
        adGroupRowsWritten: result.adGroupRowsWritten,
        staleAdGroupCleanupTargets: result.staleAdGroupCleanupTargets,
        coverageDiagnosticsWritten: result.coverageDiagnosticsWritten,
        coverageAlert,
        stats: result.stats,
        window: result.window,
      },
      200,
    );
  } catch (error: unknown) {
    logCronRouteError(CRON_ROUTE_NAME, error);
    await reportIngestFailure({ source: "meta_ads", error });
    return jsonResponse({ ok: false, error: PUBLIC_FAILURE_ERROR }, 500);
  }
}

function jsonResponse(
  body: CronMetaUrlSpendIngestResponse,
  status: number,
): Response {
  return Response.json(body, { status });
}

function constantTimeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  const maxLen = Math.max(bufA.length, bufB.length);
  const paddedA = Buffer.alloc(maxLen);
  const paddedB = Buffer.alloc(maxLen);
  bufA.copy(paddedA);
  bufB.copy(paddedB);
  return timingSafeEqual(paddedA, paddedB) && bufA.length === bufB.length;
}
