# Specialist Agents

Use project specialists only when the user directly requests subagents or an
applicable repository workflow requires them.

## Ownership

- The main agent owns requirements, decisions, implementation, Git and database
  state, final verification, and the user response.
- Every specialist is a leaf agent. Complete the assigned task directly; do not
  spawn, delegate, or coordinate subagents.
- Specialists are read-only evidence gatherers. Their checked-in
  `sandbox_mode = "read-only"` and disabled approval prompts are safety
  boundaries, not permission for the parent to delegate writes through another
  route.
- Run at most three specialists concurrently. Batch a fourth role after one
  finishes.
- Never delegate parallel writes to generated files, migrations, lockfiles,
  snapshots, database state, Git state, or any shared artifact.
- A specialist request for a write, secret, production action, or wider scope
  returns to the main agent for a decision. Do not relax the specialist
  contract to finish the task.

## Selection

| Agent                    | Use for                                                                       |
| ------------------------ | ----------------------------------------------------------------------------- |
| `analytics-explorer`     | Metric definitions, grains, coverage, schema-to-query paths, and caveats.     |
| `ingest-safety-reviewer` | Cron, auth, idempotency, source validation, wrappers, audit, and redaction.   |
| `ui-verifier`            | Route/state mapping plus browser and Playwright evidence.                     |
| `system-mr-reviewer`     | The fetched source branch under the existing system-level GitLab MR workflow. |

Do not use a specialist for an ordinary local search that the main agent can
complete without polluting task context.

For `system-mr-reviewer`, the main agent follows the canonical
[parent metadata and ref preflight](../workflows/mr-review-loop.md#parent-metadata-and-ref-preflight).
The prompt supplies the exact MR metadata and fetched source and target refs;
the specialist never retrieves them or requests network, secret, or broader
sandbox access. An incomplete handoff returns the bounded blocker defined by
that preflight.

## Delegation Contract

Give every specialist:

1. a bounded question and explicit non-goals;
2. the absolute repository or worktree path and relevant source/target refs;
3. the exact rules or workflow to apply;
4. a reminder that the checkout and all external systems are read-only; and
5. the evidence format below.

When starting a named project specialist, use a context-minimized fork rather
than a full-history fork. The installed Codex client rejects an explicit custom
agent type on a full-history fork because that fork inherits the parent agent
type.

The specialist response must be a summary, not raw logs:

```text
Scope:
Evidence:
- path:symbol — observation
Invariants checked:
Unknowns or limitations:
Verdict:
```

Keep evidence attributable to a file, symbol, route, viewport, commit, or
command result. The main agent rechecks consequential claims before acting.

## UI Verification

Apply the matrix and evidence format in
[`docs/codex-specialist-agents.md`](../../../../docs/codex-specialist-agents.md).
The UI specialist maps routes and may observe a safe URL; the main agent starts
servers, prepares disposable data, runs Playwright, owns screenshots and traces,
and decides whether verification is complete.
