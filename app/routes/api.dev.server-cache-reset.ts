/**
 * Dev-only reset of the in-process server data caches (month descriptors,
 * ad-group annotation inputs, CRO split-test reports).
 *
 * Exists for the Playwright warmup (`tests/e2e/warmup.setup.ts`). The warmup
 * visits app routes before the e2e fixtures seed their reserved-range rows,
 * and the reuse-an-open-dev-server path the README documents has the same
 * shape: a browser session can prime these caches minutes before a run. None
 * of them carries a query key, so a pre-seed entry hides just-seeded rows for
 * up to its TTL and specs fail on data that really is in the database. The
 * warmup POSTs here after its final pass so specs always read fresh state.
 *
 * Fails closed: anything but `NODE_ENV=development` gets a 404, so the route
 * does not exist in production or preview deployments.
 */

import { invalidateCroSplitTestReportCache } from "~/lib/attribution/cro-split-test-report-cache.server";
import { invalidateAdGroupAnnotationInputCache } from "~/lib/intelligems-url-testing/ad-group-annotation-input-cache.server";
import { invalidateAmazonRevenueMonthDescriptorCache } from "~/lib/months/month-descriptor-cache.server";
import type { DevServerCacheResetResponse } from "./api.dev.server-cache-reset.types";

export function action({ request }: { request: Request }): Response {
  if (process.env["NODE_ENV"] !== "development") {
    return jsonResponse({ success: false, error: "not found" }, 404);
  }
  if (request.method !== "POST") {
    return jsonResponse({ success: false, error: "method not allowed" }, 405);
  }

  invalidateAmazonRevenueMonthDescriptorCache();
  invalidateAdGroupAnnotationInputCache();
  invalidateCroSplitTestReportCache();
  return jsonResponse({ success: true }, 200);
}

function jsonResponse(
  body: DevServerCacheResetResponse,
  status: number,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "private, no-store",
    },
  });
}
