/**
 * Posts operational alerts to Slack, and replies into an existing alert's
 * thread.
 *
 * Threading is the point of this helper, not a nicety. An incident's recovery
 * has to land in the same conversation as the failure, or nobody reading the
 * channel can tell which alert was resolved — so `postAlert` returns the
 * message timestamp for the caller to persist as
 * `operational_incidents.slack_thread_ts`, and passing that back as `threadTs`
 * puts the follow-up in the right place.
 *
 * Server-only: it holds a bot token. Env:
 *
 * - `OPERATIONAL_ALERTS_SLACK_BOT_TOKEN` (secret) — a bot token rather than an
 *   incoming webhook because a webhook URL cannot reply into a thread, and
 *   because the secret sits in a header rather than in the URL path.
 * - `OPERATIONAL_ALERTS_SLACK_CHANNEL_ID` (non-secret config) — the channel to
 *   post to. Channel membership is the access-control boundary for revenue
 *   figures, so this must stay a private channel (see `docs/claude-tag.md`).
 *
 * The token is deliberately a different name from
 * `MANAGED_AGENT_SLACK_BOT_TOKEN`, which belongs to the scheduled briefing and
 * watchdog agents and lives only in Bitwarden Secrets Manager and Anthropic's
 * vault. One token per consumer is the same rule the `AGENT_TOOLS_TOKEN_*`
 * family follows: it keeps a rotation or a revocation scoped to the consumer
 * that needed it.
 */

import { WebClient } from "@slack/web-api";

export const SLACK_BOT_TOKEN_ENV_VAR = "OPERATIONAL_ALERTS_SLACK_BOT_TOKEN";
export const SLACK_CHANNEL_ID_ENV_VAR = "OPERATIONAL_ALERTS_SLACK_CHANNEL_ID";

/** Slack rejects a `section` block whose text exceeds 3000 characters. */
const SLACK_SECTION_TEXT_LIMIT = 3000;

/**
 * Outbound bounds, set explicitly because the vendor defaults are wrong for
 * where this runs.
 *
 * `WebClient` ships with `timeout: 0` — no request abort at all — and
 * `tenRetriesInAboutThirtyMinutes`. This posts from inside a failing ingest,
 * and three of the five cron routes are capped at `maxDuration: 300`. On the
 * defaults a single 429 or 503 would retry past the function's own budget, so
 * the platform kills the invocation and the alert is never posted at all. A
 * bounded attempt that fails and says so beats an unbounded one that is
 * terminated mid-flight.
 *
 * Worst case here is roughly 40 seconds, which leaves the ingest's own error
 * handling the rest of the budget.
 */
export const SLACK_REQUEST_TIMEOUT_MS = 10_000;
export const SLACK_RETRY_CONFIG = {
  retries: 2,
  factor: 2,
  minTimeout: 500,
  maxTimeout: 4_000,
  randomize: true,
} as const;

export interface PostOperationalAlertInput {
  /** Already contract-checked narration. Escaped here, not by the caller. */
  text: string;
  /**
   * Set to reply inside an existing incident's thread. Omit for the first
   * message of an incident.
   */
  threadTs?: string;
}

export interface PostedOperationalAlert {
  channelId: string;
  /** Persist as `operational_incidents.slack_thread_ts` for the first post. */
  ts: string;
}

export interface OperationalAlertDelivery {
  channelId: string;
  postAlert: (
    input: PostOperationalAlertInput,
  ) => Promise<PostedOperationalAlert>;
}

/** The subset of `WebClient` this helper uses, so tests need not build one. */
export type SlackPostMessageClient = Pick<WebClient["chat"], "postMessage">;

export interface CreateOperationalAlertDeliveryInput {
  channelId: string;
  token?: string;
  /** Injected in tests; otherwise built from `token`. */
  client?: SlackPostMessageClient;
}

export function createOperationalAlertDelivery(
  input: CreateOperationalAlertDeliveryInput,
): OperationalAlertDelivery {
  const channelId = input.channelId.trim();
  if (channelId === "") {
    throw new Error(
      `${SLACK_CHANNEL_ID_ENV_VAR} must name the private Slack channel to post operational alerts to.`,
    );
  }

  const client = input.client ?? buildClient(input.token);

  return {
    channelId,
    async postAlert({ text, threadTs }): Promise<PostedOperationalAlert> {
      const body = truncateForSlack(escapeSlackText(text));
      const response = await client.postMessage({
        channel: channelId,
        // `text` is the notification and accessibility fallback; the section
        // block is what renders. Both carry the same sentence.
        text: body,
        blocks: [{ type: "section", text: { type: "mrkdwn", text: body } }],
        ...(threadTs === undefined ? {} : { thread_ts: threadTs }),
      });

      const ts = response.ts;
      if (typeof ts !== "string" || ts === "") {
        throw new Error(
          "Slack accepted the operational alert but returned no message timestamp, so the incident has no thread to correlate against.",
        );
      }
      return { channelId, ts };
    },
  };
}

/**
 * Builds the delivery from the environment, or returns `null` when it is not
 * configured.
 *
 * Fail-closed and quiet rather than throwing: an unconfigured channel means
 * alerts cannot be delivered, which the caller should report once — not a crash
 * inside whichever scheduled ingest happened to fail first.
 */
export function resolveOperationalAlertDelivery(
  env: NodeJS.ProcessEnv = process.env,
): OperationalAlertDelivery | null {
  const token = env[SLACK_BOT_TOKEN_ENV_VAR];
  const channelId = env[SLACK_CHANNEL_ID_ENV_VAR];
  if (
    token === undefined ||
    token.trim() === "" ||
    channelId === undefined ||
    channelId.trim() === ""
  ) {
    return null;
  }
  return createOperationalAlertDelivery({ token, channelId });
}

function buildClient(token: string | undefined): SlackPostMessageClient {
  if (token === undefined || token.trim() === "") {
    throw new Error(
      `${SLACK_BOT_TOKEN_ENV_VAR} is required to post operational alerts. It lives in Bitwarden Secrets Manager and the Vercel project env; see docs/secrets.md.`,
    );
  }
  return new WebClient(token, {
    timeout: SLACK_REQUEST_TIMEOUT_MS,
    retryConfig: { ...SLACK_RETRY_CONFIG },
  }).chat;
}

/**
 * Escapes the three characters Slack treats as markup so a label containing
 * them renders literally instead of becoming a link or an entity.
 */
function escapeSlackText(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function truncateForSlack(value: string): string {
  if (value.length <= SLACK_SECTION_TEXT_LIMIT) return value;
  return `${value.slice(0, SLACK_SECTION_TEXT_LIMIT - 1)}…`;
}
