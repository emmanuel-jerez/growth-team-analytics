/**
 * GitLab merge-request webhook for cleaning up Neon branches created by the
 * Neon Vercel integration. When an MR is merged into `main`, Vercel's
 * integration leaves `preview/<source_branch>` around until its last preview
 * deployment is deleted. This route deletes that matching Neon branch as soon
 * as GitLab reports the merge.
 *
 * Configure as a GitLab project webhook for Merge request events:
 * `/api/webhooks/gitlab/neon-preview-cleanup`
 *
 * Auth: prefer GitLab's signing token (`webhook-signature`) with
 * `GITLAB_NEON_CLEANUP_SIGNING_TOKEN`. During migration, falls back to
 * `X-Gitlab-Token: ${GITLAB_NEON_CLEANUP_WEBHOOK_SECRET}` when no signature
 * is present.
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

import { deleteNeonPreviewBranch } from "~/lib/neon/preview-branch-cleanup.server";
import type { GitLabNeonPreviewCleanupResponse } from "./api.webhooks.gitlab.neon-preview-cleanup.types";

const PUBLIC_FAILURE_ERROR = "neon preview cleanup failed";
const TARGET_BRANCH = "main";
const SIGNING_TOKEN_PREFIX = "whsec_";
const MAX_WEBHOOK_AGE_SECONDS = 5 * 60;

const gitLabMergeRequestPayloadSchema = z
  .object({
    object_kind: z.string().optional(),
    event_type: z.string().optional(),
    object_attributes: z
      .object({
        action: z.string().optional(),
        merged_at: z.string().nullable().optional(),
        source_branch: z.string().min(1).optional(),
        state: z.string().optional(),
        target_branch: z.string().min(1).optional(),
      })
      .passthrough(),
  })
  .passthrough();

interface MergeRequestCleanupEvent {
  sourceBranch: string;
  targetBranch: string;
}

export async function action({
  request,
}: {
  request: Request;
}): Promise<Response> {
  const bodyText = await readBodyText(request);
  if (bodyText.status === "invalid") {
    return jsonResponse({ ok: false, error: "invalid webhook payload" }, 400);
  }

  const authResult = authenticateRequest(request, bodyText.value);
  if (authResult.status === "not_configured") {
    return jsonResponse(
      { ok: false, error: "webhook auth not configured" },
      401,
    );
  }

  if (authResult.status === "unauthorized") {
    return jsonResponse({ ok: false, error: "unauthorized" }, 401);
  }

  const parsedEvent = parseCleanupEvent(bodyText.value);
  if (parsedEvent.status === "invalid") {
    return jsonResponse({ ok: false, error: "invalid webhook payload" }, 400);
  }

  if (parsedEvent.status === "ignored") {
    return jsonResponse(
      { ok: true, status: "ignored", reason: parsedEvent.reason },
      200,
    );
  }

  const apiKey = process.env["NEON_API_KEY"];
  const projectId = process.env["NEON_PROJECT_ID"];
  if (
    apiKey === undefined ||
    apiKey === "" ||
    projectId === undefined ||
    projectId === ""
  ) {
    console.warn(
      "[webhooks/gitlab/neon-preview-cleanup] Neon API env is incomplete; refusing to run",
    );
    return jsonResponse(
      { ok: false, error: "Neon cleanup not configured" },
      500,
    );
  }

  const branchName = `preview/${parsedEvent.event.sourceBranch}`;

  try {
    const result = await deleteNeonPreviewBranch({
      apiKey,
      projectId,
      branchName,
    });

    if (result.status === "not_found") {
      return jsonResponse(
        {
          ok: true,
          status: "not_found",
          branchName,
          sourceBranch: parsedEvent.event.sourceBranch,
          targetBranch: parsedEvent.event.targetBranch,
        },
        200,
      );
    }

    return jsonResponse(
      {
        ok: true,
        status: "deleted",
        branchName,
        sourceBranch: parsedEvent.event.sourceBranch,
        targetBranch: parsedEvent.event.targetBranch,
      },
      200,
    );
  } catch (error: unknown) {
    if (error instanceof Error) {
      console.error(
        `[webhooks/gitlab/neon-preview-cleanup] failed for ${branchName}: ${error.message}`,
      );
    } else {
      console.error(
        `[webhooks/gitlab/neon-preview-cleanup] failed for ${branchName}: unknown error`,
      );
    }
    return jsonResponse({ ok: false, error: PUBLIC_FAILURE_ERROR }, 500);
  }
}

function authenticateRequest(
  request: Request,
  bodyText: string,
):
  | { status: "authorized" }
  | { status: "unauthorized" }
  | { status: "not_configured" } {
  const signingToken = process.env["GITLAB_NEON_CLEANUP_SIGNING_TOKEN"];
  const signatureHeader = request.headers.get("webhook-signature");
  if (signatureHeader !== null && signatureHeader !== "") {
    if (signingToken === undefined || signingToken === "") {
      console.warn(
        "[webhooks/gitlab/neon-preview-cleanup] signing token is not set; refusing signed webhook",
      );
      return { status: "not_configured" };
    }

    if (
      isValidSignature({
        request,
        bodyText,
        signingToken,
        signatureHeader,
      })
    ) {
      return { status: "authorized" };
    }

    return { status: "unauthorized" };
  }

  const webhookSecret = process.env["GITLAB_NEON_CLEANUP_WEBHOOK_SECRET"];
  if (webhookSecret === undefined || webhookSecret === "") {
    console.warn(
      "[webhooks/gitlab/neon-preview-cleanup] webhook auth is not configured; refusing to run",
    );
    return { status: "not_configured" };
  }

  const tokenHeader = request.headers.get("x-gitlab-token") ?? "";
  if (!constantTimeEqual(tokenHeader, webhookSecret)) {
    return { status: "unauthorized" };
  }

  return { status: "authorized" };
}

function isValidSignature({
  request,
  bodyText,
  signingToken,
  signatureHeader,
}: {
  request: Request;
  bodyText: string;
  signingToken: string;
  signatureHeader: string;
}): boolean {
  const messageId = request.headers.get("webhook-id");
  const timestamp = request.headers.get("webhook-timestamp");
  if (messageId === null || timestamp === null) {
    return false;
  }

  if (!isRecentWebhookTimestamp(timestamp)) {
    return false;
  }

  const rawKey = decodeSigningToken(signingToken);
  if (rawKey === null) {
    return false;
  }

  const message = `${messageId}.${timestamp}.${bodyText}`;
  const digest = createHmac("sha256", rawKey).update(message).digest("base64");
  const expectedSignature = `v1,${digest}`;
  const receivedSignatures = signatureHeader
    .split(" ")
    .filter((signature) => signature !== "");

  return receivedSignatures.some((signature) =>
    constantTimeEqual(signature, expectedSignature),
  );
}

function isRecentWebhookTimestamp(timestamp: string): boolean {
  const timestampSeconds = Number(timestamp);
  if (!Number.isFinite(timestampSeconds)) {
    return false;
  }

  const nowSeconds = Date.now() / 1000;
  const ageSeconds = Math.abs(nowSeconds - timestampSeconds);
  return ageSeconds <= MAX_WEBHOOK_AGE_SECONDS;
}

function decodeSigningToken(signingToken: string): Buffer | null {
  if (!signingToken.startsWith(SIGNING_TOKEN_PREFIX)) {
    return null;
  }

  const encodedKey = signingToken.slice(SIGNING_TOKEN_PREFIX.length);
  if (encodedKey === "") {
    return null;
  }

  try {
    return Buffer.from(encodedKey, "base64");
  } catch {
    return null;
  }
}

function parseCleanupEvent(
  bodyText: string,
):
  | { status: "ready"; event: MergeRequestCleanupEvent }
  | { status: "ignored"; reason: string }
  | { status: "invalid" } {
  const json = parseJson(bodyText);
  if (json.status === "invalid") {
    return { status: "invalid" };
  }

  const parsed = gitLabMergeRequestPayloadSchema.safeParse(json.value);
  if (!parsed.success) {
    return { status: "invalid" };
  }

  const payload = parsed.data;
  const eventKind = payload.object_kind ?? payload.event_type ?? "";
  if (eventKind !== "merge_request") {
    return { status: "ignored", reason: "not a merge request event" };
  }

  const attributes = payload.object_attributes;
  const targetBranch = attributes.target_branch;
  if (targetBranch !== TARGET_BRANCH) {
    return { status: "ignored", reason: "merge request target is not main" };
  }

  const isMerged =
    attributes.state === "merged" ||
    attributes.action === "merge" ||
    (attributes.merged_at !== undefined && attributes.merged_at !== null);
  if (!isMerged) {
    return { status: "ignored", reason: "merge request is not merged" };
  }

  const sourceBranch = attributes.source_branch;
  if (sourceBranch === undefined || sourceBranch === "") {
    return { status: "invalid" };
  }

  return {
    status: "ready",
    event: {
      sourceBranch,
      targetBranch,
    },
  };
}

async function readBodyText(
  request: Request,
): Promise<{ status: "valid"; value: string } | { status: "invalid" }> {
  try {
    const value = await request.text();
    return { status: "valid", value };
  } catch {
    return { status: "invalid" };
  }
}

function parseJson(
  bodyText: string,
): { status: "valid"; value: unknown } | { status: "invalid" } {
  try {
    const value: unknown = JSON.parse(bodyText);
    return { status: "valid", value };
  } catch {
    return { status: "invalid" };
  }
}

function jsonResponse(
  body: GitLabNeonPreviewCleanupResponse,
  status: number,
): Response {
  return Response.json(body, { status });
}

function constantTimeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  const maxLen = Math.max(bufA.length, bufB.length);
  const paddedA = Buffer.alloc(maxLen);
  const paddedB = Buffer.alloc(maxLen);
  bufA.copy(paddedA);
  bufB.copy(paddedB);
  return timingSafeEqual(paddedA, paddedB) && bufA.length === bufB.length;
}
