/**
 * The route-module boundary for the Intelligems URL test review surface: the
 * loader, the `headers` export, origin protection, the reconcile and
 * disposition-reset happy paths, and the rejections that read as UI flows —
 * the stale-disposition block, the missing `previewFingerprint` and missing
 * `confirmation` replies, and the reconciliation schema warning.
 *
 * `protected.intelligems-url-tests.action.server.test.ts` owns what this file
 * cannot see, driving `runIntelligemsUrlTestReviewAction` directly: the
 * audit-actor call arguments, the DAO instance handed to the override, and the
 * rejections no UI flow reaches — access denial, null actor, unknown intents,
 * missing `experienceId`, the disposition-reset result mappings, and the
 * rethrow at each catch site.
 */

import { getAuth } from "@clerk/react-router/server";
import { RouterContextProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { actorFromAdminAuth } from "~/lib/admin/audit-actor.server";
import { invalidateCroSplitTestReportCache } from "~/lib/attribution/cro-split-test-report-cache.server";
import { invalidateAdGroupAnnotationInputCache } from "~/lib/intelligems-url-testing/ad-group-annotation-input-cache.server";
import { fetchIntelligemsUrlMappingComparison } from "~/lib/intelligems-url-testing/comparison.server";
import {
  confirmIntelligemsExperienceUrlTest,
  previewIntelligemsExperienceUrlTest,
} from "~/lib/intelligems-url-testing/reconciliation.server";
import {
  createIntelligemsRolloutDispositionDao,
  overrideIntelligemsDispositionToDefault,
} from "~/lib/intelligems-url-testing/rollout-dispositions.server";
import { runIntelligemsJulyRolloutDryRun } from "~/lib/intelligems-url-testing/rollout.server";

import { action, headers } from "./protected.intelligems-url-tests";
import { filterIntelligemsUrlComparison } from "./protected.intelligems-url-tests.filters";
import { loadIntelligemsUrlTestReviewData } from "./protected.intelligems-url-tests.loader.server";
import type {
  IntelligemsUrlTestReviewActionData,
  IntelligemsUrlTestReviewLoaderData,
} from "./protected.intelligems-url-tests.types";
import {
  sampleComparison,
  sampleRollout,
} from "./protected.intelligems-url-tests.test-fixtures";

vi.mock("@clerk/react-router/server", () => ({
  getAuth: vi.fn(),
}));

vi.mock("~/lib/admin/audit-actor.server", () => ({
  actorFromAdminAuth: vi.fn(),
}));

vi.mock("~/lib/attribution/cro-split-test-report-cache.server", () => ({
  invalidateCroSplitTestReportCache: vi.fn(),
}));

vi.mock(
  "~/lib/intelligems-url-testing/ad-group-annotation-input-cache.server",
  () => ({ invalidateAdGroupAnnotationInputCache: vi.fn() }),
);

vi.mock("~/lib/db", () => ({
  db: {},
}));

vi.mock("~/lib/intelligems-url-testing/comparison.server", () => ({
  fetchIntelligemsUrlMappingComparison: vi.fn(),
}));

vi.mock("~/lib/intelligems-url-testing/reconciliation.server", () => ({
  confirmIntelligemsExperienceUrlTest: vi.fn(),
  previewIntelligemsExperienceUrlTest: vi.fn(),
}));

vi.mock("~/lib/intelligems-url-testing/rollout-dispositions.server", () => ({
  createIntelligemsRolloutDispositionDao: vi.fn(),
  overrideIntelligemsDispositionToDefault: vi.fn(),
}));

vi.mock("~/lib/intelligems-url-testing/rollout.server", () => ({
  createIntelligemsRolloutReadDao: vi.fn(() => ({})),
  runIntelligemsJulyRolloutDryRun: vi.fn(),
}));

const getAuthMock = vi.mocked(getAuth);
const actorFromAdminAuthMock = vi.mocked(actorFromAdminAuth);
const fetchComparisonMock = vi.mocked(fetchIntelligemsUrlMappingComparison);
const invalidateCroSplitTestReportCacheMock = vi.mocked(
  invalidateCroSplitTestReportCache,
);
const invalidateAdGroupAnnotationInputCacheMock = vi.mocked(
  invalidateAdGroupAnnotationInputCache,
);
const confirmExperienceMock = vi.mocked(confirmIntelligemsExperienceUrlTest);
const previewExperienceMock = vi.mocked(previewIntelligemsExperienceUrlTest);
const createRolloutDispositionDaoMock = vi.mocked(
  createIntelligemsRolloutDispositionDao,
);
const rolloutDispositionDaoMock = {
  loadExperience: vi.fn(),
  loadCurrentDisposition: vi.fn(),
  appendDisposition: vi.fn(),
} satisfies ReturnType<typeof createIntelligemsRolloutDispositionDao>;
const loadCurrentDispositionMock =
  rolloutDispositionDaoMock.loadCurrentDisposition;
const overrideDispositionMock = vi.mocked(
  overrideIntelligemsDispositionToDefault,
);
const runRolloutDryRunMock = vi.mocked(runIntelligemsJulyRolloutDryRun);

beforeEach(() => {
  getAuthMock.mockReset();
  actorFromAdminAuthMock.mockReset();
  fetchComparisonMock.mockReset();
  invalidateCroSplitTestReportCacheMock.mockReset();
  invalidateAdGroupAnnotationInputCacheMock.mockReset();
  confirmExperienceMock.mockReset();
  previewExperienceMock.mockReset();
  createRolloutDispositionDaoMock.mockReset();
  loadCurrentDispositionMock.mockReset();
  overrideDispositionMock.mockReset();
  runRolloutDryRunMock.mockReset();
  getAuthMock.mockResolvedValue(signedOutAuth());
  actorFromAdminAuthMock.mockResolvedValue({
    clerkUserId: "user-1",
    email: "admin@example.com",
  });
  fetchComparisonMock.mockResolvedValue(sampleComparison());
  runRolloutDryRunMock.mockResolvedValue(sampleRollout());
  loadCurrentDispositionMock.mockResolvedValue(null);
  createRolloutDispositionDaoMock.mockReturnValue(rolloutDispositionDaoMock);
  confirmExperienceMock.mockResolvedValue({
    status: "success",
    operation: "create",
    testId: "cro-test-1",
    message: "CRO split test inferred from synced Intelligems data.",
    warnings: [],
  });
  previewExperienceMock.mockResolvedValue({
    status: "preview",
    preview: reconciliationPreview(),
  });
  overrideDispositionMock.mockResolvedValue({
    status: "success",
    disposition: {
      id: "disposition-2",
      experienceId: "exp-1",
      disposition: "default",
      reason: "Approved for Amazon Attribution after operator review.",
      actorKind: "user",
      actorClerkUserId: "user-1",
      actorEmail: "admin@example.com",
      createdAt: new Date("2026-07-29T19:00:00.000Z"),
    },
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Intelligems URL test review route", () => {
  it("returns private no-store headers for the protected admin surface", () => {
    const result = headers({
      loaderHeaders: new Headers(),
      parentHeaders: new Headers(),
      actionHeaders: new Headers(),
      errorHeaders: undefined,
    });

    expect(new Headers(result).get("Cache-Control")).toBe("private, no-store");
  });

  it("hands the view an unnarrowed comparison and no echoed filters", async () => {
    const loaderData = await loadData(
      "https://analytics.example.com/admin/intelligems-url-tests?status=needs_review&q=variant",
    );

    // The loader reads the same rows whatever `q` and `status` are — that is
    // exactly what makes both params client-only for revalidation. Narrowing
    // is the view's job, covered by the render suite, and the payload carries
    // no filter snapshot that a suppressed navigation could leave stale.
    expect(Object.keys(loaderData)).not.toContain("filters");
    expect(loaderData.comparison.totals).toEqual({
      experienceCount: 1,
      rowCount: 3,
      mismatchedRowCount: 2,
      suggestedActionCount: 3,
    });
    expect(loaderData.rollout.totals.candidates).toBe(1);
    // The comparison is handed through untouched, so the fetch's
    // non-serialized `rows` accessor must survive the loader.
    expect(Object.keys(loaderData.comparison)).not.toContain("rows");
    expect(
      Object.hasOwn(JSON.parse(JSON.stringify(loaderData.comparison)), "rows"),
    ).toBe(false);
  });

  it("narrows an already-loaded comparison the same way the loader used to", () => {
    const comparison = sampleComparison();

    const filtered = filterIntelligemsUrlComparison(comparison, {
      search: "variant",
      status: "needs_review",
    });

    expect(filtered.totals).toEqual({
      experienceCount: 1,
      rowCount: 1,
      mismatchedRowCount: 1,
      suggestedActionCount: 2,
    });
    expect(filtered.experiences[0]?.rows[0]?.mismatchReasons[0]?.code).toBe(
      "missing_product_url_mapping",
    );
    expect(Object.keys(filtered)).not.toContain("rows");
  });

  it("returns a schema warning when the comparison tables are not migrated", async () => {
    fetchComparisonMock.mockRejectedValueOnce(
      new Error('relation "intelligems_split_url_members" does not exist'),
    );

    const loaderData = await loadData(
      "https://analytics.example.com/admin/intelligems-url-tests",
    );

    expect(loaderData.schemaWarning).toMatch(/Intelligems URL test review/);
    expect(loaderData.comparison.totals.rowCount).toBe(0);
  });

  it("previews an Intelligems reconciliation without mutating or invalidating caches", async () => {
    vi.stubEnv("NODE_ENV", "development");
    loadCurrentDispositionMock.mockResolvedValueOnce({
      id: "disposition-2",
      experienceId: "exp-1",
      disposition: "default",
      reason: "Approved after operator review.",
      actorKind: "user",
      actorClerkUserId: "user-1",
      actorEmail: "admin@example.com",
      createdAt: new Date("2026-07-29T19:00:00.000Z"),
    });

    const result = await action(
      actionArgs(
        postFormRequest({
          intent: "preview-reconciliation",
          experienceId: "exp-1",
        }),
      ),
    );

    expect(result).toEqual({
      status: "preview",
      preview: reconciliationPreview(),
    });
    expect(previewExperienceMock).toHaveBeenCalledWith(
      {},
      {
        experienceId: "exp-1",
      },
    );
    expect(confirmExperienceMock).not.toHaveBeenCalled();
    expect(invalidateCroSplitTestReportCacheMock).not.toHaveBeenCalled();
    expect(invalidateAdGroupAnnotationInputCacheMock).not.toHaveBeenCalled();
  });

  it("confirms a current preview with actor audit identity and invalidates caches", async () => {
    vi.stubEnv("NODE_ENV", "development");

    const result = await action(
      actionArgs(
        postFormRequest({
          intent: "confirm-reconciliation",
          experienceId: "exp-1",
          previewFingerprint: "preview-fingerprint",
        }),
      ),
    );

    expect(result).toEqual({
      status: "success",
      operation: "create",
      testId: "cro-test-1",
      message: "CRO split test inferred from synced Intelligems data.",
      warnings: [],
    });
    expect(confirmExperienceMock).toHaveBeenCalledWith(
      {},
      {
        experienceId: "exp-1",
        previewFingerprint: "preview-fingerprint",
        actor: {
          clerkUserId: "user-1",
          email: "admin@example.com",
        },
      },
    );
    expect(invalidateCroSplitTestReportCacheMock).toHaveBeenCalledTimes(1);
    expect(invalidateAdGroupAnnotationInputCacheMock).toHaveBeenCalledTimes(1);
  });

  it("returns a non-mutating conflict when confirmation uses a stale preview", async () => {
    vi.stubEnv("NODE_ENV", "development");
    confirmExperienceMock.mockResolvedValueOnce({
      status: "conflict",
      message:
        "The reconciliation preview is stale. Refresh the preview before confirming.",
    });

    const result = await action(
      actionArgs(
        postFormRequest({
          intent: "confirm-reconciliation",
          experienceId: "exp-1",
          previewFingerprint: "stale-fingerprint",
        }),
      ),
    );

    expect(result).toEqual({
      status: "conflict",
      message:
        "The reconciliation preview is stale. Refresh the preview before confirming.",
    });
    expect(invalidateCroSplitTestReportCacheMock).not.toHaveBeenCalled();
    expect(invalidateAdGroupAnnotationInputCacheMock).not.toHaveBeenCalled();
  });

  it("requires a preview fingerprint before confirmation", async () => {
    vi.stubEnv("NODE_ENV", "development");

    const result = await action(
      actionArgs(
        postFormRequest({
          intent: "confirm-reconciliation",
          experienceId: "exp-1",
        }),
      ),
    );

    expect(result).toEqual({
      status: "invalid",
      errors: ["Refresh the reconciliation preview before confirming."],
    });
    expect(confirmExperienceMock).not.toHaveBeenCalled();
  });

  it.each(["ignored", "excluded_non_attribution"] as const)(
    "rejects manual reconciliation while the effective disposition is %s",
    async (disposition) => {
      vi.stubEnv("NODE_ENV", "development");
      loadCurrentDispositionMock.mockResolvedValueOnce({
        id: "disposition-1",
        experienceId: "exp-1",
        disposition,
        reason: "Explicit rollout policy.",
        actorKind: "system",
        actorClerkUserId: null,
        actorEmail: null,
        createdAt: new Date("2026-07-29T18:00:00.000Z"),
      });

      const result = await action(
        actionArgs(
          postFormRequest({
            intent: "preview-reconciliation",
            experienceId: "exp-1",
          }),
        ),
      );

      expect(result).toEqual({
        status: "invalid",
        errors: [
          "Reset the explicit Intelligems disposition to default before reconciling this experience.",
        ],
      });
      expect(previewExperienceMock).not.toHaveBeenCalled();
      expect(confirmExperienceMock).not.toHaveBeenCalled();
      expect(invalidateCroSplitTestReportCacheMock).not.toHaveBeenCalled();
      expect(invalidateAdGroupAnnotationInputCacheMock).not.toHaveBeenCalled();
    },
  );

  it("appends a confirmed audited disposition override", async () => {
    vi.stubEnv("NODE_ENV", "development");

    const result = await action(
      actionArgs(
        postFormRequest({
          intent: "reset-disposition",
          experienceId: "exp-1",
          reason: "Approved for Amazon Attribution after operator review.",
          confirmation: "confirmed",
        }),
      ),
    );

    expect(result).toEqual({
      status: "disposition_updated",
      experienceId: "exp-1",
      message:
        "Disposition reset to default. The next enabled reconciliation cycle will evaluate the stored evidence.",
    });
    expect(overrideDispositionMock).toHaveBeenCalledWith(
      rolloutDispositionDaoMock,
      {
        experienceId: "exp-1",
        reason: "Approved for Amazon Attribution after operator review.",
        actor: {
          clerkUserId: "user-1",
          email: "admin@example.com",
        },
      },
    );
  });

  it("requires confirmation before resetting a disposition", async () => {
    vi.stubEnv("NODE_ENV", "development");

    const result = await action(
      actionArgs(
        postFormRequest({
          intent: "reset-disposition",
          experienceId: "exp-1",
          reason: "Approved for Amazon Attribution after operator review.",
        }),
      ),
    );

    expect(result).toEqual({
      status: "invalid",
      errors: ["Confirm that this experience should return to default policy."],
    });
    expect(overrideDispositionMock).not.toHaveBeenCalled();
  });

  it("returns invalid action data when reconciliation tables are not migrated", async () => {
    vi.stubEnv("NODE_ENV", "development");
    previewExperienceMock.mockRejectedValueOnce(
      new Error('relation "cro_split_tests" does not exist'),
    );

    const result = await action(
      actionArgs(
        postFormRequest({
          intent: "preview-reconciliation",
          experienceId: "exp-1",
        }),
      ),
    );

    expect(result).toEqual({
      status: "invalid",
      errors: [expect.stringMatching(/Intelligems URL test review/)],
    });
    expect(invalidateCroSplitTestReportCacheMock).not.toHaveBeenCalled();
    expect(invalidateAdGroupAnnotationInputCacheMock).not.toHaveBeenCalled();
  });

  it("rejects reconcile requests from an untrusted origin", async () => {
    vi.stubEnv("NODE_ENV", "development");

    const result = await action(
      actionArgs(
        postFormRequest(
          {
            intent: "preview-reconciliation",
            experienceId: "exp-1",
          },
          "https://evil.example.com",
        ),
      ),
    );

    expect(result).toEqual({
      status: "unauthorized",
      message: "Request origin could not be verified.",
    });
    expect(previewExperienceMock).not.toHaveBeenCalled();
    expect(confirmExperienceMock).not.toHaveBeenCalled();
  });
});

async function loadData(
  url: string,
): Promise<IntelligemsUrlTestReviewLoaderData> {
  return await loadIntelligemsUrlTestReviewData(loaderArgs(new Request(url)), {
    timings: [],
  });
}

function loaderArgs(
  request: Request,
): Parameters<typeof loadIntelligemsUrlTestReviewData>[0] {
  return {
    request,
    url: new URL(request.url),
    params: {},
    pattern: "/admin/intelligems-url-tests",
    context: new RouterContextProvider(),
  };
}

function actionArgs(request: Request): Parameters<typeof action>[0] {
  return {
    request,
    url: new URL(request.url),
    params: {},
    pattern: "/admin/intelligems-url-tests",
    context: new RouterContextProvider(),
  };
}

function postFormRequest(
  values: Record<string, string>,
  origin = "https://analytics.example.com",
): Request {
  return new Request(
    "https://analytics.example.com/admin/intelligems-url-tests",
    {
      method: "POST",
      headers: {
        Origin: origin,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams(values),
    },
  );
}

function reconciliationPreview(): Extract<
  IntelligemsUrlTestReviewActionData,
  { status: "preview" }
>["preview"] {
  return {
    experienceId: "exp-1",
    operation: "create",
    proposedTestName: "Summer LP test",
    targetTest: null,
    memberCount: 2,
    statusChange: { from: null, to: "active" },
    controlUrlChange: {
      from: null,
      to: "https://example.com/control",
    },
    memberUrlChanges: {
      added: ["https://example.com/control", "https://example.com/variant-a"],
      removed: [],
    },
    testFieldEffects: [],
    memberEffects: [],
    warnings: [],
    fingerprint: "preview-fingerprint",
    finalActionLabel: "Create CRO test",
  };
}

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
