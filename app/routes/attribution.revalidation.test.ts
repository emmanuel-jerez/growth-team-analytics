import type { ShouldRevalidateFunctionArgs } from "react-router";
import { describe, expect, it } from "vitest";
import { shouldRevalidateAttributionRoute } from "./attribution.revalidation";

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

describe("shouldRevalidateAttributionRoute", () => {
  it.each([
    [
      "tables",
      "https://example.test/attribution?month=2026-05&tables=usa-overall",
    ],
    ["adgroup", "https://example.test/attribution?month=2026-05&adgroup=tof"],
    ["layout", "https://example.test/attribution?month=2026-05&layout=split"],
  ])("skips loader work when only %s changes", (_, nextUrl) => {
    expect(
      shouldRevalidateAttributionRoute(
        args("https://example.test/attribution?month=2026-05", nextUrl),
      ),
    ).toBe(false);
  });

  it.each([
    ["month", "month=2026-06"],
    [
      "reporting range",
      "range=custom&month=2026-05&from=2026-05-01&to=2026-05-15",
    ],
    ["view level", "month=2026-05&level=adgroups&table=meta-usa-neck"],
    ["unknown parameter", "month=2026-05&future-filter=value"],
  ])("preserves default revalidation when %s changes", (_, nextSearch) => {
    expect(
      shouldRevalidateAttributionRoute(
        args(
          "https://example.test/attribution?month=2026-05",
          `https://example.test/attribution?${nextSearch}`,
        ),
      ),
    ).toBe(true);
  });

  it("preserves default revalidation for explicit same-URL refreshes", () => {
    const url = "https://example.test/attribution?month=2026-05";
    expect(shouldRevalidateAttributionRoute(args(url, url))).toBe(true);
  });

  it("preserves default revalidation after form submissions", () => {
    expect(
      shouldRevalidateAttributionRoute(
        args(
          "https://example.test/attribution?month=2026-05",
          "https://example.test/attribution?month=2026-05&tables=usa-overall",
          { formMethod: "POST" },
        ),
      ),
    ).toBe(true);
  });

  it("preserves default revalidation across path changes", () => {
    expect(
      shouldRevalidateAttributionRoute(
        args(
          "https://example.test/attribution?month=2026-05",
          "https://example.test/other?month=2026-05&tables=usa-overall",
        ),
      ),
    ).toBe(true);
  });

  it("delegates uncertain cases to a false router default", () => {
    expect(
      shouldRevalidateAttributionRoute(
        args(
          "https://example.test/attribution?month=2026-05",
          "https://example.test/attribution?month=2026-06",
          { defaultShouldRevalidate: false },
        ),
      ),
    ).toBe(false);
  });
});
