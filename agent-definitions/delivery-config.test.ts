/**
 * Guardrails for the checked-in delivery configuration.
 *
 * The Sentry check-in URL duplicates components of the app's DSN. Duplication
 * is unavoidable — the DSN constant is a client module with Vite-injected
 * globals, so a Node script cannot import it — so these tests pin the copy to
 * the original. A DSN rotation that leaves a stale check-in URL behind would
 * otherwise silently disable the dead-man's switch, which fails in the one
 * direction nothing else would notice.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { dailyBriefingAgent } from "./daily-briefing";
import {
  AGENT_TOOLS_BASE_URL,
  AGENT_TOOLS_HOST,
  SANDBOX_ALLOWED_HOSTS,
  SENTRY_BRIEFING_CHECK_IN_URL,
  SENTRY_INGEST_HOST,
  SLACK_API_HOST,
  SLACK_CHANNEL_ID,
  SLACK_POST_MESSAGE_URL,
} from "./delivery-config";

const sentryModulePath = fileURLToPath(
  new URL("../app/lib/observability/sentry.ts", import.meta.url),
);

function readAppDsn(): { key: string; host: string; projectId: string } {
  const source = readFileSync(sentryModulePath, "utf8");
  const match = /"https:\/\/([0-9a-f]+)@([\w.-]+)\/(\d+)"/u.exec(source);
  if (match === null) {
    throw new Error(
      `Could not find a Sentry DSN literal in ${sentryModulePath}. If the DSN moved to an environment variable, re-point this guardrail rather than deleting it.`,
    );
  }
  return { key: match[1]!, host: match[2]!, projectId: match[3]! };
}

describe("Sentry check-in URL", () => {
  it("is built from the same DSN the app reports errors with", () => {
    const dsn = readAppDsn();
    const url = new URL(SENTRY_BRIEFING_CHECK_IN_URL);

    expect(url.hostname).toBe(dsn.host);
    expect(url.pathname.startsWith(`/api/${dsn.projectId}/cron/`)).toBe(true);
    expect(url.pathname.endsWith(`/${dsn.key}/`)).toBe(true);
  });

  it("keeps the trailing slash Sentry requires", () => {
    // Without it Sentry resolves a different, non-working path and the
    // check-in is silently dropped.
    expect(SENTRY_BRIEFING_CHECK_IN_URL.endsWith("/")).toBe(true);
  });

  it("targets a monitor slug matching the agent it monitors", () => {
    const slug = new URL(SENTRY_BRIEFING_CHECK_IN_URL).pathname.split("/")[4];
    expect(slug).toBe(dailyBriefingAgent.name);
  });

  it("carries no query string, so callers choose the status", () => {
    expect(new URL(SENTRY_BRIEFING_CHECK_IN_URL).search).toBe("");
  });
});

describe("sandbox allowlist", () => {
  it("covers exactly the hosts the agents must reach", () => {
    expect([...SANDBOX_ALLOWED_HOSTS].sort()).toEqual(
      [AGENT_TOOLS_HOST, SLACK_API_HOST, SENTRY_INGEST_HOST].sort(),
    );
  });

  it("lists bare hostnames, as the environments API requires", () => {
    // "Do not include a URL scheme, port, or path" — an entry that slipped a
    // scheme in would be accepted and then match nothing.
    for (const host of SANDBOX_ALLOWED_HOSTS) {
      expect(host).not.toContain("/");
      expect(host).not.toContain(":");
    }
  });

  it("derives each host from the URL it is meant to permit", () => {
    expect(AGENT_TOOLS_HOST).toBe(new URL(AGENT_TOOLS_BASE_URL).hostname);
    expect(SLACK_API_HOST).toBe(new URL(SLACK_POST_MESSAGE_URL).hostname);
  });
});

describe("Slack target", () => {
  it("addresses the channel by ID, not name", () => {
    // A channel rename must not silently redirect or break delivery.
    expect(SLACK_CHANNEL_ID).toMatch(/^C[A-Z0-9]{8,}$/u);
  });

  it("posts through chat.postMessage, which accepts a bearer token", () => {
    // An incoming webhook cannot be used: its secret lives in the URL path,
    // and vault substitution never covers paths.
    expect(SLACK_POST_MESSAGE_URL).toBe(
      "https://slack.com/api/chat.postMessage",
    );
  });
});
