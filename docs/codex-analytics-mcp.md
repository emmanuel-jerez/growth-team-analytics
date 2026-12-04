# Codex Analytics MCP

The project-scoped `growth-analytics` MCP server gives the parent Codex task
four bounded, read-only tools:

| Tool               | Canonical HTTP endpoint             | Bound                     |
| ------------------ | ----------------------------------- | ------------------------- |
| `daily_summary`    | `/api/agent-tools/daily-summary`    | Inclusive UTC, ≤ 92 days  |
| `attribution_grid` | `/api/agent-tools/attribution-grid` | ≤ 92 days and ≤ 200 cells |
| `channel_targets`  | `/api/agent-tools/channel-targets`  | Effective-date lookup     |
| `ingest_health`    | `/api/agent-tools/ingest-health`    | 1–30 day lookback         |

The stdio process is an HTTP adapter only. It imports no database client, owns
no analytics query or formula, and returns each endpoint's validated data
unchanged under `structuredContent.data`. The text content is a short inventory
of the returned window, row count, truncation, or health state.

## Configuration and authentication

`.codex/config.toml` starts `pnpm mcp:analytics`, forwards
`AGENT_TOOLS_BASE_URL` and `AGENT_TOOLS_TOKEN_CODEX`, and allowlists only the
four tool names above. The token value is never stored in project
configuration.

- `AGENT_TOOLS_TOKEN_CODEX` is a dedicated bearer token in Bitwarden Secrets
  Manager and in the target app's Vercel environment.
- `AGENT_TOOLS_BASE_URL` is optional. It defaults to
  `http://127.0.0.1:5173` for the BWS-backed local app.
- Non-loopback targets must use HTTPS. URLs containing embedded credentials,
  query strings, or fragments are rejected before startup.

The token must be present in the environment inherited by the Codex process so
the checked-in `env_vars` forwarding can pass it to the stdio child. Use the
supported BWS/OS-keychain bootstrap for that parent process; never copy the
token into `.env`, `.env.local`, shell history, Codex configuration, or task
text. Start the local app through the existing `Start app` action or the
documented BWS-backed `pnpm dev` command so the endpoint process receives the
same consumer token.

After adding or rotating `AGENT_TOOLS_TOKEN_CODEX`, update both BWS and the
Vercel project environment, redeploy the endpoint, and restart the Codex task.
The general rotation procedure is in [`agent-tools.md`](./agent-tools.md).

## Tool selection

- Use MCP for current data already represented by the four canonical
  endpoints.
- Call `ingest_health` before treating a sparse daily window or attribution
  slice as complete.
- Inspect the repository for definitions, grain, formulas, query ownership, or
  implementation work.
- Use the BWS-backed development database for bounded implementation and
  verification needs that the approved tools cannot answer.
- Do not add raw SQL, arbitrary rows, write tools, or a remote MCP listener.

Project specialists intentionally keep `mcp_servers = {}`. Only the parent task
receives this registration unless a specialist's separate checked-in contract
is explicitly changed.

## Failure behavior

The adapter:

- sends only authenticated `GET` requests;
- refuses responses larger than 256 KiB;
- validates every successful endpoint envelope and tool-specific data shape;
- returns bounded authentication and transport failures without token values
  or raw diagnostics; and
- advertises every tool as read-only, non-destructive, idempotent, and
  closed-world.

If discovery fails, confirm the repository is trusted, start a new task after
pulling `.codex/config.toml`, and verify both environment variables are
available to the parent Codex process. If calls fail, check that the app is
running at the configured base URL and that the Codex consumer token is
configured on both sides.

Run `pnpm test:db:agent-tools` through the documented BWS wrapper for the
focused development-replica parity check. The command runs no ingest or
upstream report generation. Like every db entry point it goes through
`scripts/run-db-tests.ts`, so it applies pending Drizzle migrations and sweeps
the reserved test range on the target database before running its one file.
