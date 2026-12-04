# CLAUDE.md - Claude Code entrypoint

Claude Code auto-loads this file. `AGENTS.md` is the Codex entrypoint and is
not auto-loaded by Claude Code; the Claude-facing guidance lives in `.claude/`.

## Required Context

1. Invoke the `growth-team-analytics` skill for any non-trivial work in this
   repository. It routes to the task-specific rule files under
   `.claude/skills/growth-team-analytics/rules/`.
2. Read `docs/AGENTS.md` for project and domain orientation before planning or
   editing app code.
3. For non-trivial or unfamiliar app edits, use `docs/code-map.md` as the
   navigation aid.

## Hard Requirements

- Use `pnpm` only. Never use `npm`, `npx`, `yarn`, or `bun` in this repo.
- Never commit directly on `main`, never push to `origin/main`, and never
  bypass Git hooks (`--no-verify`, `-n`, or equivalents). These three are also
  enforced deterministically by the `PreToolUse` hook in
  `.claude/settings.json` (`.claude/hooks/git-guard.mjs`).
- Never write secrets, credentials, tokens, database URLs, or
  `BWS_ACCESS_TOKEN` into repository files. Sensitive values live in Bitwarden
  Secrets Manager or an OS keychain.
- Before running any manual ingest or upstream report-generating command,
  check the current time against the UTC cron definitions in `vercel.json`. If
  the command would start within 30 minutes before or after a scheduled cron,
  stop and ask the user whether to continue.
- Use the BWS-injected dev `DATABASE_URL` freely for local development,
  verification, migrations, seeds, and debugging. It targets a resettable dev
  database, not production. Production database writes must use the explicit
  `*:prod` wrappers and their safety prompts.
- Never modify anything under `.codex/`. That tree is the Codex-owned twin of
  `.claude/`; when aligning the two, port changes into `.claude/` only.

## Precedence

When instructions conflict, use this order:

1. Direct user instructions.
2. Repository safety and data invariants in `docs/AGENTS.md`.
3. Skill hard requirements in
   `.claude/skills/growth-team-analytics/SKILL.md`.
4. Task-specific rule files under
   `.claude/skills/growth-team-analytics/rules/`.
5. Advisory style preferences.

If a lower-priority rule conflicts with a higher-priority requirement, follow
the higher-priority requirement and briefly call out the conflict.

## Guidance Map

- `.claude/skills/growth-team-analytics/SKILL.md` - rule router and repo
  conventions; start here.
- `.claude/skills/git-proceed/SKILL.md` - complete branch-to-MR flow
  (`/git-proceed`).
- `.claude/skills/growth-team-analytics/workflows/` - MR review loop and
  system-level MR review.
