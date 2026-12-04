import { beforeEach, describe, expect, it, vi } from "vitest";
import { RouterContextProvider } from "react-router";

import { getAuth } from "@clerk/react-router/server";
import { emptyMetaUrlCoverageReview } from "~/lib/meta-url-coverage/coverage-review";
import { loadMetaUrlCoverageReview } from "~/lib/meta-url-coverage/coverage-review.server";
import type { ServerTimingEntry } from "~/lib/routing/server-timing.server";

import { loadUrlMappingAdminData } from "./protected.url-mappings.loader.server";

interface MockQueryBuilder extends PromiseLike<ReadonlyArray<unknown>> {
  from(): MockQueryBuilder;
  where(): MockQueryBuilder;
  orderBy(): MockQueryBuilder;
  limit(): MockQueryBuilder;
}

function createDbQuery(rows: ReadonlyArray<unknown>): MockQueryBuilder {
  const builder: MockQueryBuilder = {
    from: () => builder,
    where: () => builder,
    orderBy: () => builder,
    limit: () => builder,
    then: (onFulfilled) => Promise.resolve(rows).then(onFulfilled),
  };
  return builder;
}

vi.mock("~/lib/db", () => ({
  db: {
    select: () => createDbQuery([]),
  },
}));

vi.mock("@clerk/react-router/server", () => ({
  getAuth: vi.fn(),
}));

vi.mock("~/lib/url-mappings/mutation-access.server", () => ({
  resolveUrlMappingMutationAccess: vi.fn(() => ({ canMutate: true })),
}));

vi.mock("~/lib/meta-url-coverage/coverage-review.server", () => ({
  loadMetaUrlCoverageReview: vi.fn(),
}));

const getAuthMock = vi.mocked(getAuth);
const loadMetaUrlCoverageReviewMock = vi.mocked(loadMetaUrlCoverageReview);

beforeEach(() => {
  getAuthMock.mockReset();
  getAuthMock.mockResolvedValue(signedOutAuth());
  loadMetaUrlCoverageReviewMock.mockReset();
});

function signedOutAuth(): Awaited<ReturnType<typeof getAuth>> {
  return {
    actor: null,
    debug: () => ({}),
    factorVerificationAge: null,
    getToken: async () => null,
    has: () => false,
    isAuthenticated: false,
    orgId: null,
    orgPermissions: null,
    orgRole: null,
    orgSlug: null,
    sessionClaims: null,
    sessionId: null,
    sessionStatus: null,
    tokenType: "session_token",
    userId: null,
  };
}

function loaderArgs(
  url: string,
): Parameters<typeof loadUrlMappingAdminData>[0] {
  return {
    request: new Request(url),
    url: new URL(url),
    params: {},
    pattern: "/admin/url-mappings",
    context: new RouterContextProvider(),
  };
}

describe("loadUrlMappingAdminData coverage gating", () => {
  it("skips the coverage-review queries on the default mappings view", async () => {
    const timings: ServerTimingEntry[] = [];

    const result = await loadUrlMappingAdminData(
      loaderArgs("https://example.test/admin/url-mappings?id=mapping-1"),
      { timings },
    );

    expect(loadMetaUrlCoverageReviewMock).not.toHaveBeenCalled();
    expect(
      timings.some((entry) => entry.name === "url-map-coverage-review"),
    ).toBe(false);
    // GT-3: the tabs read coverageReview.filters, so the gated loader must
    // still return a well-formed empty review, never null.
    expect(result.coverageReview).toEqual(
      emptyMetaUrlCoverageReview(result.coverageReview.filters),
    );
  });

  it("runs the coverage review when the coverage view is requested", async () => {
    const review = emptyMetaUrlCoverageReview({
      from: "2026-07-01",
      to: "2026-07-31",
      status: "all",
      search: "",
    });
    loadMetaUrlCoverageReviewMock.mockResolvedValue(review);
    const timings: ServerTimingEntry[] = [];

    const result = await loadUrlMappingAdminData(
      loaderArgs(
        "https://example.test/admin/url-mappings?view=coverage&coverageFrom=2026-07-01&coverageTo=2026-07-31",
      ),
      { timings },
    );

    expect(loadMetaUrlCoverageReviewMock).toHaveBeenCalledTimes(1);
    expect(loadMetaUrlCoverageReviewMock).toHaveBeenCalledWith({
      from: "2026-07-01",
      to: "2026-07-31",
      status: "all",
      search: "",
    });
    expect(
      timings.some((entry) => entry.name === "url-map-coverage-review"),
    ).toBe(true);
    expect(result.coverageReview).toBe(review);
  });
});
