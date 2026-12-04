/**
 * Vercel Cron callback for the Intelligems raw-sync ingest.
 *
 * Schedule: every six hours at :30 UTC; see `vercel.json`. The cadence is
 * bounded to observe short-lived URL tests without sharing another ingest's
 * trigger slot.
 *
 * Auth: requires `Authorization: Bearer ${CRON_SECRET}`. Vercel automatically
 * attaches the header for scheduled requests when `CRON_SECRET` is configured.
 * The route fails closed when the secret is missing or invalid.
 */

import { timingSafeEqual } from "node:crypto";

import { logCronRouteError } from "~/lib/cron/error-response.server";
import {
  observeIngestRecovery,
  reportIngestFailure,
} from "~/lib/operational-alerts/operational-alerts.server";
import { runIntelligemsSyncWithDefaults } from "~/lib/ingest/intelligems-ingest.server";
import { runIntelligemsAutomaticReconciliationWithDefaults } from "~/lib/intelligems-url-testing/automatic-reconciliation.server";
import type { CronIntelligemsSyncResponse } from "./api.cron.intelligems-sync.types";

/**
 * The sync can read up to ten list pages and 200 experience details, with
 * retry delays for upstream rate limiting. The route imposes a 25-minute
 * deadline, leaving five minutes for failure persistence before Vercel's
 * extended 30-minute duration.
 */
export const config = { maxDuration: 1800 };

const CRON_ROUTE_NAME = "intelligems-sync";
const PUBLIC_FAILURE_ERROR = "intelligems sync failed";
const CRON_SYNC_DEADLINE_MS = 25 * 60 * 1_000;

export async function loader({
  request,
}: {
  request: Request;
}): Promise<Response> {
  const cronSecret = process.env["CRON_SECRET"];
  if (cronSecret === undefined || cronSecret === "") {
    console.warn(
      "[cron/intelligems-sync] CRON_SECRET is not set; refusing to run",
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
    `[cron/intelligems-sync] triggered (vercel-cron=${String(isVercelCron)})`,
  );

  try {
    const result = await runIntelligemsSyncWithDefaults({
      databaseUrl: process.env["DATABASE_URL"] ?? "",
      target: process.env["INGEST_TARGET"] ?? "dev",
      unattended: true,
      isTty: false,
      deadlineAtMs: Date.now() + CRON_SYNC_DEADLINE_MS,
      prompt: () =>
        Promise.reject(
          new Error("prompt() is unreachable in the unattended cron path"),
        ),
    });
    // Observed before the reconciliation runs, not after: the sync has already
    // written its dates by this point, and a reconciliation failure would
    // otherwise send the whole invocation to the catch below with an open
    // incident still claiming those dates hold no data.
    await observeIngestRecovery({
      source: "intelligems",
      window: result.window,
    });
    const automation = await runIntelligemsAutomaticReconciliationWithDefaults({
      ingestRunId: result.ingestRunId,
    });
    return jsonResponse(
      {
        ok: true,
        ingestRunId: result.ingestRunId,
        experiencesSynced: result.experiencesSynced,
        splitUrlMembersWritten: result.splitUrlMembersWritten,
        window: result.window,
        automation,
      },
      200,
    );
  } catch (error: unknown) {
    logCronRouteError(CRON_ROUTE_NAME, error);
    await reportIngestFailure({ source: "intelligems", error });
    return jsonResponse({ ok: false, error: PUBLIC_FAILURE_ERROR }, 500);
  }
}

function jsonResponse(
  body: CronIntelligemsSyncResponse,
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
