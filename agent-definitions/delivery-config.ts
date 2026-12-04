/**
 * Non-secret runtime configuration for managed agent delivery (plan: Claude
 * agents initiative, MR 3).
 *
 * These are checked in as literals rather than delivered as vault
 * credentials, because vault `environment_variable` substitution happens at
 * Anthropic's egress and covers request **headers and bodies only** — never a
 * hostname or URL path. A placeholder in a curl target would be sent verbatim
 * and fail to resolve. The cloud environment resource cannot carry them
 * either: its `config` accepts only `packages` and `networking`, with no field
 * for plain sandbox environment variables. So any value the agent must build a
 * request URL from has to be literal in the prompt.
 *
 * None of these are secrets. The app hostname is public. A Slack channel ID is
 * an identifier — posting still requires the bot token. The Sentry check-in
 * URL embeds this project's DSN public key, which is already a checked-in
 * literal in `app/lib/observability/sentry.ts` and ships in the browser
 * bundle; `delivery-config.test.ts` pins the two to each other so a DSN
 * rotation cannot leave a stale check-in URL behind.
 *
 * The only secrets are the two bearer tokens, which live in Bitwarden Secrets
 * Manager and the Anthropic vault and are referenced here by name only.
 */

/** Production app origin serving the read-only agent tool endpoints. */
export const AGENT_TOOLS_BASE_URL =
  "https://growth-team-amazon-meta-analytics.vercel.app";

/** Slack Web API method used for delivery. Bot token in `Authorization`. */
export const SLACK_POST_MESSAGE_URL = "https://slack.com/api/chat.postMessage";

/**
 * The private `#growth-app` channel. Channel membership is the access-control
 * boundary for revenue data, so this ID is the security-relevant choice here,
 * not a formatting detail. Referenced by ID rather than name so a channel
 * rename cannot silently break delivery.
 */
export const SLACK_CHANNEL_ID = "C0EXAMPLE05";

/**
 * Sentry Crons check-in URL for the briefing dead-man's switch, without the
 * `status` query parameter. The trailing slash is required: Sentry treats the
 * unslashed form as a different, non-working path.
 *
 * The `growth-daily-briefing` in the path is the Sentry monitor's slug, and
 * the brief it monitors is weekly — the name is historical, and this literal
 * is one of the reasons it stays that way. Changing the slug here without
 * changing it in Sentry in the same breath points the heartbeat at a monitor
 * that does not exist, which fails silently. See "Why the briefing agent is
 * still named 'daily'" in `docs/managed-agents.md`.
 *
 * Only the briefing is monitored. The Sentry subscription includes exactly one
 * cron monitor at a $0 on-demand budget; a watchdog-only failure is caught by
 * its verdict not appearing in the channel, which since the brief went weekly
 * is a weekly rather than a daily juxtaposition — see the note in
 * `data-health-watchdog.ts` for why that latency is accepted.
 */
export const SENTRY_BRIEFING_CHECK_IN_URL =
  "https://o0.ingest.us.sentry.io/api/1000000/cron/growth-daily-briefing/0123456789abcdef0123456789abcdef/";

/**
 * Vault credential keys (`secret_name`). Each is the environment variable the
 * sandbox sees holding an opaque placeholder, substituted at egress. Both are
 * header-only credentials scoped to a single host.
 */
export const AGENT_TOOLS_TOKEN_SECRET_NAME = "AGENT_TOOLS_TOKEN_MANAGED";
export const SLACK_BOT_TOKEN_SECRET_NAME = "SLACK_BOT_TOKEN";

function hostOf(url: string): string {
  return new URL(url).hostname;
}

export const AGENT_TOOLS_HOST = hostOf(AGENT_TOOLS_BASE_URL);
export const SLACK_API_HOST = hostOf(SLACK_POST_MESSAGE_URL);
export const SENTRY_INGEST_HOST = hostOf(SENTRY_BRIEFING_CHECK_IN_URL);

/**
 * Egress allowlist for the agents' cloud environment, derived from the URLs
 * above so it cannot drift from them.
 *
 * A credential's own `networking.allowed_hosts` decides which requests receive
 * the secret, not which requests are permitted to leave. The environment is
 * the enforcement layer, so a host missing here fails the call outright,
 * before any credential is considered.
 */
export const SANDBOX_ALLOWED_HOSTS: readonly string[] = [
  AGENT_TOOLS_HOST,
  SLACK_API_HOST,
  SENTRY_INGEST_HOST,
];
