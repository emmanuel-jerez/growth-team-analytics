import type { ShouldRevalidateFunctionArgs } from "react-router";
import { describe, expect, it } from "vitest";
import { shouldRevalidateUrlMappingsRoute } from "./protected.url-mappings.revalidation";

const ROUTE = "https://example.test/admin/url-mappings";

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

describe("shouldRevalidateUrlMappingsRoute", () => {
  it.each([
    ["mode", `${ROUTE}?status=active&mode=create`],
    [
      "mode and draftUrl",
      `${ROUTE}?status=active&mode=create&draftUrl=https%3A%2F%2Fa.example`,
    ],
  ])(
    "skips loader work when only %s changes into create mode",
    (_, nextUrl) => {
      expect(
        shouldRevalidateUrlMappingsRoute(
          args(`${ROUTE}?status=active`, nextUrl),
        ),
      ).toBe(false);
    },
  );

  it("skips loader work when the draft URL changes within create mode", () => {
    expect(
      shouldRevalidateUrlMappingsRoute(
        args(
          `${ROUTE}?mode=create&draftUrl=https%3A%2F%2Fa.example`,
          `${ROUTE}?mode=create&draftUrl=https%3A%2F%2Fb.example`,
        ),
      ),
    ).toBe(false);
  });

  it("revalidates when leaving create mode, so a Back navigation restores the list selection", () => {
    // After a create-form post, the loader snapshot at ?mode=create carries
    // selectedMapping: null; going back to the list URL must re-run it.
    expect(
      shouldRevalidateUrlMappingsRoute(args(`${ROUTE}?mode=create`, ROUTE)),
    ).toBe(true);
  });

  it("revalidates when a mapping row changes the selected id", () => {
    // `id` is deliberately a server param: the loader materializes the
    // selected mapping and its snapshots (revert history) from it.
    expect(
      shouldRevalidateUrlMappingsRoute(
        args(`${ROUTE}?id=mapping-1`, `${ROUTE}?id=mapping-2`),
      ),
    ).toBe(true);
  });

  it("revalidates when the view switches, because the loader gates coverage queries on it", () => {
    expect(
      shouldRevalidateUrlMappingsRoute(
        args(`${ROUTE}?mode=create`, `${ROUTE}?view=coverage`),
      ),
    ).toBe(true);
  });

  it.each([
    ["search", "q=neck"],
    ["status", "status=disabled"],
    ["channel", "channel=meta"],
    ["coverage window", "view=coverage&coverageFrom=2026-07-01"],
    ["coverage status", "view=coverage&coverageStatus=unmapped"],
    ["unknown parameter", "future-filter=value"],
  ])("preserves default revalidation when %s changes", (_, nextSearch) => {
    expect(
      shouldRevalidateUrlMappingsRoute(args(ROUTE, `${ROUTE}?${nextSearch}`)),
    ).toBe(true);
  });

  it("preserves default revalidation for explicit same-URL refreshes", () => {
    const url = `${ROUTE}?mode=create`;
    expect(shouldRevalidateUrlMappingsRoute(args(url, url))).toBe(true);
  });

  it("preserves default revalidation after form submissions", () => {
    expect(
      shouldRevalidateUrlMappingsRoute(
        args(ROUTE, `${ROUTE}?mode=create`, { formMethod: "POST" }),
      ),
    ).toBe(true);
  });

  it("preserves default revalidation across path changes", () => {
    expect(
      shouldRevalidateUrlMappingsRoute(
        args(
          `${ROUTE}?mode=create`,
          "https://example.test/admin/url-mappings/coverage-review?mode=create",
        ),
      ),
    ).toBe(true);
  });

  it("delegates uncertain cases to a false router default", () => {
    expect(
      shouldRevalidateUrlMappingsRoute(
        args(ROUTE, `${ROUTE}?status=disabled`, {
          defaultShouldRevalidate: false,
        }),
      ),
    ).toBe(false);
  });
});
