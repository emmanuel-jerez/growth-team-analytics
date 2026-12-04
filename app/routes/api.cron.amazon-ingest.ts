/**
 * Vercel Cron callback for the Amazon SP-API ingest.
 *
 * Schedule: see `vercel.json` (`0 0 * * *` UTC). One run per day at
 * 00:00 UTC — 17:00 Pacific during PDT and 16:00 Pacific during PST.
 * Vercel cron schedules are UTC-only. The ingest is idempotent
 * (`onConflictDoUpdate` on `daily_summary.date`), so overlapping or
 * repeated invocations safely restate the trailing Data Kiosk window as Amazon
 * sales and traffic data settles.
 *
 * Auth: requires `Authorization: Bearer ${CRON_SECRET}`. Vercel
 * automatically attaches this header to scheduled cron requests when
 * `CRON_SECRET` is set in the project env. Manual triggers must
 * supply the same header. Fails closed if `CRON_SECRET` is unset.
 *
 * The route delegates to `runAmazonIngestWithDefaults` with
 * `unattended=true, isTty=false` so `assertProdSafety` takes the
 * non-interactive prod path. Pass/fail is also recorded in
 * `ingest_runs` independently inside `runAmazonIngest` itself.
 */

import { timingSafeEqual } from "node:crypto";

import { logCronRouteError } from "~/lib/cron/error-response.server";
import {
  observeIngestRecovery,
  reportIngestFailure,
} from "~/lib/operational-alerts/operational-alerts.server";
import { runAmazonIngestWithDefaults } from "~/lib/ingest/amazon-ingest.server";
import type { CronAmazonIngestResponse } from "./api.cron.amazon-ingest.types";

/**
 * Vercel function config: use the 30-minute Vercel Pro + Fluid Compute
 * extended duration. The ingest uses a shorter poll timeout so it can persist
 * the timed-out Data Kiosk query id before Vercel ends the invocation.
 *
 * Keep this as a direct exported object literal. `@vercel/static-config`
 * will not parse wrappers like `as const`, referenced constants, or computed
 * values, and the deployment will silently fall back to the default duration.
 */
export const config = { maxDuration: 1800 };

const CRON_ROUTE_NAME = "amazon-ingest";
const PUBLIC_FAILURE_ERROR = "amazon ingest failed";
const CRON_DATA_KIOSK_POLL_TIMEOUT_MS = 25 * 60 * 1_000;

export async function loader({
  request,
}: {
  request: Request;
}): Promise<Response> {
  const cronSecret = process.env["CRON_SECRET"];
  if (cronSecret === undefined || cronSecret === "") {
    console.warn(
      "[cron/amazon-ingest] CRON_SECRET is not set; refusing to run",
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
    `[cron/amazon-ingest] triggered (vercel-cron=${String(isVercelCron)})`,
  );

  try {
    const result = await runAmazonIngestWithDefaults({
      databaseUrl: process.env["DATABASE_URL"] ?? "",
      target: process.env["INGEST_TARGET"] ?? "dev",
      unattended: true,
      isTty: false,
      prompt: () =>
        Promise.reject(
          new Error("prompt() is unreachable in the unattended cron path"),
        ),
      pollTimeoutMs: CRON_DATA_KIOSK_POLL_TIMEOUT_MS,
      resumeTimedOutDataKioskQuery: true,
    });
    await observeIngestRecovery({
      source: "amazon_spapi",
      window: result.window,
    });
    return jsonResponse(
      {
        ok: true,
        ingestRunId: result.ingestRunId,
        rowsWritten: result.rowsWritten,
        window: result.window,
      },
      200,
    );
  } catch (error: unknown) {
    logCronRouteError(CRON_ROUTE_NAME, error);
    await reportIngestFailure({ source: "amazon_spapi", error });
    return jsonResponse({ ok: false, error: PUBLIC_FAILURE_ERROR }, 500);
  }
}

function jsonResponse(
  body: CronAmazonIngestResponse,
  status: number,
): Response {
  return Response.json(body, { status });
}

/**
 * Constant-time string comparison that prevents timing side-channel
 * attacks. Pads the shorter input so `timingSafeEqual` always receives
 * equal-length buffers, then verifies lengths match afterward.
 */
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
