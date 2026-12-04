/**
 * Vercel Cron callback for Amazon Attribution PRODUCTS ingest.
 *
 * Schedule: daily at 12:00 UTC; see `vercel.json`. This leaves 90 minutes
 * before the existing Attribution PERFORMANCE job that uses the same API.
 * Amazon documents daily restatements through day 28, so the cron explicitly
 * replaces the latest 30 complete America/Los_Angeles days.
 *
 * Auth: requires `Authorization: Bearer ${CRON_SECRET}`. Vercel attaches this
 * header to scheduled requests. The route fails closed when the secret is
 * unset and delegates all writes to the independently audited PRODUCTS ingest.
 */

import { timingSafeEqual } from "node:crypto";

import { logCronRouteError } from "~/lib/cron/error-response.server";
import {
  observeIngestRecovery,
  reportIngestFailure,
} from "~/lib/operational-alerts/operational-alerts.server";
import { runAttributionProductsIngestWithDefaults } from "~/lib/ingest/attribution-products-ingest.server";
import { computeDefaultIngestWindow } from "~/lib/ingest/ingest-lifecycle.server";
import type { CronAttributionProductsIngestResponse } from "./api.cron.attribution-products-ingest.types";

export const config = { maxDuration: 300 };

export const ATTRIBUTION_PRODUCTS_CRON_RESTATEMENT_DAYS = 30;

const CRON_ROUTE_NAME = "attribution-products-ingest";
const PUBLIC_FAILURE_ERROR = "attribution products ingest failed";

export async function loader({
  request,
}: {
  request: Request;
}): Promise<Response> {
  const cronSecret = process.env["CRON_SECRET"];
  if (cronSecret === undefined || cronSecret === "") {
    console.warn(
      "[cron/attribution-products-ingest] CRON_SECRET is not set; refusing to run",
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
    `[cron/attribution-products-ingest] triggered (vercel-cron=${String(isVercelCron)})`,
  );

  try {
    const result = await runAttributionProductsIngestWithDefaults({
      databaseUrl: process.env["DATABASE_URL"] ?? "",
      target: process.env["INGEST_TARGET"] ?? "dev",
      unattended: true,
      isTty: false,
      prompt: () =>
        Promise.reject(
          new Error("prompt() is unreachable in the unattended cron path"),
        ),
      explicitWindow: computeDefaultIngestWindow(
        new Date(),
        ATTRIBUTION_PRODUCTS_CRON_RESTATEMENT_DAYS,
      ),
    });
    await observeIngestRecovery({
      source: "amazon_attribution_products",
      window: result.window,
    });
    return jsonResponse(
      {
        ok: true,
        ingestRunId: result.ingestRunId,
        rowsWritten: result.rowsWritten,
        duplicatesCollapsed: result.duplicatesCollapsed,
        window: result.window,
      },
      200,
    );
  } catch (error: unknown) {
    logCronRouteError(CRON_ROUTE_NAME, error);
    await reportIngestFailure({ source: "amazon_attribution_products", error });
    return jsonResponse({ ok: false, error: PUBLIC_FAILURE_ERROR }, 500);
  }
}

function jsonResponse(
  body: CronAttributionProductsIngestResponse,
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
