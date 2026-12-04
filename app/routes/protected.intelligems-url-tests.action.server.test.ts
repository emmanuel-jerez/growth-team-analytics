/**
 * Authorization, form validation and failure-path handling for the Intelligems
 * URL test review action, driven through `runIntelligemsUrlTestReviewAction`
 * directly.
 *
 * `protected.intelligems-url-tests.test.ts` owns the route-module boundary for
 * the same action: the loader, the `headers` export, origin protection, the
 * reconcile/reset happy paths, and the rejections that read naturally as UI
 * flows — the stale-disposition block, the missing `previewFingerprint` and
 * missing `confirmation` replies, and the reconciliation schema warning. This
 * file owns what that one cannot see: the resolver call arguments, the DAO
 * instance, and the rejections no UI flow reaches.
 *
 * The reconciliation schema warning is asserted in both on purpose — the copy
 * here pins the exact string where the route-level test only regex-matches it.
 *
 * Recorded as GT-10 in the testing-suite-hardening plan (completed and
 * deleted, 2026-08): this handler is the third `actorFromAdminAuth` consumer,
 * missed by the 2026-08-05 audit and carrying the same defect class MR 3
 * fixed for the other two.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getAuth } from "@clerk/react-router/server";
import { RouterContextProvider } from "react-router";

import { actorFromAdminAuth } from "~/lib/admin/audit-actor.server";
import { invalidateCroSplitTestReportCache } from "~/lib/attribution/cro-split-test-report-cache.server";
import { invalidateAdGroupAnnotationInputCache } from "~/lib/intelligems-url-testing/ad-group-annotation-input-cache.server";
import {
  confirmIntelligemsExperienceUrlTest,
  previewIntelligemsExperienceUrlTest,
} from "~/lib/intelligems-url-testing/reconciliation.server";
import {
  createIntelligemsRolloutDispositionDao,
  overrideIntelligemsDispositionToDefault,
  type IntelligemsRolloutDispositionDao,
} from "~/lib/intelligems-url-testing/rollout-dispositions.server";

import { runIntelligemsUrlTestReviewAction } from "./protected.intelligems-url-tests.action.server";

vi.mock("@clerk/react-router/server", () => ({
  getAuth: vi.fn(),
}));

vi.mock("~/lib/db", () => ({
  db: {},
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

vi.mock("~/lib/intelligems-url-testing/reconciliation.server", () => ({
  confirmIntelligemsExperienceUrlTest: vi.fn(),
  previewIntelligemsExperienceUrlTest: vi.fn(),
}));

vi.mock("~/lib/intelligems-url-testing/rollout-dispositions.server", () => ({
  createIntelligemsRolloutDispositionDao: vi.fn(),
  overrideIntelligemsDispositionToDefault: vi.fn(),
}));

/**
 * The handler only forwards this DAO to the mocked mutation helpers and calls
 * `loadCurrentDisposition` itself, so every other method throws: a test that
 * accidentally reaches real data access fails loudly instead of passing.
 */
const DISPOSITION_DAO: IntelligemsRolloutDispositionDao = {
  loadExperience: unreachableDaoCall("loadExperience"),
  loadCurrentDisposition: vi.fn(),
  appendDisposition: unreachableDaoCall("appendDisposition"),
};

/**
 * Mirrors the module-private `SCHEMA_WARNING` in
 * `protected.intelligems-url-tests.action.server.ts`. The production constant
 * is not exported, so this copy must be kept byte-identical by hand.
 *
 * Worth the hand-syncing on two counts. The route-level test does assert this
 * constant, but only as `/Intelligems URL test review/`, which survives any
 * rewording of the remediation step that follows it. And the loader module
 * carries a near-duplicate differing by a single word ("before reviewing
 * synced…" rather than "before reconciling synced…") that the loose regex
 * matches just as happily.
 */
const SCHEMA_WARNING =
  "The Intelligems URL test review database schema is not ready. Run `pnpm db:migrate` and `pnpm db:seed` against this environment before reconciling synced Intelligems URL tests.";

const ACTOR = { clerkUserId: "user_ops", email: "ops@beautyco.example" };
const AUTH = marketerAuth();

const getAuthMock = vi.mocked(getAuth);
const actorFromAdminAuthMock = vi.mocked(actorFromAdminAuth);
const createDispositionDaoMock = vi.mocked(
  createIntelligemsRolloutDispositionDao,
);
const loadCurrentDispositionMock = vi.mocked(
  DISPOSITION_DAO.loadCurrentDisposition,
);
const overrideDispositionMock = vi.mocked(
  overrideIntelligemsDispositionToDefault,
);
const previewExperienceMock = vi.mocked(previewIntelligemsExperienceUrlTest);
const confirmExperienceMock = vi.mocked(confirmIntelligemsExperienceUrlTest);
const invalidateCroSplitTestReportCacheMock = vi.mocked(
  invalidateCroSplitTestReportCache,
);
const invalidateAdGroupAnnotationInputCacheMock = vi.mocked(
  invalidateAdGroupAnnotationInputCache,
);

beforeEach(() => {
  // Production, not development: `resolveAdminMutationAccess` short-circuits to
  // `canMutate: true` when NODE_ENV is development, which would skip the whole
  // access branch these tests exist to cover.
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("VERCEL_ENV", "production");
  vi.resetAllMocks();
  getAuthMock.mockResolvedValue(AUTH);
  actorFromAdminAuthMock.mockResolvedValue(ACTOR);
  createDispositionDaoMock.mockReturnValue(DISPOSITION_DAO);
  loadCurrentDispositionMock.mockResolvedValue(null);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("runIntelligemsUrlTestReviewAction authorization", () => {
  it("hands the audit-actor resolver its own args and the auth it just read", async () => {
    const args = actionArgs({
      intent: "reset-disposition",
      experienceId: "exp-1",
      reason: "Approved after operator review.",
      confirmation: "confirmed",
    });
    overrideDispositionMock.mockResolvedValue({
      status: "success",
      disposition: dispositionRow(),
    });

    await runIntelligemsUrlTestReviewAction(args);

    // The actor resolved here lands in every audit column the disposition
    // override writes, so the handler must hand the resolver its own request
    // args and the auth it just read — not a stale or reconstructed pair.
    expect(actorFromAdminAuthMock).toHaveBeenCalledWith(args, AUTH);
    expect(overrideDispositionMock).toHaveBeenCalledWith(DISPOSITION_DAO, {
      experienceId: "exp-1",
      reason: "Approved after operator review.",
      actor: ACTOR,
    });
  });

  it("refuses to act without a resolvable Clerk actor", async () => {
    actorFromAdminAuthMock.mockResolvedValue(null);

    await expect(
      runIntelligemsUrlTestReviewAction(
        actionArgs({
          intent: "preview-reconciliation",
          experienceId: "exp-1",
        }),
      ),
    ).resolves.toEqual({
      status: "unauthorized",
      message: "A signed-in Clerk user is required.",
    });
    expect(previewExperienceMock).not.toHaveBeenCalled();
    expect(overrideDispositionMock).not.toHaveBeenCalled();
  });

  it("refuses an account without a trusted admin access scope", async () => {
    getAuthMock.mockResolvedValue(viewerAuth());

    await expect(
      runIntelligemsUrlTestReviewAction(
        actionArgs({
          intent: "preview-reconciliation",
          experienceId: "exp-1",
        }),
      ),
    ).resolves.toEqual({
      status: "unauthorized",
      // The handler shares `resolveUrlMappingMutationAccess` with the URL
      // mapping admin, so the denial a viewer actually sees names URL mappings.
      // Its own "cannot reconcile Intelligems URL tests" fallback is dead: the
      // resolver always returns a non-null message when `canMutate` is false.
      message: "Your account cannot change URL mappings.",
    });
    expect(actorFromAdminAuthMock).not.toHaveBeenCalled();
  });
});

describe("runIntelligemsUrlTestReviewAction form validation", () => {
  it("does not route an unknown intent to any mutation", async () => {
    await expect(
      runIntelligemsUrlTestReviewAction(
        actionArgs({ intent: "delete-experience", experienceId: "exp-1" }),
      ),
    ).resolves.toEqual({
      status: "not_found",
      message: "Unknown Intelligems URL test action.",
    });
    expect(previewExperienceMock).not.toHaveBeenCalled();
    expect(confirmExperienceMock).not.toHaveBeenCalled();
    expect(overrideDispositionMock).not.toHaveBeenCalled();
  });

  it("rejects a submission with no experience id", async () => {
    await expect(
      runIntelligemsUrlTestReviewAction(
        actionArgs({ intent: "preview-reconciliation" }),
      ),
    ).resolves.toEqual({
      status: "invalid",
      errors: ["The submitted form was missing an Intelligems experience id."],
    });
    expect(previewExperienceMock).not.toHaveBeenCalled();
  });

  it("requires a reason before resetting a disposition", async () => {
    await expect(
      runIntelligemsUrlTestReviewAction(
        actionArgs({
          intent: "reset-disposition",
          experienceId: "exp-1",
          confirmation: "confirmed",
        }),
      ),
    ).resolves.toEqual({
      status: "invalid",
      errors: ["Enter a reason for the audited override."],
    });
    expect(overrideDispositionMock).not.toHaveBeenCalled();
  });

  // `reason` is the only justification stored on an audited override, and the
  // textarea's `required minLength={10}` passes on ten spaces. Omitting the
  // field cannot tell `readOptionalFormString` from `readFormString`; a blank
  // one can, and under the latter a whitespace `reason` would be written into
  // the disposition audit row unchallenged.
  it("rejects a whitespace-only reason", async () => {
    await expect(
      runIntelligemsUrlTestReviewAction(
        actionArgs({
          intent: "reset-disposition",
          experienceId: "exp-1",
          reason: "          ",
          confirmation: "confirmed",
        }),
      ),
    ).resolves.toEqual({
      status: "invalid",
      errors: ["Enter a reason for the audited override."],
    });
    expect(overrideDispositionMock).not.toHaveBeenCalled();
  });

  it("stores a surrounding-whitespace reason trimmed", async () => {
    overrideDispositionMock.mockResolvedValue({
      status: "success",
      disposition: dispositionRow(),
    });

    await runIntelligemsUrlTestReviewAction(
      actionArgs({
        intent: "reset-disposition",
        experienceId: "exp-1",
        reason: "  Approved after operator review.  ",
        confirmation: "confirmed",
      }),
    );

    expect(overrideDispositionMock).toHaveBeenCalledWith(DISPOSITION_DAO, {
      experienceId: "exp-1",
      reason: "Approved after operator review.",
      actor: ACTOR,
    });
  });

  it("reports the missing reason and the missing confirmation together", async () => {
    await expect(
      runIntelligemsUrlTestReviewAction(
        actionArgs({ intent: "reset-disposition", experienceId: "exp-1" }),
      ),
    ).resolves.toEqual({
      status: "invalid",
      errors: [
        "Enter a reason for the audited override.",
        "Confirm that this experience should return to default policy.",
      ],
    });
    expect(overrideDispositionMock).not.toHaveBeenCalled();
  });
});

describe("runIntelligemsUrlTestReviewAction disposition reset results", () => {
  it("surfaces a not_found override as a not_found reply", async () => {
    overrideDispositionMock.mockResolvedValue({
      status: "not_found",
      message: "No synced Intelligems experience matches that id.",
    });

    await expect(
      runIntelligemsUrlTestReviewAction(resetDispositionArgs()),
    ).resolves.toEqual({
      status: "not_found",
      message: "No synced Intelligems experience matches that id.",
    });
  });

  it("surfaces an invalid override as a single-error invalid reply", async () => {
    overrideDispositionMock.mockResolvedValue({
      status: "invalid",
      message: "The experience is already on the default disposition.",
    });

    await expect(
      runIntelligemsUrlTestReviewAction(resetDispositionArgs()),
    ).resolves.toEqual({
      status: "invalid",
      errors: ["The experience is already on the default disposition."],
    });
  });
});

/**
 * The two catch sites are independent: `reset-disposition` returns from inside
 * its own `try`, and preview/confirm share a second one further down. A
 * swallowed connection failure in either would reach the operator as "run
 * `pnpm db:migrate`", which is the wrong instruction, so each site needs its
 * own rethrow test.
 */
describe("runIntelligemsUrlTestReviewAction error handling", () => {
  it("degrades to the schema warning when a disposition reset hits unmigrated tables", async () => {
    overrideDispositionMock.mockRejectedValue(
      new Error(
        'relation "intelligems_experience_dispositions" does not exist',
      ),
    );

    await expect(
      runIntelligemsUrlTestReviewAction(resetDispositionArgs()),
    ).resolves.toEqual({ status: "invalid", errors: [SCHEMA_WARNING] });
  });

  it("rethrows a disposition reset failure that is not a schema readiness error", async () => {
    overrideDispositionMock.mockRejectedValue(
      new Error("connection terminated"),
    );

    await expect(
      runIntelligemsUrlTestReviewAction(resetDispositionArgs()),
    ).rejects.toThrow("connection terminated");
  });

  it("degrades to the schema warning when reconciliation hits unmigrated tables", async () => {
    previewExperienceMock.mockRejectedValue(
      new Error('relation "cro_split_tests" does not exist'),
    );

    await expect(
      runIntelligemsUrlTestReviewAction(
        actionArgs({
          intent: "preview-reconciliation",
          experienceId: "exp-1",
        }),
      ),
    ).resolves.toEqual({ status: "invalid", errors: [SCHEMA_WARNING] });
    expect(invalidateCroSplitTestReportCacheMock).not.toHaveBeenCalled();
    expect(invalidateAdGroupAnnotationInputCacheMock).not.toHaveBeenCalled();
  });

  it("rethrows a reconciliation failure that is not a schema readiness error", async () => {
    previewExperienceMock.mockRejectedValue(new Error("connection terminated"));

    await expect(
      runIntelligemsUrlTestReviewAction(
        actionArgs({
          intent: "preview-reconciliation",
          experienceId: "exp-1",
        }),
      ),
    ).rejects.toThrow("connection terminated");
  });

  it("rethrows a disposition lookup failure that is not a schema readiness error", async () => {
    loadCurrentDispositionMock.mockRejectedValue(
      new Error("connection terminated"),
    );

    await expect(
      runIntelligemsUrlTestReviewAction(
        actionArgs({
          intent: "confirm-reconciliation",
          experienceId: "exp-1",
          previewFingerprint: "preview-fingerprint",
        }),
      ),
    ).rejects.toThrow("connection terminated");
    expect(confirmExperienceMock).not.toHaveBeenCalled();
  });
});

function unreachableDaoCall(name: string): () => never {
  return () => {
    throw new Error(`${name} should not be called by action tests`);
  };
}

function resetDispositionArgs(): Parameters<
  typeof runIntelligemsUrlTestReviewAction
>[0] {
  return actionArgs({
    intent: "reset-disposition",
    experienceId: "exp-1",
    reason: "Approved after operator review.",
    confirmation: "confirmed",
  });
}

function actionArgs(
  fields: Record<string, string>,
): Parameters<typeof runIntelligemsUrlTestReviewAction>[0] {
  const request = new Request(
    "https://analytics.example.com/admin/intelligems-url-tests",
    {
      method: "POST",
      headers: {
        Origin: "https://analytics.example.com",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams(fields),
    },
  );

  return {
    request,
    url: new URL(request.url),
    params: {},
    pattern: "/admin/intelligems-url-tests",
    context: new RouterContextProvider(),
  };
}

function dispositionRow(): Extract<
  Awaited<ReturnType<typeof overrideIntelligemsDispositionToDefault>>,
  { status: "success" }
>["disposition"] {
  return {
    id: "disposition-2",
    experienceId: "exp-1",
    disposition: "default",
    reason: "Approved after operator review.",
    actorKind: "user",
    actorClerkUserId: "user_ops",
    actorEmail: "ops@beautyco.example",
    createdAt: new Date("2026-07-29T19:00:00.000Z"),
  };
}

function marketerAuth(): Awaited<ReturnType<typeof getAuth>> {
  return authWithAccessScopes(["marketer"]);
}

function viewerAuth(): Awaited<ReturnType<typeof getAuth>> {
  return authWithAccessScopes(["viewer"]);
}

function authWithAccessScopes(
  accessScopes: string[],
): Awaited<ReturnType<typeof getAuth>> {
  return {
    actor: undefined,
    debug: () => ({}),
    factorVerificationAge: null,
    getToken: async () => null,
    has: () => false,
    isAuthenticated: true,
    orgId: "org_1",
    orgPermissions: undefined,
    orgRole: "org:member",
    orgSlug: "beautyco",
    sessionClaims: {
      __raw: "token",
      exp: 1,
      iat: 1,
      iss: "https://clerk.example.test",
      nbf: 1,
      accessScopes,
      sid: "sess_1",
      sub: "user_ops",
      v: 2,
    },
    sessionId: "sess_1",
    sessionStatus: null,
    tokenType: "session_token",
    userId: "user_ops",
  };
}
