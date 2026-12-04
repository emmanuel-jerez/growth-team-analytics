/**
 * Vercel skew protection for stale browser tabs.
 *
 * After a production deploy, tabs opened on the previous deployment still
 * reference route-module chunks by their old content hashes. Those chunk
 * requests 404 on the new deployment, and React Router's fallback reloads the
 * current page instead of completing the navigation. Vercel routes any request
 * carrying a `__vdpl` cookie to the deployment named by that cookie, so
 * setting it on document responses keeps old chunks reachable.
 *
 * The cookie is scoped to the immutable Vite asset path (`/assets`) rather
 * than `/` so only static-asset requests are pinned to the old deployment.
 * Document and `.data` requests keep hitting the latest deployment, which
 * avoids pinning a whole browser session to a deployment that may age out of
 * the skew-protection window and start returning 404s for documents.
 */

const VERCEL_ASSET_PATH = "/assets";

export function buildSkewProtectionCookie(
  env: Record<string, string | undefined>,
): string | null {
  if (env["VERCEL_SKEW_PROTECTION_ENABLED"] !== "1") return null;

  const deploymentId = env["VERCEL_DEPLOYMENT_ID"];
  if (deploymentId === undefined || deploymentId === "") return null;

  return `__vdpl=${deploymentId}; Path=${VERCEL_ASSET_PATH}; SameSite=Strict; Secure; HttpOnly`;
}

export function appendSkewProtectionCookie(
  responseHeaders: Headers,
  env: Record<string, string | undefined>,
): void {
  const cookie = buildSkewProtectionCookie(env);
  if (cookie !== null) {
    responseHeaders.append("Set-Cookie", cookie);
  }
}
