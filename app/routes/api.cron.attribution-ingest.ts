/**
 * Vercel Cron callback for the Amazon Attribution API ingest.
 *
 * Schedule: see `vercel.json` (`30 13 * * *` UTC). Unlike SP-API,
 * the Attribution API is synchronous (no report polling), so the
 * request completes much faster.
 *
 * Auth: requires `Authorization: Bearer ${CRON_SECRET}`. Vercel
 * automatically attaches this header to scheduled cron requests when
 * `CRON_SECRET` is set in the project env. Manual triggers must
 * supply the same header. Fails closed if `CRON_SECRET` is unset.
 *
 * The route delegates to `runAttributionIngestWithDefaults` with
 * `unattended=true, isTty=false` so `assertProdSafety` takes the
 * non-interactive prod path. Pass/fail is also recorded in
 * `ingest_runs` independently inside `runAttributionIngest` itself.
 */

import { timingSafeEqual } from "node:crypto";

import { logCronRouteError } from "~/lib/cron/error-response.server";
import {
  observeIngestRecovery,
  reportIngestFailure,
} from "~/lib/operational-alerts/operational-alerts.server";
import { runAttributionIngestWithDefaults } from "~/lib/ingest/attribution-ingest.server";
import type { CronAttributionIngestResponse } from "./api.cron.attribution-ingest.types";

/**
 * Vercel function config: 300s is generous headroom for the
 * Attribution API's pagination + DB upserts. Synchronous API means
 * no internal polling, so the SP-API's longer budget is unnecessary.
 */
export const config = { maxDuration: 300 };

const CRON_ROUTE_NAME = "attribution-ingest";
const PUBLIC_FAILURE_ERROR = "attribution ingest failed";

export async function loader({
  request,
}: {
  request: Request;
}): Promise<Response> {
  const cronSecret = process.env["CRON_SECRET"];
  if (cronSecret === undefined || cronSecret === "") {
    console.warn(
      "[cron/attribution-ingest] CRON_SECRET is not set; refusing to run",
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
    `[cron/attribution-ingest] triggered (vercel-cron=${String(isVercelCron)})`,
  );

  try {
    const result = await runAttributionIngestWithDefaults({
      databaseUrl: process.env["DATABASE_URL"] ?? "",
      target: process.env["INGEST_TARGET"] ?? "dev",
      unattended: true,
      isTty: false,
      prompt: () =>
        Promise.reject(
          new Error("prompt() is unreachable in the unattended cron path"),
        ),
    });
    await observeIngestRecovery({
      source: "amazon_attribution",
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
    await reportIngestFailure({ source: "amazon_attribution", error });
    return jsonResponse({ ok: false, error: PUBLIC_FAILURE_ERROR }, 500);
  }
}

function jsonResponse(
  body: CronAttributionIngestResponse,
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
