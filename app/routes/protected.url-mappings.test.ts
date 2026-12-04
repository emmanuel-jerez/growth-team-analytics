import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MockInstance } from "vitest";

import { getAuth } from "@clerk/react-router/server";
import { RouterContextProvider } from "react-router";

import { actorFromAdminAuth } from "~/lib/admin/audit-actor.server";
import type {
  DestinationUrlMapping,
  MetaUrlMappingException,
} from "~/lib/db/db.types";
import {
  archiveMetaUrlMappingException,
  createMetaUrlMappingException,
} from "~/lib/url-mapping-exceptions/admin.server";

import {
  action,
  validateUrlMappingMutationOrigin,
} from "./protected.url-mappings";
import {
  findSelectedMapping,
  includeSelectedMappingRow,
} from "./protected.url-mappings.loader.server";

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

vi.mock("~/lib/url-mapping-exceptions/admin.server", () => ({
  archiveMetaUrlMappingException: vi.fn(),
  createMetaUrlMappingException: vi.fn(),
  createMetaUrlMappingExceptionAdminDao: vi.fn(() => ({})),
}));

const getAuthMock = vi.mocked(getAuth);
const actorFromAdminAuthMock = vi.mocked(actorFromAdminAuth);
const createMetaUrlMappingExceptionMock = vi.mocked(
  createMetaUrlMappingException,
);
const archiveMetaUrlMappingExceptionMock = vi.mocked(
  archiveMetaUrlMappingException,
);

beforeEach(() => {
  getAuthMock.mockReset();
  actorFromAdminAuthMock.mockReset();
  createMetaUrlMappingExceptionMock.mockReset();
  archiveMetaUrlMappingExceptionMock.mockReset();
});

describe("validateUrlMappingMutationOrigin", () => {
  it("accepts unsafe requests with a same-origin Origin header", () => {
    const request = new Request("https://analytics.example.com/admin", {
      method: "POST",
      headers: { Origin: "https://analytics.example.com" },
    });

    expect(validateUrlMappingMutationOrigin(request)).toBeNull();
  });

  it("falls back to a same-origin Referer when Origin is omitted", () => {
    const request = new Request("https://analytics.example.com/admin", {
      method: "POST",
      headers: {
        Referer: "https://analytics.example.com/protected/url-mappings",
      },
    });

    expect(validateUrlMappingMutationOrigin(request)).toBeNull();
  });

  it("rejects unsafe requests from cross-origin pages", () => {
    const request = new Request("https://analytics.example.com/admin", {
      method: "POST",
      headers: { Origin: "https://evil.example" },
    });

    expect(validateUrlMappingMutationOrigin(request)).toEqual({
      status: "unauthorized",
      message: "Request origin could not be verified.",
    });
  });
});

describe("URL mapping action origin protection", () => {
  it("rejects cross-origin posts before reading form data or auth", async () => {
    const { request, formData } = stubActionRequest({
      origin: "https://evil.example",
    });

    await expect(action(actionArgs(request))).resolves.toEqual({
      status: "unauthorized",
      message: "Request origin could not be verified.",
    });
    expect(formData).not.toHaveBeenCalled();
    expect(getAuthMock).not.toHaveBeenCalled();
  });

  it("rejects posts missing Origin and Referer before reading form data or auth", async () => {
    const { request, formData } = stubActionRequest({});

    await expect(action(actionArgs(request))).resolves.toEqual({
      status: "unauthorized",
      message: "Request origin could not be verified.",
    });
    expect(formData).not.toHaveBeenCalled();
    expect(getAuthMock).not.toHaveBeenCalled();
  });

  it("keeps same-origin posts subject to the existing mutation authorization", async () => {
    getAuthMock.mockResolvedValue(signedOutAuth());
    const { request, formData } = stubActionRequest({
      origin: "https://analytics.example.com",
    });

    await expect(action(actionArgs(request))).resolves.toEqual({
      status: "unauthorized",
      message: "Your account cannot change URL mappings.",
    });
    expect(formData).not.toHaveBeenCalled();
    expect(getAuthMock).toHaveBeenCalledTimes(1);
  });

  it("allows Clerk marketer access scopes through to form handling", async () => {
    getAuthMock.mockResolvedValue(signedInAuthWithAccessScopes(["marketer"]));
    actorFromAdminAuthMock.mockResolvedValue({
      clerkUserId: "user_1",
      email: "marketer@example.com",
    });
    const submittedFormData = new FormData();
    submittedFormData.set("intent", "unknown");
    const { request, formData } = stubActionRequest({
      origin: "https://analytics.example.com",
      submittedFormData,
    });

    await expect(action(actionArgs(request))).resolves.toEqual({
      status: "not_found",
      message: "Unknown URL mapping action.",
    });
    expect(formData).toHaveBeenCalledTimes(1);
    expect(actorFromAdminAuthMock).toHaveBeenCalledTimes(1);
  });

  it("creates exceptions from protected form posts", async () => {
    getAuthMock.mockResolvedValue(signedInAuthWithAccessScopes(["marketer"]));
    actorFromAdminAuthMock.mockResolvedValue({
      clerkUserId: "user_1",
      email: "marketer@example.com",
    });
    createMetaUrlMappingExceptionMock.mockResolvedValue({
      status: "success",
      exception: exceptionRow(),
    });
    const submittedFormData = new FormData();
    submittedFormData.set("intent", "create-exception");
    submittedFormData.set("resolutionType", "reviewed");
    submittedFormData.set(
      "normalizedDestinationUrl",
      "https://amazon.beautyco.example/nc10?utm_source=meta",
    );
    submittedFormData.set("campaignName", "BELLYCREAM_META_USA_20260601");
    submittedFormData.set("adSetName", "TOF English");
    submittedFormData.set("adId", "ad_1");
    submittedFormData.set("startsOn", "2026-06-01");
    submittedFormData.set("endsOn", "2026-06-10");
    submittedFormData.set("reason", "Intentional nc10 reuse.");
    const { request } = stubActionRequest({
      origin: "https://analytics.example.com",
      submittedFormData,
    });

    await expect(action(actionArgs(request))).resolves.toEqual({
      status: "success",
      kind: "exception",
      message: "Exception saved.",
      exceptionId: "33333333-3333-3333-3333-333333333333",
    });
    expect(createMetaUrlMappingExceptionMock).toHaveBeenCalledWith(
      {},
      {
        actor: {
          clerkUserId: "user_1",
          email: "marketer@example.com",
        },
        resolutionType: "reviewed",
        normalizedDestinationUrl:
          "https://amazon.beautyco.example/nc10?utm_source=meta",
        campaignName: "BELLYCREAM_META_USA_20260601",
        adSetName: "TOF English",
        adId: "ad_1",
        startsOn: "2026-06-01",
        endsOn: "2026-06-10",
        overrideProductSlug: null,
        overrideCanonicalAdGroupKey: null,
        reason: "Intentional nc10 reuse.",
      },
    );
  });

  it("archives exceptions from protected form posts", async () => {
    getAuthMock.mockResolvedValue(signedInAuthWithAccessScopes(["marketer"]));
    actorFromAdminAuthMock.mockResolvedValue({
      clerkUserId: "user_1",
      email: "marketer@example.com",
    });
    archiveMetaUrlMappingExceptionMock.mockResolvedValue({
      status: "success",
      exception: exceptionRow({ status: "archived" }),
    });
    const submittedFormData = new FormData();
    submittedFormData.set("intent", "archive-exception");
    submittedFormData.set(
      "exceptionId",
      "33333333-3333-3333-3333-333333333333",
    );
    const { request } = stubActionRequest({
      origin: "https://analytics.example.com",
      submittedFormData,
    });

    await expect(action(actionArgs(request))).resolves.toEqual({
      status: "success",
      kind: "exception",
      message: "Exception archived.",
      exceptionId: "33333333-3333-3333-3333-333333333333",
    });
    expect(archiveMetaUrlMappingExceptionMock).toHaveBeenCalledWith(
      {},
      {
        id: "33333333-3333-3333-3333-333333333333",
        actor: {
          clerkUserId: "user_1",
          email: "marketer@example.com",
        },
      },
    );
  });
});

describe("URL mapping selected row resolution", () => {
  it("does not fall back to the first row when an explicit selected id is absent", () => {
    const firstMapping = mappingRow({ id: "mapping-1" });

    expect(findSelectedMapping([firstMapping], "missing-mapping")).toBeNull();
  });

  it("prepends a directly loaded selected mapping outside the filtered page", () => {
    const listedMapping = mappingRow({ id: "mapping-1" });
    const directMapping = mappingRow({ id: "mapping-2" });

    expect(includeSelectedMappingRow([listedMapping], directMapping)).toEqual([
      directMapping,
      listedMapping,
    ]);
  });
});

function stubActionRequest({
  submittedFormData,
  origin,
  referer,
}: {
  submittedFormData?: FormData;
  origin?: string;
  referer?: string;
}): {
  request: Request;
  formData: MockInstance<() => Promise<FormData>>;
} {
  const headers = new Headers();
  if (origin !== undefined) headers.set("Origin", origin);
  if (referer !== undefined) headers.set("Referer", referer);

  const request = new Request(
    "https://analytics.example.com/protected/url-mappings",
    {
      method: "POST",
      headers,
    },
  );
  const formData = vi
    .spyOn(request, "formData")
    .mockImplementation(async () => {
      if (submittedFormData !== undefined) return submittedFormData;
      throw new Error("formData should not be read");
    });

  return { request, formData };
}

function actionArgs(request: Request): Parameters<typeof action>[0] {
  return {
    request,
    url: new URL(request.url),
    params: {},
    pattern: "/protected/url-mappings",
    context: new RouterContextProvider(),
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

function signedInAuthWithAccessScopes(
  accessScopes: ReadonlyArray<"admin" | "marketer">,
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
      accessScopes: [...accessScopes],
      sid: "sess_1",
      sub: "user_1",
      v: 2,
    },
    sessionId: "sess_1",
    sessionStatus: null,
    tokenType: "session_token",
    userId: "user_1",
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
    createdByClerkUserId: "user_1",
    createdByEmail: "marketer@example.com",
    createdAt: new Date("2026-06-11T12:00:00Z"),
    updatedByClerkUserId: "user_1",
    updatedByEmail: "marketer@example.com",
    updatedAt: new Date("2026-06-11T12:00:00Z"),
    archivedByClerkUserId: null,
    archivedByEmail: null,
    archivedAt: null,
    ...overrides,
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
    createdByClerkUserId: "user_create",
    updatedByClerkUserId: "user_update",
    createdByEmail: "creator@example.com",
    updatedByEmail: "ops@example.com",
    ...overrides,
  };
}
