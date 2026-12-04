# AGENTS.md - Codex entrypoint

Read this file first when working in this repository.

## Required Context

1. Read `docs/AGENTS.md` before planning or editing application behavior,
   analytics domain logic, data, ingest, routes, or an unfamiliar project area.
2. Apply the project-local Codex skill at
   `.agents/skills/growth-team-analytics/SKILL.md`.
3. Load the Codex rule files named by that skill for the task you are doing.

## Precedence

When instructions conflict, use this order:

1. Direct user instructions.
2. Repository safety and data invariants in `docs/AGENTS.md`.
3. Codex skill hard requirements.
4. Task-specific Codex rule files.
5. Advisory style preferences.

If a lower-priority rule conflicts with a higher-priority requirement, follow
the higher-priority requirement and briefly call out the conflict.

## Project Defaults

- Use `pnpm` only. Never use `npm`, `npx`, `yarn`, or `bun` in this repo.
- Before running any manual ingest or upstream report command, check the current
  time against the Vercel cron schedule in `vercel.json`. If the command would
  start within 30 minutes before or after a scheduled cron, stop and ask the user
  whether to continue, to avoid rate limiting the scheduled jobs.
- This is a GitLab project. Use GitLab terminology and the local `gitlab-mr`
  workflow for merge requests.
- Never use `git commit --no-verify`, `git commit -n`, or any equivalent that
  bypasses hooks.
- Never commit directly on `main` or push to `origin/main`.
- `.env` and `.env.*` files contain non-sensitive configuration only. Secrets,
  credentials, database URLs, tokens, and `BWS_ACCESS_TOKEN` must stay in
  Bitwarden Secrets Manager or an OS keychain.
- Agents should freely use the `DATABASE_URL` injected from Bitwarden Secrets
  Manager for local development, route rendering, Playwright verification,
  database-backed tests, migrations, seeds, debugging, and any other mutating
  or destructive dev operation. That BWS value targets a disposable, resettable
  dev database, not production. Manual production database writes must use the
  explicit interactive `*:prod` wrappers; the checked-in Vercel production
  database deploy command is the only non-interactive deployment exception.

## Code Review Rules

### RR-03 — Agent and MCP analytics boundaries

- Flag `api.agent-tools` or MCP changes that weaken bearer authentication,
  finite date/row bounds, read-only behavior, `private, no-store`, or
  secret-redacted errors and logs. Safe path: reuse the canonical endpoint
  auth, bounds, response, and query helpers; MCP remains a bounded read-only
  adapter. There is no production-write, public-cache, or secret-exposure
  exception; a wider read bound is valid only when finite, tested, and
  documented.

## Project Guidance

- Use `docs/` and `.agents/skills/growth-team-analytics/rules/` for project
  guidance.
