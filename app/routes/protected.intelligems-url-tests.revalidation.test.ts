import type { ShouldRevalidateFunctionArgs } from "react-router";
import { describe, expect, it } from "vitest";

import { shouldRevalidateIntelligemsUrlTestsRoute } from "./protected.intelligems-url-tests.revalidation";

const ROUTE = "https://example.test/admin/intelligems-url-tests";

function args(
  current: string,
  next: string,
  overrides: Partial<ShouldRevalidateFunctionArgs> = {},
): ShouldRevalidateFunctionArgs {
  return {
    currentUrl: new URL(current),
    currentParams: {},
    nextUrl: new URL(next),
    nextParams: {},
    defaultShouldRevalidate: true,
    ...overrides,
  };
}

describe("shouldRevalidateIntelligemsUrlTestsRoute", () => {
  it.each([
    ["the search term", `${ROUTE}?q=variant`],
    ["the status filter", `${ROUTE}?status=needs_review`],
    ["both filters", `${ROUTE}?q=variant&status=ready`],
  ])("skips loader work when only %s changes", (_, nextUrl) => {
    expect(shouldRevalidateIntelligemsUrlTestsRoute(args(ROUTE, nextUrl))).toBe(
      false,
    );
  });

  it("skips loader work for the filter bar's GET form submission", () => {
    // The filter bar is a <Form method="get">, so React Router reports a
    // submission for what is really a plain navigation. Without this the guard
    // would never fire on this route.
    expect(
      shouldRevalidateIntelligemsUrlTestsRoute(
        args(ROUTE, `${ROUTE}?q=variant&status=all`, { formMethod: "GET" }),
      ),
    ).toBe(false);
  });

  it("revalidates after a mutating submission", () => {
    // Reconciliations and disposition overrides change the data the review
    // renders, filters or no filters.
    expect(
      shouldRevalidateIntelligemsUrlTestsRoute(
        args(`${ROUTE}?q=variant`, `${ROUTE}?q=variant`, {
          formMethod: "POST",
        }),
      ),
    ).toBe(true);
  });

  it("revalidates when an unrecognized param changes alongside the filters", () => {
    expect(
      shouldRevalidateIntelligemsUrlTestsRoute(
        args(`${ROUTE}?q=variant`, `${ROUTE}?q=variant&experience=exp-1`),
      ),
    ).toBe(true);
  });

  it("revalidates on a route, origin, or unchanged-search navigation", () => {
    expect(
      shouldRevalidateIntelligemsUrlTestsRoute(
        args(`${ROUTE}?q=variant`, "https://example.test/admin/url-mappings"),
      ),
    ).toBe(true);
    expect(
      shouldRevalidateIntelligemsUrlTestsRoute(
        args(
          `${ROUTE}?q=variant`,
          "https://other.test/admin/intelligems-url-tests?q=other",
        ),
      ),
    ).toBe(true);
    expect(
      shouldRevalidateIntelligemsUrlTestsRoute(
        args(`${ROUTE}?q=variant`, `${ROUTE}?q=variant`),
      ),
    ).toBe(true);
  });

  it("honors an opt-out default when the caller already decided not to revalidate", () => {
    expect(
      shouldRevalidateIntelligemsUrlTestsRoute(
        args(`${ROUTE}?q=variant`, `${ROUTE}?experience=exp-1&q=variant`, {
          defaultShouldRevalidate: false,
        }),
      ),
    ).toBe(false);
  });
});
