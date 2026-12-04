/**
 * Authenticated read-only Meta system-user token health check.
 *
 * Schedule: daily at 13:00 UTC; see `vercel.json`. The hour before the 14:00
 * Meta URL-matched spend ingest is deliberate: the production token is manually
 * managed and non-expiring, so nothing announces its death and the spend ingest
 * would otherwise be what discovers it, a full day of spend late.
 *
 * Read-only remains the hard rule the schedule does not relax: this route must
 * never exchange the token for a replacement or write back to Bitwarden. A
 * failed check raises an operational alert for a human to act on.
 *
 * Auth: requires `Authorization: Bearer ${CRON_SECRET}`. Vercel attaches this
 * header to scheduled cron requests. Fails closed if `CRON_SECRET` is unset.
 */

import { timingSafeEqual } from "node:crypto";

import {
  MetaTokenManualRotationRequiredError,
  runMetaTokenHealthCheck,
} from "~/lib/ingest/meta-token-health.server";
import {
  observeMetaTokenRecovery,
  reportMetaTokenFailure,
} from "~/lib/operational-alerts/operational-alerts.server";
import type { MetaTokenHealthResponse } from "./api.meta-token-health.types";

/**
 * Two Graph API calls and no polling. Keep this a direct exported object
 * literal; `@vercel/static-config` will not parse a wrapper or a referenced
 * constant, and the deployment would silently take the default duration.
 */
export const config = { maxDuration: 60 };

const PUBLIC_FAILURE_ERROR = "token health check failed";
const MANUAL_ROTATION_REQUIRED_ERROR = "manual rotation required";

export async function loader({
  request,
}: {
  request: Request;
}): Promise<Response> {
  const cronSecret = process.env["CRON_SECRET"];
  if (cronSecret === undefined || cronSecret === "") {
    console.warn("[meta-token-health] CRON_SECRET is not set; refusing to run");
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

  console.log("[meta-token-health] triggered");

  try {
    const result = await runMetaTokenHealthCheck();
    await observeMetaTokenRecovery();
    return jsonResponse({ ok: true, ...result }, 200);
  } catch (error: unknown) {
    if (isManualRotationRequiredError(error)) {
      console.warn(
        `[meta-token-health] manual rotation required: ${error.message}`,
      );
      await reportMetaTokenFailure({ error, manualRotationRequired: true });
      return jsonResponse(
        {
          ok: false,
          status: "manual_rotation_required",
          error: MANUAL_ROTATION_REQUIRED_ERROR,
        },
        500,
      );
    }

    logRouteError(error);
    await reportMetaTokenFailure({ error, manualRotationRequired: false });
    return jsonResponse({ ok: false, error: PUBLIC_FAILURE_ERROR }, 500);
  }
}

function jsonResponse(body: MetaTokenHealthResponse, status: number): Response {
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

function isManualRotationRequiredError(error: unknown): error is Error {
  return error instanceof MetaTokenManualRotationRequiredError;
}

function logRouteError(error: unknown): void {
  const message: string =
    error instanceof Error ? error.message : String(error);
  console.error(`[meta-token-health] failed: ${message}`);
}
