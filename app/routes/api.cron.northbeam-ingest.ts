/**
 * Vercel Cron callback for the Northbeam Data Export ingest.
 *
 * Schedule: see `vercel.json` (`30 14 * * *` UTC). Late enough that the last
 * day it asks for — yesterday in America/Los_Angeles — closed some seven hours
 * earlier, and early enough that the data-health watchdog at 15:00 UTC sees the
 * result the same day. Exactly how long Northbeam takes to settle a day is
 * still unmeasured; the run re-fetches a trailing window and replaces it
 * wholesale, so a day that is still moving is corrected by the next run rather
 * than frozen half-formed.
 *
 * Auth: requires `Authorization: Bearer ${CRON_SECRET}`. Vercel attaches the
 * header to scheduled requests when `CRON_SECRET` is set in the project env;
 * manual triggers must supply it. Fails closed when the secret is unset.
 *
 * The route delegates to `runNorthbeamIngestWithDefaults` with
 * `unattended=true, isTty=false` so `assertProdSafety` takes the
 * non-interactive prod path. Pass/fail is recorded in `ingest_runs` inside the
 * ingest itself, independently of the response this returns.
 */

import { timingSafeEqual } from "node:crypto";

import { logCronRouteError } from "~/lib/cron/error-response.server";
import { runNorthbeamIngestWithDefaults } from "~/lib/ingest/northbeam-ingest.server";
import {
  observeIngestRecovery,
  reportIngestFailure,
} from "~/lib/operational-alerts/operational-alerts.server";
import type { CronNorthbeamIngestResponse } from "./api.cron.northbeam-ingest.types";

/**
 * Sized for how unpredictable the export is, which is the measurement that
 * matters here.
 *
 * The same fourteen-day window took 4m09s on one run and 12s on the next, and a
 * three-month backfill had come back in 44s: nearly all of the elapsed time is
 * Northbeam building the export, and how long that takes has no relationship to
 * how much data was asked for. There is no typical duration to size against, so
 * this is sized against the worst seen with room to spare. The deadline below
 * stops the run at thirteen minutes, leaving two inside this budget to record
 * the failure in `ingest_runs` and post the alert — the part that must not be
 * cut off.
 */
export const config = { maxDuration: 900 };

const CRON_ROUTE_NAME = "northbeam-ingest";
const PUBLIC_FAILURE_ERROR = "northbeam ingest failed";
const CRON_INGEST_DEADLINE_MS = 13 * 60 * 1_000;

export async function loader({
  request,
}: {
  request: Request;
}): Promise<Response> {
  const cronSecret = process.env["CRON_SECRET"];
  if (cronSecret === undefined || cronSecret === "") {
    console.warn(
      "[cron/northbeam-ingest] CRON_SECRET is not set; refusing to run",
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
    `[cron/northbeam-ingest] triggered (vercel-cron=${String(isVercelCron)})`,
  );

  try {
    const result = await runNorthbeamIngestWithDefaults({
      databaseUrl: process.env["DATABASE_URL"] ?? "",
      target: process.env["INGEST_TARGET"] ?? "dev",
      unattended: true,
      isTty: false,
      deadlineAtMs: Date.now() + CRON_INGEST_DEADLINE_MS,
      prompt: () =>
        Promise.reject(
          new Error("prompt() is unreachable in the unattended cron path"),
        ),
    });
    await observeIngestRecovery({
      source: "northbeam",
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
    await reportIngestFailure({ source: "northbeam", error });
    return jsonResponse({ ok: false, error: PUBLIC_FAILURE_ERROR }, 500);
  }
}

function jsonResponse(
  body: CronNorthbeamIngestResponse,
  status: number,
): Response {
  return Response.json(body, { status });
}

/**
 * Constant-time string comparison that prevents timing side-channel attacks.
 * Pads the shorter input so `timingSafeEqual` always receives equal-length
 * buffers, then verifies lengths match afterward.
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
