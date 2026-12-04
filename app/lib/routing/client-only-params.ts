import type { ShouldRevalidateFunctionArgs } from "react-router";

export interface ClientOnlyParamRevalidationOptions {
  /**
   * Search params the loader reads nothing from and the view re-derives from
   * the live URL. A param belongs here only when both halves of that are true.
   */
  clientOnlyParams: ReadonlySet<string>;
  /**
   * React Router reports `formMethod: "GET"` for a `<Form method="get">`
   * navigation, so the default bail-on-submission rule makes the client-only
   * set unreachable for a route whose filters are a GET form. Set this when
   * the route's client-only params are only ever changed that way; a GET
   * submission is a plain navigation to a new URL, so the same param
   * comparison holds. Mutating submissions always revalidate.
   */
  treatGetSubmissionsAsNavigation?: boolean;
  /**
   * Optional gate on the destination for routes where suppression is
   * asymmetric. Returning false revalidates even though only client-only
   * params changed.
   */
  canSuppress?: (nextUrl: URL) => boolean;
}

/**
 * Shared implementation of this repository's revalidation guard: suppress a
 * loader re-run only when a navigation changed nothing the loader reads.
 *
 * Every other case — a mutating submission, a cross-origin or cross-route
 * navigation, an unchanged search string, or any non-client-only param that
 * moved — defers to `defaultShouldRevalidate` rather than deciding for itself.
 */
export function shouldRevalidateForClientOnlyParams(
  {
    currentUrl,
    nextUrl,
    formMethod,
    defaultShouldRevalidate,
  }: ShouldRevalidateFunctionArgs,
  options: ClientOnlyParamRevalidationOptions,
): boolean {
  if (formMethod !== undefined) {
    const isGetNavigation =
      options.treatGetSubmissionsAsNavigation === true &&
      formMethod.toUpperCase() === "GET";
    if (!isGetNavigation) return defaultShouldRevalidate;
  }
  if (currentUrl.origin !== nextUrl.origin) return defaultShouldRevalidate;
  if (currentUrl.pathname !== nextUrl.pathname) return defaultShouldRevalidate;
  if (currentUrl.search === nextUrl.search) return defaultShouldRevalidate;
  if (
    !onlyClientOnlyParamsChanged(currentUrl, nextUrl, options.clientOnlyParams)
  ) {
    return defaultShouldRevalidate;
  }

  return options.canSuppress?.(nextUrl) === false
    ? defaultShouldRevalidate
    : false;
}

function onlyClientOnlyParamsChanged(
  currentUrl: URL,
  nextUrl: URL,
  clientOnlyParams: ReadonlySet<string>,
): boolean {
  const names: Set<string> = new Set([
    ...currentUrl.searchParams.keys(),
    ...nextUrl.searchParams.keys(),
  ]);

  for (const name of names) {
    if (clientOnlyParams.has(name)) continue;
    if (!sameValues(currentUrl.searchParams, nextUrl.searchParams, name)) {
      return false;
    }
  }

  return true;
}

function sameValues(
  currentParams: URLSearchParams,
  nextParams: URLSearchParams,
  name: string,
): boolean {
  const currentValues: string[] = currentParams.getAll(name);
  const nextValues: string[] = nextParams.getAll(name);
  if (currentValues.length !== nextValues.length) return false;

  return currentValues.every(
    (value: string, index: number): boolean => value === nextValues[index],
  );
}
