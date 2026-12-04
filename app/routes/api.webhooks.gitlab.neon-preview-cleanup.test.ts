import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deleteNeonPreviewBranch } from "~/lib/neon/preview-branch-cleanup.server";
import type { GitLabNeonPreviewCleanupResponse } from "./api.webhooks.gitlab.neon-preview-cleanup.types";
import { action } from "./api.webhooks.gitlab.neon-preview-cleanup";

vi.mock("~/lib/neon/preview-branch-cleanup.server", () => ({
  deleteNeonPreviewBranch: vi.fn(),
}));

const deleteMock = vi.mocked(deleteNeonPreviewBranch);
const VALID_SECRET = "gitlab-webhook-secret";
const SIGNING_KEY = "0123456789abcdef0123456789abcdef";
const VALID_SIGNING_TOKEN = `whsec_${Buffer.from(SIGNING_KEY).toString("base64")}`;

const ORIGINAL_ENV = {
  GITLAB_NEON_CLEANUP_SIGNING_TOKEN:
    process.env["GITLAB_NEON_CLEANUP_SIGNING_TOKEN"],
  GITLAB_NEON_CLEANUP_WEBHOOK_SECRET:
    process.env["GITLAB_NEON_CLEANUP_WEBHOOK_SECRET"],
  NEON_API_KEY: process.env["NEON_API_KEY"],
  NEON_PROJECT_ID: process.env["NEON_PROJECT_ID"],
};

function makeSecretTokenRequest(
  payload: unknown,
  token = VALID_SECRET,
): { request: Request } {
  return makeRequest({
    payload,
    headers: { "x-gitlab-token": token },
  });
}

function makeSignedRequest({
  payload,
  signingToken = VALID_SIGNING_TOKEN,
  timestamp = currentTimestamp(),
  signatureOverride,
}: {
  payload: unknown;
  signingToken?: string;
  timestamp?: string;
  signatureOverride?: string;
}): { request: Request } {
  const body = JSON.stringify(payload);
  const messageId = "webhook-message-id";
  const signature =
    signatureOverride ??
    createSignature({ body, messageId, timestamp, signingToken });

  return makeRequest({
    payload,
    body,
    headers: {
      "webhook-id": messageId,
      "webhook-timestamp": timestamp,
      "webhook-signature": signature,
    },
  });
}

function makeRequest({
  payload,
  body = JSON.stringify(payload),
  headers,
}: {
  payload: unknown;
  body?: string;
  headers: Record<string, string>;
}): { request: Request } {
  return {
    request: new Request(
      "https://example.invalid/api/webhooks/gitlab/neon-preview-cleanup",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...headers,
        },
        body,
      },
    ),
  };
}

function createSignature({
  body,
  messageId,
  timestamp,
  signingToken,
}: {
  body: string;
  messageId: string;
  timestamp: string;
  signingToken: string;
}): string {
  const rawKey = Buffer.from(signingToken.slice("whsec_".length), "base64");
  const message = `${messageId}.${timestamp}.${body}`;
  const digest = createHmac("sha256", rawKey).update(message).digest("base64");
  return `v1,${digest}`;
}

function currentTimestamp(): string {
  return String(Math.floor(Date.now() / 1000));
}

function staleTimestamp(): string {
  return String(Math.floor(Date.now() / 1000) - 10 * 60);
}

function mergeRequestPayload(overrides: Record<string, unknown> = {}): unknown {
  return {
    object_kind: "merge_request",
    object_attributes: {
      action: "merge",
      state: "merged",
      source_branch: "fix/admin-csrf-origin-check",
      target_branch: "main",
      merged_at: "2026-06-04T12:00:00Z",
      ...overrides,
    },
  };
}

async function readBody(
  response: Response,
): Promise<GitLabNeonPreviewCleanupResponse> {
  const json: unknown = await response.json();
  if (!isCleanupResponse(json)) {
    throw new Error(`unexpected response body: ${JSON.stringify(json)}`);
  }
  return json;
}

function isCleanupResponse(
  value: unknown,
): value is GitLabNeonPreviewCleanupResponse {
  if (typeof value !== "object" || value === null) return false;
  if (!("ok" in value)) return false;
  const ok: unknown = value.ok;
  return ok === true || ok === false;
}

describe("api.webhooks.gitlab.neon-preview-cleanup action", () => {
  beforeEach(() => {
    deleteMock.mockReset();
    process.env["GITLAB_NEON_CLEANUP_SIGNING_TOKEN"] = VALID_SIGNING_TOKEN;
    process.env["GITLAB_NEON_CLEANUP_WEBHOOK_SECRET"] = VALID_SECRET;
    process.env["NEON_API_KEY"] = "neon-api-key";
    process.env["NEON_PROJECT_ID"] = "neon-project-id";
  });

  afterEach(() => {
    restoreEnv("GITLAB_NEON_CLEANUP_SIGNING_TOKEN");
    restoreEnv("GITLAB_NEON_CLEANUP_WEBHOOK_SECRET");
    restoreEnv("NEON_API_KEY");
    restoreEnv("NEON_PROJECT_ID");
  });

  it("deletes the Vercel preview branch when a signed merge request is merged into main", async () => {
    deleteMock.mockResolvedValueOnce({
      status: "deleted",
      branchName: "preview/fix/admin-csrf-origin-check",
      branchId: "br-preview",
    });

    const response = await action(
      makeSignedRequest({ payload: mergeRequestPayload() }),
    );

    expect(response.status).toBe(200);
    const body = await readBody(response);
    expect(body).toEqual({
      ok: true,
      status: "deleted",
      branchName: "preview/fix/admin-csrf-origin-check",
      sourceBranch: "fix/admin-csrf-origin-check",
      targetBranch: "main",
    });
    expect(deleteMock).toHaveBeenCalledWith({
      apiKey: "neon-api-key",
      projectId: "neon-project-id",
      branchName: "preview/fix/admin-csrf-origin-check",
    });
  });

  it("falls back to the legacy GitLab secret token when no signature is present", async () => {
    deleteMock.mockResolvedValueOnce({
      status: "deleted",
      branchName: "preview/fix/admin-csrf-origin-check",
      branchId: "br-preview",
    });

    const response = await action(
      makeSecretTokenRequest(mergeRequestPayload()),
    );

    expect(response.status).toBe(200);
    expect(deleteMock).toHaveBeenCalledTimes(1);
  });

  it("returns not_found when Neon has already removed the preview branch", async () => {
    deleteMock.mockResolvedValueOnce({
      status: "not_found",
      branchName: "preview/fix/admin-csrf-origin-check",
    });

    const response = await action(
      makeSignedRequest({ payload: mergeRequestPayload() }),
    );

    expect(response.status).toBe(200);
    const body = await readBody(response);
    expect(body).toEqual({
      ok: true,
      status: "not_found",
      branchName: "preview/fix/admin-csrf-origin-check",
      sourceBranch: "fix/admin-csrf-origin-check",
      targetBranch: "main",
    });
  });

  it("ignores merge request events that are not targeting main", async () => {
    const response = await action(
      makeSignedRequest({
        payload: mergeRequestPayload({ target_branch: "dev" }),
      }),
    );

    expect(response.status).toBe(200);
    const body = await readBody(response);
    expect(body).toEqual({
      ok: true,
      status: "ignored",
      reason: "merge request target is not main",
    });
    expect(deleteMock).not.toHaveBeenCalled();
  });

  it("ignores merge request events that are not merged", async () => {
    const response = await action(
      makeSignedRequest({
        payload: mergeRequestPayload({
          action: "close",
          state: "closed",
          merged_at: null,
        }),
      }),
    );

    expect(response.status).toBe(200);
    const body = await readBody(response);
    expect(body).toEqual({
      ok: true,
      status: "ignored",
      reason: "merge request is not merged",
    });
    expect(deleteMock).not.toHaveBeenCalled();
  });

  it("fails closed when signed webhook auth is not configured", async () => {
    delete process.env["GITLAB_NEON_CLEANUP_SIGNING_TOKEN"];

    const response = await action(
      makeSignedRequest({ payload: mergeRequestPayload() }),
    );

    expect(response.status).toBe(401);
    const body = await readBody(response);
    expect(body).toEqual({
      ok: false,
      error: "webhook auth not configured",
    });
    expect(deleteMock).not.toHaveBeenCalled();
  });

  it("fails closed when fallback webhook auth is not configured", async () => {
    delete process.env["GITLAB_NEON_CLEANUP_WEBHOOK_SECRET"];

    const response = await action(
      makeSecretTokenRequest(mergeRequestPayload()),
    );

    expect(response.status).toBe(401);
    const body = await readBody(response);
    expect(body).toEqual({
      ok: false,
      error: "webhook auth not configured",
    });
    expect(deleteMock).not.toHaveBeenCalled();
  });

  it("returns 401 when the legacy GitLab webhook token is wrong", async () => {
    const response = await action(
      makeSecretTokenRequest(mergeRequestPayload(), "wrong"),
    );

    expect(response.status).toBe(401);
    const body = await readBody(response);
    expect(body).toEqual({ ok: false, error: "unauthorized" });
    expect(deleteMock).not.toHaveBeenCalled();
  });

  it("returns 401 when the signature is wrong", async () => {
    const response = await action(
      makeSignedRequest({
        payload: mergeRequestPayload(),
        signatureOverride: "v1,wrong",
      }),
    );

    expect(response.status).toBe(401);
    const body = await readBody(response);
    expect(body).toEqual({ ok: false, error: "unauthorized" });
    expect(deleteMock).not.toHaveBeenCalled();
  });

  it("returns 401 when the signature timestamp is stale", async () => {
    const response = await action(
      makeSignedRequest({
        payload: mergeRequestPayload(),
        timestamp: staleTimestamp(),
      }),
    );

    expect(response.status).toBe(401);
    const body = await readBody(response);
    expect(body).toEqual({ ok: false, error: "unauthorized" });
    expect(deleteMock).not.toHaveBeenCalled();
  });

  it("returns a generic 500 when Neon deletion fails", async () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    deleteMock.mockRejectedValueOnce(new Error("Neon token rejected"));

    const response = await action(
      makeSignedRequest({ payload: mergeRequestPayload() }),
    );

    expect(response.status).toBe(500);
    const body = await readBody(response);
    expect(body).toEqual({
      ok: false,
      error: "neon preview cleanup failed",
    });
    consoleErrorSpy.mockRestore();
  });
});

function restoreEnv(key: keyof typeof ORIGINAL_ENV): void {
  const originalValue = ORIGINAL_ENV[key];
  if (originalValue === undefined) {
    delete process.env[key];
    return;
  }

  process.env[key] = originalValue;
}
