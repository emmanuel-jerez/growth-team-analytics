---
name: growth-team-analytics
description: Use when working in the growth-team-analytics repository. Loads the project rules, domain orientation, and repository workflows so Claude follows repo conventions, domain invariants, and GitLab workflows.
---

# Growth Team Analytics

## Startup

When this repository is the active workspace:

1. Read `AGENTS.md`.
2. Read `docs/AGENTS.md`.
3. Read the rule files listed below that match the task.
4. For any non-trivial or unfamiliar app edit, read `docs/code-map.md` as the
   navigation aid for route boundaries, dashboard model logic, ingest lifecycle
   code, database invariants, and safe edit paths.
5. Prefer repo-local patterns over generic defaults.

## Rule Loading

Always read:

- `rules/git.md`
- `rules/security-env.md`
- `rules/typescript.md`

Read when relevant:

- `rules/react.md` for `.tsx`, React components, hooks, routes, or UI state.
- `rules/frontend-interactions.md` for clickable controls, buttons, tabs,
  toggles, menus, cards, date pickers or date-range filter fields,
  drag/focus/cancel behavior, or cursor styling.
- `rules/file-structure.md` for creating, moving, or reorganizing files.
- `rules/styling.md` for `className`, Tailwind, or component styling.
- `rules/playwright-visual.md` for frontend/UI/styling work where rendered
  layout, interaction feedback, or responsive behavior could change.
- `rules/route-modules.md` for React Router route modules, loaders, actions,
  headers, route composition, protected route caching, or cron route config.
- `rules/api-routes.md` for API routes and request handlers.
- `rules/testing.md` for tests, specs, snapshots, Playwright, or failing tests.
- `rules/db-ingest.md` for database, schema, migrations, analytics, or ingest.
- `rules/docs-plans.md` for README, docs, setup notes, implementation
  planning, saved plans, or examples.
- `rules/observability-sentry.md` for production errors, Sentry issues or
  events, crash reports, or "what is failing in production" questions.

Use the `find-docs` skill (`.claude/skills/find-docs/SKILL.md`) to retrieve
up-to-date library, framework, SDK, or CLI documentation via the Context7 CLI
(`ctx7`) before answering API or configuration questions from training data.

Use the `git-proceed` skill (`.claude/skills/git-proceed/SKILL.md`) when the
user invokes `git-proceed` or asks for a complete branch-to-MR flow.

Use `workflows/mr-review-loop.md` after a GitLab MR is created or updated by
`git-proceed`. This repository treats the post-MR independent review loop as
part of the normal branch-to-MR flow.

Use `workflows/system-mr-review.md` when the user asks Claude to review a
GitLab MR for this repository, especially when the requested review is
architectural, system-level, or intended as an independent checker after an
implementation session opens an MR.

## Conflict Policy

- GitLab/MR and local `gitlab-mr` tooling beat generic GitHub/PR wording.
- Native interaction semantics beat immediate pointer handling when early firing
  would disrupt focus, drag, cancel, text selection, form behavior, or browser
  defaults.
- Type guards and runtime validation are required for app-owned unknown data.
  Third-party APIs may use safely imported library types when that is efficient
  and trustworthy.
- Repository facts, installed tooling, and compiler feedback beat stale prose.

## Hard Requirements

- Use `pnpm` only.
- Never bypass Git hooks.
- Never commit directly on `main` or push to `origin/main`.
- Never write secrets, credentials, tokens, database URLs, or `BWS_ACCESS_TOKEN`
  into repository files.
- Use the BWS-injected dev `DATABASE_URL` freely for local development,
  database-backed verification, route rendering, Playwright checks, migrations,
  seeds, and debugging when those commands need a real database. The BWS dev
  database is not production and can be reset from production.
- Keep Claude-facing project rules in `AGENTS.md` and `.claude/`.
- Keep agent-facing guidance in `AGENTS.md`, `docs/`, and
  `.claude/skills/growth-team-analytics/rules/`.

## Verification

Before finishing:

1. Confirm changed files comply with the relevant project rules.
2. Run the narrowest useful verification command for the change.
3. If the change affects only agent instructions or docs, at minimum read the
   changed files back and run a lightweight Markdown/YAML sanity check.
