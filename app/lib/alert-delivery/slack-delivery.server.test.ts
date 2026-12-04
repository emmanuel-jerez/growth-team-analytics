/**
 * Slack is mocked throughout — no test here reaches the network.
 *
 * The behaviour worth pinning is threading: an incident's first alert has to
 * hand back a timestamp the ledger can store, and a follow-up has to land in
 * that same thread rather than as a fresh channel message. Getting this wrong is
 * invisible in one message and obvious only once a recovery is posted.
 */

import { describe, expect, it, vi } from "vitest";

import {
  createOperationalAlertDelivery,
  resolveOperationalAlertDelivery,
  SLACK_BOT_TOKEN_ENV_VAR,
  SLACK_CHANNEL_ID_ENV_VAR,
  SLACK_REQUEST_TIMEOUT_MS,
  SLACK_RETRY_CONFIG,
} from "./slack-delivery.server";
import type { SlackPostMessageClient } from "./slack-delivery.server";

const CHANNEL_ID = "C0EXAMPLE05";

function clientReturning(ts: string | undefined): {
  client: SlackPostMessageClient;
  postMessage: ReturnType<typeof vi.fn>;
} {
  const postMessage = vi.fn().mockResolvedValue({ ok: true, ts });
  return { client: { postMessage }, postMessage };
}

describe("createOperationalAlertDelivery", () => {
  it("posts to the configured channel and returns the message timestamp", async () => {
    const { client, postMessage } = clientReturning("1786400000.001900");
    const delivery = createOperationalAlertDelivery({
      channelId: CHANNEL_ID,
      client,
    });

    const posted = await delivery.postAlert({ text: "Ingest failed." });

    expect(posted).toEqual({
      channelId: CHANNEL_ID,
      ts: "1786400000.001900",
    });
    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(postMessage.mock.calls[0]?.[0]).toMatchObject({
      channel: CHANNEL_ID,
      text: "Ingest failed.",
      blocks: [
        { type: "section", text: { type: "mrkdwn", text: "Ingest failed." } },
      ],
    });
  });

  it("omits thread_ts entirely for an incident's first message", async () => {
    const { client, postMessage } = clientReturning("1786400000.001900");
    const delivery = createOperationalAlertDelivery({
      channelId: CHANNEL_ID,
      client,
    });

    await delivery.postAlert({ text: "Ingest failed." });

    expect(postMessage.mock.calls[0]?.[0]).not.toHaveProperty("thread_ts");
  });

  it("replies inside the incident's thread when given its timestamp", async () => {
    const { client, postMessage } = clientReturning("1786400500.002100");
    const delivery = createOperationalAlertDelivery({
      channelId: CHANNEL_ID,
      client,
    });

    await delivery.postAlert({
      text: "Recovered: the 2026-08-01 to 2026-08-07 window is covered again.",
      threadTs: "1786400000.001900",
    });

    expect(postMessage.mock.calls[0]?.[0]).toMatchObject({
      thread_ts: "1786400000.001900",
    });
  });

  it("escapes Slack markup so a label cannot become a link", async () => {
    const { client, postMessage } = clientReturning("1786400000.001900");
    const delivery = createOperationalAlertDelivery({
      channelId: CHANNEL_ID,
      client,
    });

    await delivery.postAlert({
      text: "Unmapped <https://evil.example|click me> & more",
    });

    const posted = postMessage.mock.calls[0]?.[0];
    expect(posted?.text).toBe(
      "Unmapped &lt;https://evil.example|click me&gt; &amp; more",
    );
    expect(posted?.text).not.toContain("<https://");
  });

  it("truncates a sentence past Slack's section-block limit", async () => {
    const { client, postMessage } = clientReturning("1786400000.001900");
    const delivery = createOperationalAlertDelivery({
      channelId: CHANNEL_ID,
      client,
    });

    await delivery.postAlert({ text: "a".repeat(4000) });

    const posted = postMessage.mock.calls[0]?.[0];
    expect(String(posted?.text)).toHaveLength(3000);
    expect(String(posted?.text).endsWith("…")).toBe(true);
  });

  it("fails loudly when Slack returns no timestamp to correlate against", async () => {
    const { client } = clientReturning(undefined);
    const delivery = createOperationalAlertDelivery({
      channelId: CHANNEL_ID,
      client,
    });

    await expect(
      delivery.postAlert({ text: "Ingest failed." }),
    ).rejects.toThrow(/no message timestamp/);
  });

  it("refuses to build without a channel to post to", () => {
    const { client } = clientReturning("1786400000.001900");
    expect(() =>
      createOperationalAlertDelivery({ channelId: "   ", client }),
    ).toThrow(new RegExp(SLACK_CHANNEL_ID_ENV_VAR));
  });

  it("names the token env var and where it lives when it is missing", () => {
    expect(() =>
      createOperationalAlertDelivery({ channelId: CHANNEL_ID }),
    ).toThrow(new RegExp(SLACK_BOT_TOKEN_ENV_VAR));
    expect(() =>
      createOperationalAlertDelivery({ channelId: CHANNEL_ID }),
    ).toThrow(/docs\/secrets\.md/);
  });
});

describe("resolveOperationalAlertDelivery", () => {
  it("builds a delivery when both the token and the channel are configured", () => {
    const delivery = resolveOperationalAlertDelivery({
      [SLACK_BOT_TOKEN_ENV_VAR]: "xoxb-test-token",
      [SLACK_CHANNEL_ID_ENV_VAR]: CHANNEL_ID,
    });

    expect(delivery?.channelId).toBe(CHANNEL_ID);
  });

  it.each([
    ["neither is set", {}],
    ["only the token is set", { [SLACK_BOT_TOKEN_ENV_VAR]: "xoxb-test-token" }],
    ["only the channel is set", { [SLACK_CHANNEL_ID_ENV_VAR]: CHANNEL_ID }],
    [
      "the token is blank",
      {
        [SLACK_BOT_TOKEN_ENV_VAR]: "   ",
        [SLACK_CHANNEL_ID_ENV_VAR]: CHANNEL_ID,
      },
    ],
    [
      "the channel is blank",
      {
        [SLACK_BOT_TOKEN_ENV_VAR]: "xoxb-test-token",
        [SLACK_CHANNEL_ID_ENV_VAR]: "",
      },
    ],
  ])("returns null when %s, rather than throwing", (_label, env) => {
    expect(resolveOperationalAlertDelivery(env)).toBeNull();
  });

  it("bounds the outbound call well inside a 300-second cron budget", () => {
    // WebClient defaults to timeout: 0 (no abort) and ten retries over about
    // thirty minutes. On those defaults a single 429 outlasts the function, the
    // platform kills the invocation, and the alert is never posted at all.
    const worstCaseMs =
      SLACK_REQUEST_TIMEOUT_MS * (SLACK_RETRY_CONFIG.retries + 1) +
      SLACK_RETRY_CONFIG.maxTimeout * SLACK_RETRY_CONFIG.retries;

    expect(SLACK_REQUEST_TIMEOUT_MS).toBeGreaterThan(0);
    expect(worstCaseMs).toBeLessThan(60_000);
  });

  it("uses a token name distinct from the managed agents' own", () => {
    // One token per consumer: rotating or revoking the app's Slack access must
    // not disturb the scheduled briefing and watchdog agents.
    expect(SLACK_BOT_TOKEN_ENV_VAR).not.toBe("MANAGED_AGENT_SLACK_BOT_TOKEN");
  });
});
