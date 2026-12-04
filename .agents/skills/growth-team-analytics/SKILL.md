---
name: growth-team-analytics
description: "growth-team-analytics repository tasks: application behavior, analytics domain logic, data, ingest, routes, tests, agent guidance, and GitLab merge requests."
---

# Growth Team Analytics

## Startup

When this repository is the active workspace:

1. Read `AGENTS.md`.
2. Read `docs/AGENTS.md` when the task touches application behavior, analytics
   domain logic, data, ingest, routes, or an unfamiliar project area.
3. Read only the rule files listed below that match the task.
4. For any non-trivial or unfamiliar app edit, read `docs/code-map.md` as the
   navigation aid for route boundaries, dashboard model logic, ingest lifecycle
   code, database invariants, and safe edit paths.
5. Prefer repo-local patterns over generic defaults.

## Rule Loading

Read when relevant:

- `rules/git.md` for branches, worktrees, commits, pushes, or merge requests.
- `rules/security-env.md` for environment files, credentials, BWS-backed
  commands, databases, or external services.
- `rules/typescript.md` for TypeScript or JavaScript implementation and review.
- `rules/react.md` for `.tsx`, React components, hooks, routes, or UI state.
- `rules/frontend-interactions.md` for clickable controls, buttons, tabs,
  toggles, menus, cards, drag/focus/cancel behavior, or cursor styling.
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
- `rules/specialist-agents.md` when a user or applicable workflow authorizes
  subagents, specialist analysis, or the UI-verification evidence contract.

Use the companion `find-docs` skill at `../find-docs/SKILL.md` for current
library, framework, SDK, API, CLI, or cloud-service documentation.

Use `workflows/git-proceed.md` when the user invokes `git-proceed` or asks for a
complete branch-to-MR flow.

Use `workflows/durable-execution.md` when a task needs a saved plan, task goal,
checkpoint, handoff, compaction, or conversation-independent resume.

Use `workflows/documentation-gardening.md` when the user requests a manual
documentation-gardening run or report.

Use `references/monthly-scorecard.md` when preparing the manual monthly Codex
scorecard.

Use the Pre-review Stabilization section of `workflows/mr-review-loop.md` before
the first `git-proceed` push, then use the remaining workflow after a GitLab MR
is created or updated. This repository treats stabilization and the post-MR
independent review loop as part of the normal branch-to-MR flow.

Use `workflows/harness-improvements.md` after an originating MR review loop
reveals consequential Codex feedback that may justify a separate harness-only
follow-up.

Use `workflows/system-mr-review.md` when the user asks for review of a GitLab
MR for this repository, especially when the requested review is architectural,
system-level, or intended as an independent checker after an implementation
thread opens an MR.

Use `workflows/agent-guidance-audit.md` when auditing or changing `AGENTS.md`,
`docs/AGENTS.md`, `.agents/skills/`, or agent-facing project guidance.

## Conflict Policy

- GitLab/MR and local `gitlab-mr` tooling beat generic GitHub/PR wording.
- Native interaction semantics beat immediate pointer handling when early firing
  would disrupt focus, drag, cancel, text selection, form behavior, or browser
  defaults.
- Type guards and runtime validation are required for app-owned unknown data.
  Third-party APIs may use safely imported library types when that is efficient
  and trustworthy.
- Repository facts, installed tooling, and compiler feedback beat stale prose.

## Analytics Tool Selection

- Use the `growth-analytics` MCP tools for current endpoint-backed daily
  summaries, attribution cells, channel targets, and ingest health when the
  local server is available. Check `ingest_health` before treating a reporting
  window as complete.
- Use repository inspection for metric definitions, data grain, query paths,
  implementation changes, and code review. The MCP adapter intentionally does
  not expose source code, schemas, raw SQL, or arbitrary database reads.
- Use the BWS-backed development database for implementation, tests,
  debugging, or a bounded analysis that the four approved MCP tools cannot
  answer. Never expand MCP into raw SQL or a write surface.
- Named read-only specialists keep `mcp_servers = {}` unless their own
  checked-in contract explicitly grants a tool. A parent task's MCP
  registration does not widen specialist access.

## Verification

Before finishing:

1. Confirm changed files comply with the relevant project rules.
2. Run the narrowest useful verification command for the change.
3. For agent-guidance changes, run `pnpm agent:check` plus the relevant
   Markdown/YAML formatting check.
