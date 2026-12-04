# Secrets management

## The rule

Never put secrets in `.env` files or shell config files like `.bashrc` /
`.zshrc`. All secrets live in **Bitwarden Secrets Manager (BWS)** and
are fetched at runtime.

`.env.local` is committed and holds only **non-sensitive** configuration
(API versions, region codes, marketplace IDs, public OAuth client IDs).
Anything that grants access to a system — passwords, refresh tokens,
client secrets, DB connection strings — lives in BWS.

## How it works

Each project has its own set of secrets in BWS and its own machine
access token. The token is what allows your machine to fetch the
secrets. You store the token in your OS keychain and use it to start
each dev session.

To run a command that needs secrets, prefix it with `bws run --`:

```bash
bws run -- pnpm dev
bws run -- pnpm amazon:ingest
bws run -- pnpm intelligems:sync
bws run -- pnpm db:migrate
bws run -- pnpm db:seed
```

BWS fetches the secrets and injects them only into that one process.
When the process exits, the secrets are gone from memory. `node
--env-file=.env.local` (used by the ingest CLIs) does **not** override
env vars already set in the process, so BWS-provided values win.
The `DATABASE_URL` stored in BWS for local development points to a dev
database, not production. Agents should use it freely for local development,
route rendering, Playwright verification, database-backed tests, migrations,
seeds, and debugging. The dev database can be reset from production, so prefer
real-database verification over dummy connection strings when a command needs
database state. Manual production database writes still go through the explicit
interactive `*:prod` wrappers. Vercel production deployments use their separate
fail-closed gate for automatic migrations and seeds.

**Claude Code agents:** the `bws run -- <command>` examples above are for
interactive human shells. Inside Claude Code, the PreToolUse hook
`.claude/hooks/bws-guard.mjs` blocks any `bws run` / `bws secret` whose
stdout is piped, substituted, or not redirected to a file — bws can print
every injected secret to stdout, and unredirected output is stored in the
agent transcript in plain text. Agents must use the wrapper-script pattern
(`bws run -- /path/to/script > /path/to/logfile 2>&1`, then read the logfile
with a secret-filtering grep) or an allowlisted `project-devctl` command,
which wraps bws internally and is unaffected by the guard.

## Getting started

1. Ask the team lead to create a machine account in Bitwarden Secrets
   Manager for your machine, scoped to this project. They will give you
   an access token.
2. Store the access token in your OS keychain — **never** in a file.
   - **macOS:** Keychain Access app, or the `security` CLI.
   - **Windows:** Windows Credential Manager.
   - **Linux:** your distro's keyring tool (e.g. `secret-tool`).
3. At the start of each work session, retrieve the token from the
   keychain into the current shell as `BWS_ACCESS_TOKEN`.
4. From that point on, prefix every command that needs secrets with
   `bws run --`.

## If you use OrbStack

Each project should run in its own isolated Linux VM. Your Mac
keychain stores the token, and a launch script injects it into the VM
session automatically when you start work. Ask the team lead for the
launch script for this project.

## What never to do

- Never put a secret or `BWS_ACCESS_TOKEN` in `.env`, `.env.local`, or
  any other `.env*` file.
- Never `export BWS_ACCESS_TOKEN=...` in `.bashrc`, `.zshrc`, or any
  other shell config file. Always retrieve from the keychain
  per-session.
- Never run `pnpm dev` or any command that needs secrets without
  prefixing it with `bws run --`.

## Rotating a token

If you think your machine or token has been compromised, tell the team
lead immediately. They will revoke the token in Bitwarden and issue a
new one. Update your keychain with the new token and you are good to go.

## What goes where

| Value                                          | Lives in                |
| ---------------------------------------------- | ----------------------- |
| `DATABASE_URL` (dev or prod)                   | BWS                     |
| `CLERK_SECRET_KEY`                             | BWS                     |
| `VITE_CLERK_PUBLISHABLE_KEY`                   | BWS                     |
| `AMAZON_LWA_CLIENT_SECRET`                     | BWS                     |
| `AMAZON_LWA_REFRESH_TOKEN`                     | BWS                     |
| `AMAZON_ADS_CLIENT_SECRET`                     | BWS                     |
| `AMAZON_ADS_REFRESH_TOKEN`                     | BWS                     |
| `META_ACCESS_TOKEN`                            | BWS                     |
| `META_APP_ID`                                  | BWS                     |
| `META_APP_SECRET`                              | BWS                     |
| `META_AD_ACCOUNT_ID`                           | BWS                     |
| `INTELLIGEMS_ACCESS_TOKEN`                     | BWS                     |
| `NORTHBEAM_API_KEY`                            | BWS (+ Vercel)          |
| `NORTHBEAM_DATA_CLIENT_ID`                     | BWS (+ Vercel)          |
| `INTELLIGEMS_RECONCILIATION_SLACK_WEBHOOK_URL` | BWS (+ Vercel)          |
| `ANTHROPIC_API_KEY`                            | BWS (+ GitLab CI)       |
| `AGENT_TOOLS_TOKEN_MANAGED`                    | BWS (+ Vercel)          |
| `AGENT_TOOLS_TOKEN_SLACK`                      | BWS (+ Vercel)          |
| `AGENT_TOOLS_TOKEN_CODEX`                      | BWS (+ Vercel)          |
| `MANAGED_AGENT_SLACK_BOT_TOKEN`                | BWS                     |
| `OPERATIONAL_ALERTS_SLACK_BOT_TOKEN`           | BWS (+ Vercel)          |
| `OPERATIONAL_ALERTS_ANTHROPIC_API_KEY`         | BWS (+ Vercel)          |
| `BWS_ACCESS_TOKEN`                             | BWS                     |
| `CRON_SECRET`                                  | BWS (+ Vercel)          |
| `GITLAB_NEON_CLEANUP_SIGNING_TOKEN`            | BWS (+ Vercel)          |
| `GITLAB_NEON_CLEANUP_WEBHOOK_SECRET`           | BWS (+ Vercel, legacy)  |
| `NEON_API_KEY`                                 | BWS (+ Vercel)          |
| `SENTRY_READ_TOKEN`                            | BWS                     |
| `SENTRY_AUTH_TOKEN` (sourcemap upload)         | Vercel                  |
| `META_API_VERSION`                             | `.env.local`            |
| `OPERATIONAL_ALERTS_SLACK_CHANNEL_ID`          | `.env.local (+ Vercel)` |
| `NEON_PROJECT_ID`                              | `.env.local (+ Vercel)` |
| `AMAZON_SP_API_REGION`                         | `.env.local`            |
| `AMAZON_SP_API_MARKETPLACE_IDS`                | `.env.local`            |
| `AMAZON_LWA_CLIENT_ID` (public)                | `.env.local`            |
| `AMAZON_ADS_CLIENT_ID` (public)                | `.env.local`            |
| `AMAZON_ADS_PROFILE_ID` (public)               | `.env.local`            |

Both `NORTHBEAM_*` values are credentials, not config. Northbeam authenticates
on two headers (`Authorization` and `Data-Client-ID`), so the client ID is one
half of a credential pair rather than a public account identifier like
`AMAZON_ADS_PROFILE_ID`, which only scopes a request that a bearer token has
already authenticated. Both must also be set in the Vercel project environment:
the 14:30 UTC Northbeam ingest cron reads them at request time and fails before
its first API call without them.

The three `AGENT_TOOLS_TOKEN_*` values are one bearer token per consumer —
Managed Agents, Claude Tag in Slack, and the local Codex MCP adapter — so each
can be rotated or revoked without touching the others. The rotation procedure
lives in [`agent-tools.md`](./agent-tools.md). The Codex adapter also reads an
optional non-sensitive `AGENT_TOOLS_BASE_URL`, which defaults to the local app;
see [`codex-analytics-mcp.md`](./codex-analytics-mcp.md).

The two `OPERATIONAL_ALERTS_*` secrets follow that same one-per-consumer rule,
and both are deliberately named apart from an existing value they resemble:

- `OPERATIONAL_ALERTS_SLACK_BOT_TOKEN` is the app's own Slack bot token, used by
  the alert delivery helper in `app/lib/alert-delivery/`. It is not
  `MANAGED_AGENT_SLACK_BOT_TOKEN`, which belongs to the scheduled briefing and
  watchdog agents and never reaches the app — keeping them separate means
  revoking the app's Slack access cannot silence the weekly brief.
- `OPERATIONAL_ALERTS_ANTHROPIC_API_KEY` narrates alerts through one Claude
  Messages call. It is not the control-plane `ANTHROPIC_API_KEY`, which can
  create, update, and archive managed agents. The serving environment gets no
  control-plane credential for a job that has nothing to do with serving.

`OPERATIONAL_ALERTS_SLACK_CHANNEL_ID` is non-sensitive config, but the channel
it names must stay **private**: channel membership is the access-control
boundary for revenue figures (see [`claude-tag.md`](./claude-tag.md)).

Production deployment env vars are managed in the Vercel dashboard
(source of truth for prod). The Meta system-user token is manually rotated and
non-expiring; the app must not auto-refresh it or write replacements back to
Bitwarden Secrets Manager. BWS is the source of truth for local development.

## Reading Sentry issues locally

`scripts/sentry-read.mjs` queries the Sentry Web API read-only for the
`beautyco/growth-analytics` project. It needs `SENTRY_READ_TOKEN` in BWS,
scoped to `event:read` and `project:read`.

Create it as an **internal integration** token (Settings -> Developer
Settings -> Custom Integrations -> Internal). Because the secret is shared
through BWS, the token must not be tied to one person: an internal
integration is org-owned and survives staff changes, whereas a personal user
auth token attributes every teammate's reads to its creator and dies with
that account.

Two token types explicitly do **not** work here:

- **Organization auth tokens** have a fixed scope set aimed at CI and
  sourcemap upload. They cannot be granted `event:read`, and the scopes
  cannot be edited after creation.
- The build-time `SENTRY_AUTH_TOKEN` in Vercel is write-scoped for sourcemap
  upload. Do not reuse it for reads, or a read token for uploads.

```bash
bws run -- pnpm sentry:read issues --period=24h
```

Claude Code agents must satisfy `.claude/hooks/bws-guard.mjs` by redirecting to
a file and reading it back with a filtering grep:

```bash
bws run -- node scripts/sentry-read.mjs issues > /tmp/sentry.log 2>&1
```

Codex follows the repository `bws-env` workflow and may read the script's
default formatted output directly; it contains only the bounded triage fields
the script selects. The Codex command policy blocks `--json` because raw output
would be captured in the tool transcript and may contain personal data. See
`.agents/skills/growth-team-analytics/rules/observability-sentry.md` for the
Codex triage flow.

## Intelligems automatic reconciliation alerts

Automatic reconciliation is fail-closed and disabled by default. Production
requires all three operational values before setting
`INTELLIGEMS_AUTO_RECONCILIATION_ENABLED=1` in Vercel:

- `INTELLIGEMS_RECONCILIATION_SLACK_WEBHOOK_URL` is a dedicated Slack incoming
  webhook stored in BWS and Vercel. Its configured destination channel is the
  operational source of truth; the application does not hardcode a channel.
- `INTELLIGEMS_RECONCILIATION_REVIEW_URL` is the non-sensitive HTTPS URL for
  `/admin/intelligems-url-tests`, configured in Vercel.
- `INTELLIGEMS_AUTO_RECONCILIATION_ENABLED` is the non-sensitive rollout flag.
  Leave it unset or set to `0` until the Slack destination and July rollout
  classification are approved.

Before enabling the flag, run the production rollout wrapper documented in
`docs/meta-url-matched-spend-runbook.md`. Its default mode is a read-only July
dry-run; `--apply-dispositions` is the only mode that writes and is protected
by the production database wrapper plus typed confirmation. Do not store the
production database URL in an env file or pass it as a command argument.

The notifier sends only the Intelligems test name, lifecycle status, typed
reason code, and configured internal review link. It does not send captured
Attribution tags, raw page evidence, webhook values, or API tokens. Rotate the
webhook in Slack, BWS, and Vercel together.
