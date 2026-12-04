# Codex Specialist Agents

Project-scoped Codex specialists live in `.codex/agents/`. Start a new task
after pulling or changing these files so Codex rediscovers them.

All four specialists use `sandbox_mode = "read-only"` with approval prompts
disabled, disable web search, apps/connectors, remote plugins, and the currently
configured MCP surface, and prohibit database, BWS, build, test, and
state-mutating tool use in their developer instructions. Only `ui-verifier`
retains the read-only image viewer. The parent task can use the project
`growth-analytics` MCP server, but every specialist retains
`mcp_servers = {}`; adding the parent MCP does not silently widen a
specialist's approved surface.

The custom specialists are:

- `analytics-explorer`
- `ingest-safety-reviewer`
- `system-mr-reviewer`
- `ui-verifier`

Each specialist is a leaf agent: it completes the assigned task directly and
does not spawn, delegate, or coordinate subagents.

The main-agent contract and role-selection table live in
[`rules/specialist-agents.md`](../.agents/skills/growth-team-analytics/rules/specialist-agents.md).
The main agent remains the only write owner and runs at most three specialists
at once.

For `system-mr-reviewer`, the parent owns GitLab access and follows the
canonical
[metadata and ref preflight](../.agents/skills/growth-team-analytics/workflows/mr-review-loop.md#parent-metadata-and-ref-preflight).
The specialist receives exact MR metadata plus fetched source and target refs,
uses only local read-only Git inspection, and returns the preflight's bounded
blocker when the handoff is incomplete. It never retrieves MR data or requests
credentials, network access, or a wider sandbox.

## UI Verification Matrix

Use the smallest rows that cover the changed surface. Record `not applicable`
with a reason instead of silently skipping a row.

| Area                 | Required evidence                                                                                                                    |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Rendered result      | A stable route with expected data/copy and no overlap, clipping, unreadable text, broken spacing, or unintended layout shift.        |
| Interaction states   | Changed controls plus relevant hover, focus, pressed, loading, empty, error, and disabled states.                                    |
| Browser console      | No unexpected `console.error`; record the exact known exception and owner if one is accepted.                                        |
| Network and caching  | No unexpected failed response; verify relevant request status and `private, no-store` on protected document responses.               |
| Desktop viewport     | `1440x900` screenshot after the route reaches its stable state.                                                                      |
| Mobile viewport      | `390x844` screenshot for responsive or layout-sensitive changes; otherwise record why it is not applicable.                          |
| Repeatable artifacts | Playwright command, commit SHA, route and state, fixture/data source, screenshots, and retained trace for a failure or complex flow. |

Screenshots are inspection evidence, not proof by themselves. Pair them with
web-first assertions or explicit observations. For data-backed routes, use the
BWS-injected disposable development database and the existing `2099-*`
Playwright fixtures; never use production.

## Execution

1. Map changed components to routes and states using `app/routes.ts`, the route
   modules, and focused tests.
2. Run the narrowest existing Playwright spec. Use
   `bws run --shell /bin/bash -- 'pnpm test:e2e'` after loading the documented
   BWS bootstrap when the database-backed suite is required. The main agent
   owns this command and any database fixture lifecycle.
3. Inspect at `1440x900`, then use `page.setViewportSize()` or an equivalent
   Playwright project for `390x844` when the surface is responsive.
4. Observe browser `console` events and relevant response/request failures.
   Do not treat expected auth or intentionally mocked failures as regressions;
   identify them explicitly.
5. Capture stable-state screenshots. Retain a Playwright trace when a failure or
   multi-step interaction needs replay.
6. Re-run after fixes, then write one evidence record per route/state.

## Evidence Record

```md
### <route and state>

- Commit: `<sha>`
- Route: `<path and query>`
- Data/auth: `<fixture or environment; no secret values>`
- Viewports: `<width>x<height>`
- Assertions/interactions: <concise list>
- Console: <none, or exact accepted/failed observation>
- Network/cache: <status and relevant cache result>
- Artifacts: <screenshot or trace path, or not applicable>
- Result: pass | fail | blocked
- Limitations: <none, or exact missing state/evidence>
```

Do not paste raw console, network, test, or server logs into the evidence file.
Summarize bounded results and link artifacts when they are intentionally
retained.
