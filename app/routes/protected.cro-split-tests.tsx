import type { Route } from "./+types/protected.cro-split-tests";
import { redirect } from "react-router";

import { privateNoStoreHeaders } from "~/lib/routing/server-timing.server";

const INTELLIGEMS_URL_TESTS_PATH = "/admin/intelligems-url-tests";

export function meta(_: Route.MetaArgs): Array<{ title: string }> {
  return [{ title: "Intelligems URL Tests · Admin" }];
}

export function headers({
  loaderHeaders,
}: Route.HeadersArgs): Record<string, string> {
  return privateNoStoreHeaders(loaderHeaders);
}

// The framework applies the `headers` export only to rendered documents, not
// to loader/action redirects, so the redirect responses carry the protected
// cache policy themselves (invariant 9).
const REDIRECT_HEADERS: Record<string, string> = {
  "Cache-Control": "private, no-store",
};

export async function loader(args: Route.LoaderArgs): Promise<Response> {
  return redirect(legacyCroRedirectTarget(args.request.url), {
    headers: REDIRECT_HEADERS,
  });
}

export async function action(): Promise<Response> {
  return redirect(INTELLIGEMS_URL_TESTS_PATH, { headers: REDIRECT_HEADERS });
}

export default function LegacyCroSplitTestRoute(): null {
  return null;
}

function legacyCroRedirectTarget(rawUrl: string): string {
  const sourceUrl = new URL(rawUrl);
  const search = sourceUrl.searchParams.get("q");
  const params = new URLSearchParams();

  if (search !== null && search.trim().length > 0) {
    params.set("q", search.trim());
  }

  const query = params.toString();
  return query.length > 0
    ? `${INTELLIGEMS_URL_TESTS_PATH}?${query}`
    : INTELLIGEMS_URL_TESTS_PATH;
}
