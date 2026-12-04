import type { ShouldRevalidateFunctionArgs } from "react-router";
import { describe, expect, it } from "vitest";

import { shouldRevalidateForClientOnlyParams } from "./client-only-params";

const ROUTE = "https://example.test/route";
const CLIENT_ONLY = new Set(["layout"]);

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

describe("shouldRevalidateForClientOnlyParams", () => {
  it("suppresses a navigation that only moved client-only params", () => {
    expect(
      shouldRevalidateForClientOnlyParams(
        args(
          `${ROUTE}?since=2026-01-01`,
          `${ROUTE}?since=2026-01-01&layout=wide`,
        ),
        { clientOnlyParams: CLIENT_ONLY },
      ),
    ).toBe(false);
  });

  it("compares repeated values rather than just the first", () => {
    expect(
      shouldRevalidateForClientOnlyParams(
        args(`${ROUTE}?tag=a&tag=b`, `${ROUTE}?tag=a&tag=c`),
        { clientOnlyParams: CLIENT_ONLY },
      ),
    ).toBe(true);
  });

  it("defers to the default for any submission unless GET navigations are opted in", () => {
    const getSubmission = args(ROUTE, `${ROUTE}?layout=wide`, {
      formMethod: "GET",
    });

    expect(
      shouldRevalidateForClientOnlyParams(getSubmission, {
        clientOnlyParams: CLIENT_ONLY,
      }),
    ).toBe(true);
    expect(
      shouldRevalidateForClientOnlyParams(getSubmission, {
        clientOnlyParams: CLIENT_ONLY,
        treatGetSubmissionsAsNavigation: true,
      }),
    ).toBe(false);
  });

  it("never treats a mutating submission as a navigation", () => {
    expect(
      shouldRevalidateForClientOnlyParams(
        args(ROUTE, `${ROUTE}?layout=wide`, { formMethod: "POST" }),
        {
          clientOnlyParams: CLIENT_ONLY,
          treatGetSubmissionsAsNavigation: true,
        },
      ),
    ).toBe(true);
  });

  it("lets canSuppress veto an otherwise suppressible navigation", () => {
    const options = {
      clientOnlyParams: CLIENT_ONLY,
      canSuppress: (nextUrl: URL): boolean =>
        nextUrl.searchParams.get("layout") === "wide",
    };

    expect(
      shouldRevalidateForClientOnlyParams(
        args(`${ROUTE}?layout=narrow`, `${ROUTE}?layout=wide`),
        options,
      ),
    ).toBe(false);
    expect(
      shouldRevalidateForClientOnlyParams(
        args(`${ROUTE}?layout=wide`, `${ROUTE}?layout=narrow`),
        options,
      ),
    ).toBe(true);
  });
});
