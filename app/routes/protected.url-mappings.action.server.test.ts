/**
 * Mapping-intent dispatch, form validation and mutation-result mapping for
 * the URL mapping admin action, driven through `runUrlMappingAdminAction`
 * directly.
 *
 * `protected.url-mappings.test.ts` owns the route-module boundary for the
 * same action: origin protection, the `action` export, the unknown-intent
 * `not_found` reply, and the exception create path with its full field
 * mapping. Add an intent test here only when it does not need that route
 * wiring. The archive happy path is asserted in both files on purpose — the
 * copy here pins the DAO instance the handler forwards, which the route-level
 * test cannot see.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getAuth } from "@clerk/react-router/server";
import { RouterContextProvider } from "react-router";

import { actorFromAdminAuth } from "~/lib/admin/audit-actor.server";
import type {
  DestinationUrlMapping,
  DestinationUrlMappingSnapshot,
  MetaUrlMappingException,
} from "~/lib/db/db.types";
import {
  archiveMetaUrlMappingException,
  createMetaUrlMappingException,
  createMetaUrlMappingExceptionAdminDao,
} from "~/lib/url-mapping-exceptions/admin.server";
import type { MetaUrlMappingExceptionAdminDao } from "~/lib/url-mapping-exceptions/admin.types";
import {
  createDestinationUrlMapping,
  createDestinationUrlMappingAdminDao,
  disableDestinationUrlMapping,
  restoreDestinationUrlMapping,
  restoreDestinationUrlMappingStatus,
  updateDestinationUrlMapping,
} from "~/lib/url-mappings/admin.server";
import type { DestinationUrlMappingAdminDao } from "~/lib/url-mappings/admin.types";

import { runUrlMappingAdminAction } from "./protected.url-mappings.action.server";
import { URL_MAPPING_SCHEMA_WARNING } from "./protected.url-mappings.constants";

vi.mock("@clerk/react-router/server", () => ({
  clerkClient: vi.fn(),
  getAuth: vi.fn(),
}));

vi.mock("~/lib/db", () => ({
  db: {},
}));

vi.mock("~/lib/admin/audit-actor.server", () => ({
  actorFromAdminAuth: vi.fn(),
}));

vi.mock("~/lib/url-mappings/admin.server", () => ({
  createDestinationUrlMapping: vi.fn(),
  createDestinationUrlMappingAdminDao: vi.fn(),
  disableDestinationUrlMapping: vi.fn(),
  restoreDestinationUrlMapping: vi.fn(),
  restoreDestinationUrlMappingStatus: vi.fn(),
  updateDestinationUrlMapping: vi.fn(),
}));

vi.mock("~/lib/url-mapping-exceptions/admin.server", () => ({
  archiveMetaUrlMappingException: vi.fn(),
  createMetaUrlMappingException: vi.fn(),
  createMetaUrlMappingExceptionAdminDao: vi.fn(),
}));

/**
 * The action only forwards these DAOs to the mutation functions, which are
 * themselves mocked. Every method throws so a test that accidentally reaches
 * real data access fails loudly instead of silently passing.
 */
const MAPPING_DAO: DestinationUrlMappingAdminDao = {
  createMapping: unreachableDaoCall("createMapping"),
  updateMapping: unreachableDaoCall("updateMapping"),
  restoreMapping: unreachableDaoCall("restoreMapping"),
  setMappingStatus: unreachableDaoCall("setMappingStatus"),
  findMappingById: unreachableDaoCall("findMappingById"),
  findMappingByUrl: unreachableDaoCall("findMappingByUrl"),
  findSnapshotById: unreachableDaoCall("findSnapshotById"),
  hasBucket: unreachableDaoCall("hasBucket"),
  createSnapshot: unreachableDaoCall("createSnapshot"),
  cleanupSnapshots: unreachableDaoCall("cleanupSnapshots"),
};

const EXCEPTION_DAO: MetaUrlMappingExceptionAdminDao = {
  createException: unreachableDaoCall("createException"),
  archiveException: unreachableDaoCall("archiveException"),
  hasProduct: unreachableDaoCall("hasProduct"),
  findCanonicalAdGroupKeyProductSlugs: unreachableDaoCall(
    "findCanonicalAdGroupKeyProductSlugs",
  ),
};

const ACTOR = { clerkUserId: "user_ops", email: "ops@beautyco.example" };
const AUTH = marketerAuth();

const getAuthMock = vi.mocked(getAuth);
const actorFromAdminAuthMock = vi.mocked(actorFromAdminAuth);
const createMappingDaoMock = vi.mocked(createDestinationUrlMappingAdminDao);
const createExceptionDaoMock = vi.mocked(createMetaUrlMappingExceptionAdminDao);
const createMappingMock = vi.mocked(createDestinationUrlMapping);
const updateMappingMock = vi.mocked(updateDestinationUrlMapping);
const disableMappingMock = vi.mocked(disableDestinationUrlMapping);
const restoreStatusMock = vi.mocked(restoreDestinationUrlMappingStatus);
const restoreSnapshotMock = vi.mocked(restoreDestinationUrlMapping);
const createExceptionMock = vi.mocked(createMetaUrlMappingException);
const archiveExceptionMock = vi.mocked(archiveMetaUrlMappingException);

const COMPLETE_MAPPING_FIELDS = {
  destinationUrl: "https://www.amazon.com/dp/B0NECKCREAM",
  channelSlug: "meta",
  countryCode: "USA",
  productSlug: "neck_cream",
  label: "Meta USA Neck Cream",
};

const EXPECTED_DRAFT = {
  ...COMPLETE_MAPPING_FIELDS,
  notes: null,
};

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("VERCEL_ENV", "production");
  vi.resetAllMocks();
  getAuthMock.mockResolvedValue(AUTH);
  actorFromAdminAuthMock.mockResolvedValue(ACTOR);
  createMappingDaoMock.mockReturnValue(MAPPING_DAO);
  createExceptionDaoMock.mockReturnValue(EXCEPTION_DAO);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("runUrlMappingAdminAction authorization", () => {
  it("refuses to act without a resolvable Clerk actor", async () => {
    actorFromAdminAuthMock.mockResolvedValue(null);

    await expect(
      runUrlMappingAdminAction(actionArgs({ intent: "create" })),
    ).resolves.toEqual({
      status: "unauthorized",
      message: "A signed-in Clerk user is required.",
    });
    expect(createMappingMock).not.toHaveBeenCalled();
  });
});

describe("runUrlMappingAdminAction create intent", () => {
  it("creates a mapping from a complete form and reports the new id", async () => {
    createMappingMock.mockResolvedValue({
      status: "success",
      mapping: mappingRow(),
      snapshot: snapshotRow(),
    });
    const args = actionArgs({
      intent: "create",
      ...COMPLETE_MAPPING_FIELDS,
      notes: "  Launch mapping  ",
      reason: "New launch",
    });

    await expect(runUrlMappingAdminAction(args)).resolves.toEqual({
      status: "success",
      kind: "mapping",
      message: "Mapping created.",
      mappingId: "11111111-1111-1111-1111-111111111111",
    });
    // The actor resolved here lands in every audit column the mutation
    // writes, so the handler must hand the resolver its own request args and
    // the auth it just read — not a stale or reconstructed pair.
    expect(actorFromAdminAuthMock).toHaveBeenCalledWith(args, AUTH);
    expect(createMappingMock).toHaveBeenCalledWith(MAPPING_DAO, {
      ...EXPECTED_DRAFT,
      notes: "Launch mapping",
      actor: ACTOR,
      reason: "New launch",
    });
  });

  it("rejects an incomplete create form before touching the DAO", async () => {
    await expect(
      runUrlMappingAdminAction(
        actionArgs({
          intent: "create",
          destinationUrl: "https://www.amazon.com/dp/B0NECKCREAM",
          channelSlug: "meta",
        }),
      ),
    ).resolves.toEqual({
      status: "invalid",
      errors: ["The submitted form was incomplete."],
      draft: null,
    });
    expect(createMappingMock).not.toHaveBeenCalled();
  });

  it("returns the validation errors and echoes the draft back to the form", async () => {
    createMappingMock.mockResolvedValue({
      status: "invalid",
      errors: ["Destination URL must be an Amazon product URL."],
    });

    await expect(
      runUrlMappingAdminAction(
        actionArgs({ intent: "create", ...COMPLETE_MAPPING_FIELDS }),
      ),
    ).resolves.toEqual({
      status: "invalid",
      errors: ["Destination URL must be an Amazon product URL."],
      draft: EXPECTED_DRAFT,
    });
  });

  it("surfaces a duplicate normalized URL with the existing mapping id", async () => {
    createMappingMock.mockResolvedValue({
      status: "duplicate",
      existing: mappingRow({ id: "22222222-2222-2222-2222-222222222222" }),
    });

    await expect(
      runUrlMappingAdminAction(
        actionArgs({ intent: "create", ...COMPLETE_MAPPING_FIELDS }),
      ),
    ).resolves.toEqual({
      status: "duplicate",
      message: "Another mapping already uses that normalized URL.",
      existingId: "22222222-2222-2222-2222-222222222222",
    });
  });
});

describe("runUrlMappingAdminAction update intent", () => {
  it("updates a mapping at the submitted version", async () => {
    updateMappingMock.mockResolvedValue({
      status: "success",
      mapping: mappingRow({ version: 3 }),
      snapshot: snapshotRow(),
    });

    await expect(
      runUrlMappingAdminAction(
        actionArgs({
          intent: "update",
          id: "11111111-1111-1111-1111-111111111111",
          version: "2",
          ...COMPLETE_MAPPING_FIELDS,
        }),
      ),
    ).resolves.toEqual({
      status: "success",
      kind: "mapping",
      message: "Mapping updated.",
      mappingId: "11111111-1111-1111-1111-111111111111",
    });
    expect(updateMappingMock).toHaveBeenCalledWith(MAPPING_DAO, {
      id: "11111111-1111-1111-1111-111111111111",
      version: 2,
      ...EXPECTED_DRAFT,
      actor: ACTOR,
      reason: null,
    });
  });

  it("rejects an update whose version is not an integer", async () => {
    await expect(
      runUrlMappingAdminAction(
        actionArgs({
          intent: "update",
          id: "11111111-1111-1111-1111-111111111111",
          version: "latest",
          ...COMPLETE_MAPPING_FIELDS,
        }),
      ),
    ).resolves.toEqual({
      status: "invalid",
      errors: ["The submitted form was incomplete."],
      draft: null,
    });
    expect(updateMappingMock).not.toHaveBeenCalled();
  });

  it("reports an optimistic-concurrency conflict with the latest row", async () => {
    const latest = mappingRow({ version: 5 });
    updateMappingMock.mockResolvedValue({
      status: "conflict",
      conflict: { attempted: EXPECTED_DRAFT, latest },
    });

    await expect(
      runUrlMappingAdminAction(
        actionArgs({
          intent: "update",
          id: "11111111-1111-1111-1111-111111111111",
          version: "2",
          ...COMPLETE_MAPPING_FIELDS,
        }),
      ),
    ).resolves.toEqual({
      status: "conflict",
      message: "This mapping changed before your update could be saved.",
      conflict: { attempted: EXPECTED_DRAFT, latest },
    });
  });
});

describe("runUrlMappingAdminAction status intents", () => {
  it("disables a mapping and reports the disable message", async () => {
    disableMappingMock.mockResolvedValue({
      status: "success",
      mapping: mappingRow({ status: "disabled" }),
      snapshot: snapshotRow({ operation: "disable" }),
    });

    await expect(
      runUrlMappingAdminAction(
        actionArgs({
          intent: "disable",
          id: "11111111-1111-1111-1111-111111111111",
          version: "2",
          reason: "Campaign ended",
        }),
      ),
    ).resolves.toEqual({
      status: "success",
      kind: "mapping",
      message: "Mapping disabled.",
      mappingId: "11111111-1111-1111-1111-111111111111",
    });
    expect(disableMappingMock).toHaveBeenCalledWith(MAPPING_DAO, {
      id: "11111111-1111-1111-1111-111111111111",
      version: 2,
      actor: ACTOR,
      reason: "Campaign ended",
    });
    expect(restoreStatusMock).not.toHaveBeenCalled();
  });

  it("restores a mapping status through the restore mutation", async () => {
    restoreStatusMock.mockResolvedValue({
      status: "success",
      mapping: mappingRow({ status: "active" }),
      snapshot: snapshotRow({ operation: "restore" }),
    });

    await expect(
      runUrlMappingAdminAction(
        actionArgs({
          intent: "restore-status",
          id: "11111111-1111-1111-1111-111111111111",
          version: "2",
        }),
      ),
    ).resolves.toEqual({
      status: "success",
      kind: "mapping",
      message: "Mapping restored.",
      mappingId: "11111111-1111-1111-1111-111111111111",
    });
    expect(restoreStatusMock).toHaveBeenCalledWith(MAPPING_DAO, {
      id: "11111111-1111-1111-1111-111111111111",
      version: 2,
      actor: ACTOR,
      reason: null,
    });
    expect(disableMappingMock).not.toHaveBeenCalled();
  });

  it("rejects a status change with no mapping id", async () => {
    await expect(
      runUrlMappingAdminAction(actionArgs({ intent: "disable", version: "2" })),
    ).resolves.toEqual({
      status: "invalid",
      errors: ["The submitted form was incomplete."],
      draft: null,
    });
    expect(disableMappingMock).not.toHaveBeenCalled();
  });

  it("reports a missing mapping as not found", async () => {
    disableMappingMock.mockResolvedValue({ status: "not_found" });

    await expect(
      runUrlMappingAdminAction(
        actionArgs({
          intent: "disable",
          id: "11111111-1111-1111-1111-111111111111",
          version: "2",
        }),
      ),
    ).resolves.toEqual({
      status: "not_found",
      message: "The mapping or snapshot was not found.",
    });
  });
});

describe("runUrlMappingAdminAction restore-snapshot intent", () => {
  it("restores the named snapshot", async () => {
    restoreSnapshotMock.mockResolvedValue({
      status: "success",
      mapping: mappingRow({ version: 4 }),
      snapshot: snapshotRow({ operation: "restore" }),
    });

    await expect(
      runUrlMappingAdminAction(
        actionArgs({
          intent: "restore-snapshot",
          id: "11111111-1111-1111-1111-111111111111",
          version: "3",
          snapshotId: "44444444-4444-4444-4444-444444444444",
          reason: "Reverting a bad edit",
        }),
      ),
    ).resolves.toEqual({
      status: "success",
      kind: "mapping",
      message: "Snapshot restored.",
      mappingId: "11111111-1111-1111-1111-111111111111",
    });
    expect(restoreSnapshotMock).toHaveBeenCalledWith(MAPPING_DAO, {
      id: "11111111-1111-1111-1111-111111111111",
      version: 3,
      snapshotId: "44444444-4444-4444-4444-444444444444",
      actor: ACTOR,
      reason: "Reverting a bad edit",
    });
  });

  it("rejects a snapshot restore with no snapshot id", async () => {
    await expect(
      runUrlMappingAdminAction(
        actionArgs({
          intent: "restore-snapshot",
          id: "11111111-1111-1111-1111-111111111111",
          version: "3",
        }),
      ),
    ).resolves.toEqual({
      status: "invalid",
      errors: ["The submitted form was incomplete."],
      draft: null,
    });
    expect(restoreSnapshotMock).not.toHaveBeenCalled();
  });
});

describe("runUrlMappingAdminAction exception intents", () => {
  it("rejects an exception whose resolution type is not a known value", async () => {
    await expect(
      runUrlMappingAdminAction(
        actionArgs({
          intent: "create-exception",
          resolutionType: "ignore",
          startsOn: "2026-06-01",
          endsOn: "2026-06-10",
          reason: "Intentional reuse",
        }),
      ),
    ).resolves.toEqual({
      status: "invalid",
      errors: ["The submitted form was incomplete."],
      draft: null,
    });
    expect(createExceptionMock).not.toHaveBeenCalled();
  });

  it("rejects an exception with no reason", async () => {
    await expect(
      runUrlMappingAdminAction(
        actionArgs({
          intent: "create-exception",
          resolutionType: "override",
          startsOn: "2026-06-01",
          endsOn: "2026-06-10",
        }),
      ),
    ).resolves.toEqual({
      status: "invalid",
      errors: ["The submitted form was incomplete."],
      draft: null,
    });
    expect(createExceptionMock).not.toHaveBeenCalled();
  });

  it("returns exception validation errors with no mapping draft to restore", async () => {
    createExceptionMock.mockResolvedValue({
      status: "invalid",
      errors: ["An exception must end on or after it starts."],
      draft: null,
    });

    await expect(
      runUrlMappingAdminAction(
        actionArgs({
          intent: "create-exception",
          resolutionType: "exclude",
          startsOn: "2026-06-10",
          endsOn: "2026-06-01",
          reason: "Intentional reuse",
        }),
      ),
    ).resolves.toEqual({
      status: "invalid",
      errors: ["An exception must end on or after it starts."],
      draft: null,
    });
  });

  it("rejects an archive request with no exception id", async () => {
    await expect(
      runUrlMappingAdminAction(actionArgs({ intent: "archive-exception" })),
    ).resolves.toEqual({
      status: "invalid",
      errors: ["The submitted form was incomplete."],
      draft: null,
    });
    expect(archiveExceptionMock).not.toHaveBeenCalled();
  });

  it("reports a missing exception as not found", async () => {
    archiveExceptionMock.mockResolvedValue({ status: "not_found" });

    await expect(
      runUrlMappingAdminAction(
        actionArgs({
          intent: "archive-exception",
          exceptionId: "33333333-3333-3333-3333-333333333333",
        }),
      ),
    ).resolves.toEqual({
      status: "not_found",
      message: "The exception was not found.",
    });
  });

  it("archives an active exception", async () => {
    archiveExceptionMock.mockResolvedValue({
      status: "success",
      exception: exceptionRow({ status: "archived" }),
    });

    await expect(
      runUrlMappingAdminAction(
        actionArgs({
          intent: "archive-exception",
          exceptionId: "33333333-3333-3333-3333-333333333333",
        }),
      ),
    ).resolves.toEqual({
      status: "success",
      kind: "exception",
      message: "Exception archived.",
      exceptionId: "33333333-3333-3333-3333-333333333333",
    });
    expect(archiveExceptionMock).toHaveBeenCalledWith(EXCEPTION_DAO, {
      id: "33333333-3333-3333-3333-333333333333",
      actor: ACTOR,
    });
  });
});

describe("runUrlMappingAdminAction error handling", () => {
  it("degrades to the schema warning when the tables are not migrated yet", async () => {
    createMappingMock.mockRejectedValue(
      new Error('relation "destination_url_mapping_snapshots" does not exist'),
    );

    await expect(
      runUrlMappingAdminAction(
        actionArgs({ intent: "create", ...COMPLETE_MAPPING_FIELDS }),
      ),
    ).resolves.toEqual({
      status: "invalid",
      errors: [URL_MAPPING_SCHEMA_WARNING],
      draft: null,
    });
  });

  it("rethrows failures that are not schema readiness errors", async () => {
    createMappingMock.mockRejectedValue(new Error("connection terminated"));

    await expect(
      runUrlMappingAdminAction(
        actionArgs({ intent: "create", ...COMPLETE_MAPPING_FIELDS }),
      ),
    ).rejects.toThrow("connection terminated");
  });
});

function unreachableDaoCall(name: string): () => never {
  return () => {
    throw new Error(`${name} should not be called by action tests`);
  };
}

function actionArgs(
  fields: Record<string, string>,
): Parameters<typeof runUrlMappingAdminAction>[0] {
  const request = new Request(
    "https://analytics.example.com/protected/url-mappings",
    {
      method: "POST",
      headers: { Origin: "https://analytics.example.com" },
    },
  );
  vi.spyOn(request, "formData").mockImplementation(async () => {
    const formData = new FormData();
    for (const [key, value] of Object.entries(fields)) {
      formData.set(key, value);
    }
    return formData;
  });

  return {
    request,
    url: new URL(request.url),
    params: {},
    pattern: "/protected/url-mappings",
    context: new RouterContextProvider(),
  };
}

function marketerAuth(): Awaited<ReturnType<typeof getAuth>> {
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
      accessScopes: ["marketer"],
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

function mappingRow(
  overrides: Partial<DestinationUrlMapping> = {},
): DestinationUrlMapping {
  return {
    id: "11111111-1111-1111-1111-111111111111",
    destinationUrl: "https://www.amazon.com/dp/B0NECKCREAM",
    channelSlug: "meta",
    countryCode: "USA",
    productSlug: "neck_cream",
    label: "Meta USA Neck Cream",
    notes: null,
    status: "active",
    version: 1,
    createdAt: new Date("2026-05-01T12:00:00Z"),
    updatedAt: new Date("2026-05-01T12:00:00Z"),
    createdByClerkUserId: "user_ops",
    updatedByClerkUserId: "user_ops",
    createdByEmail: "ops@beautyco.example",
    updatedByEmail: "ops@beautyco.example",
    ...overrides,
  };
}

function snapshotRow(
  overrides: Partial<DestinationUrlMappingSnapshot> = {},
): DestinationUrlMappingSnapshot {
  return {
    id: "44444444-4444-4444-4444-444444444444",
    mappingId: "11111111-1111-1111-1111-111111111111",
    mappingVersion: 1,
    operation: "create",
    snapshot: mappingRow(),
    actorClerkUserId: "user_ops",
    actorEmail: "ops@beautyco.example",
    reason: null,
    createdAt: new Date("2026-05-01T12:00:00Z"),
    ...overrides,
  };
}

function exceptionRow(
  overrides: Partial<MetaUrlMappingException> = {},
): MetaUrlMappingException {
  return {
    id: "33333333-3333-3333-3333-333333333333",
    status: "active",
    resolutionType: "reviewed",
    normalizedDestinationUrl: "https://amazon.beautyco.example/nc10",
    campaignName: "BELLYCREAM_META_USA_20260601",
    adSetName: "TOF English",
    adId: "ad_1",
    startsOn: "2026-06-01",
    endsOn: "2026-06-10",
    overrideProductSlug: null,
    overrideCanonicalAdGroupKey: null,
    reason: "Intentional nc10 reuse.",
    createdByClerkUserId: "user_ops",
    createdByEmail: "ops@beautyco.example",
    createdAt: new Date("2026-06-11T12:00:00Z"),
    updatedByClerkUserId: "user_ops",
    updatedByEmail: "ops@beautyco.example",
    updatedAt: new Date("2026-06-11T12:00:00Z"),
    archivedByClerkUserId: null,
    archivedByEmail: null,
    archivedAt: null,
    ...overrides,
  };
}
