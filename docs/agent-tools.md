# Agent tool endpoints

Read-only HTTP endpoints under `app/routes/api.agent-tools.*.ts` that expose
dashboard data to authenticated agent consumers: Anthropic Managed Agents,
Claude Tag in Slack, and the local Codex analytics MCP adapter. They wrap the
same model helpers and tables the dashboard uses, including the dashboard's
read-time spend reconciliation.

## Endpoints

All endpoints are `GET`, return the shared envelope
`{ success, data? , error? }`, and set `Cache-Control: private, no-store`
on every response (success and failure) per `docs/route-cache-policy.md`.

| Path                                | Purpose                                                                                                               | Params                                                                                   |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `/api/agent-tools/daily-summary`    | Per-day `daily_summary` rows with reconciled spend/MER, plus window totals and window MER                             | `since`, `until` (ISO dates, ≤ 92 days)                                                  |
| `/api/agent-tools/attribution-grid` | BRB-inclusive revenue, spend, and computed ROAS per `(channel, country, product)` cell                                | `since`, `until` (≤ 92 days); optional `channel`, `country`, `product`                   |
| `/api/agent-tools/channel-targets`  | Effective `channel_targets` rows with the `NULLS NOT DISTINCT` product fallback                                       | optional `channel`, `country`, `product` (needs both others), `date` (default today UTC) |
| `/api/agent-tools/ingest-health`    | Latest/problem `ingest_runs`, Attribution PRODUCTS health, Meta token health, and Meta URL-spend coverage diagnostics | optional `days` lookback (default 7, max 30)                                             |

Domain invariants are enforced inside the implementations
(`app/lib/agent-tools/`), not in agent prompts: ROAS is always computed,
Attribution-backed revenue always reads `daily_attribution_revenue`
(`revenue_with_brb`), and responses are bounded (row/cell caps, range caps) so
they stay compact for LLM consumption. The bounds double as the abuse
backstop for these internet-reachable endpoints.

`channel`, `country`, and `product` filters are validated against the
lookup tables (`channels`, `countries`, `products` — seeded from
`app/lib/db/seed.ts`). An unknown value (for example `CANADA` instead of
country code `CAN`) returns a 400 listing the valid vocabulary instead of an
empty 200 an agent could misread as "no data".

The attribution grid covers rows whose campaign names parsed into a full
`(channel, country, product)` cell. Attribution revenue from unparsed
campaign names has NULL dimensions and is excluded, matching the dashboard
funnel — grid totals are not exhaustive of all Attribution revenue.

A grid cell with spend but no Attribution rows reports `revenueWithBrb: 0`
and `roas: 0`. That is "no Attribution signal", not "the ads returned
nothing" — TikTok in-feed ads structurally have no Attribution links and
reconcile via MER only, and unmatched Meta spend behaves the same way.
Agent prompts must not narrate `roas: 0` as zero return without checking
whether the channel carries Attribution signal at all.

The daily-summary `days` array is sparse: a date with no `daily_summary`
row is absent, not present with nulls. Agents narrating per-day figures must
compare `days.length` against the requested range (and consult
`ingest-health`) before treating the window as complete.

`daily-summary` applies the dashboard's read-time spend reconciliation
(`app/lib/attribution/daily-spend-reconciliation{.server,}.ts`) rather than
returning the raw stored columns, which no writer populates today. Its
per-day `totalAdSpend` and `mer` follow the same precedence the dashboard
uses: a recorded value wins (`reported`), otherwise the value is derived from
complete in-scope `daily_ad_performance` facts (`resolved`), otherwise it stays
null (`unknown`). Every one of those values ships with a
`totalAdSpendAvailability` / `merAvailability` label, and `unknown` means
hidden, never 0.

The reconciliation scope is `SPEND_RECONCILIATION_SCOPE` — Meta/USA only —
so a resolved "total" is **mapped Meta/USA ad spend** and the efficiency is
**Amazon revenue ÷ mapped Meta/USA spend**, not unqualified cross-channel MER.
The response states this in `spendScope` (`label` plus the
`(channelSlug, countryCode)` pairs). `describeSpendScope` derives that label
from the scope constant beside it in `daily-spend-reconciliation.ts`, and the
dashboard's own labels in `app/routes/attribution.metrics.ts` interpolate the
same phrase, so widening the scope reworks every surface's wording at once
instead of leaving one of them describing a narrower denominator. Agent prompts
must quote the label alongside any spend or efficiency figure.

Window totals mirror the dashboard range KPI by pairing numerator and
denominator to the same dates. `totals.totalAdSpend` and
`totals.amazonRevenueWithResolvedSpend` cover only the
`totals.spendCoveredDays` returned days whose spend resolved, while
`totals.totalAmazonRevenue` covers every returned day. Consequently
`totals.mer` is deliberately **not**
`totals.totalAmazonRevenue / totals.totalAdSpend`; a consumer narrating the
window should say how many of the returned days the efficiency figure covers.

The matched-dates pairing itself lives in `matchResolvedSpendToDates`
(`daily-spend-reconciliation.ts`), shared with the dashboard range KPI in
`app/routes/attribution.tsx`, so the two surfaces cannot define "covered"
differently — people compare the numbers they publish side by side.

Each day also carries `isPending`, from the same `markPendingRows` boundary the
dashboard uses: `true` means the date is inside Amazon's ~72h Sales & Traffic
restatement window and may still be revised. On a healthy day the newest
returned day is pending, so an agent quoting it must say so or it will
contradict itself the next morning — but after an ingest outage the newest day
can be old enough to have settled, so consumers must read the field rather than
infer it from position.

The `days` array remains sparse over `daily_summary` dates: a date carrying
in-scope spend facts but no revenue row does not appear here — that grain
belongs to `attribution-grid`.

When the attribution grid returns `truncated: true`, cells were dropped from
the end of an alphabetical `(channel, country, product)` sort — there is no
pagination. Agents should narrow the `channel`/`country`/`product` filters
or shorten the date range and re-query rather than summarize a truncated
grid.

`problemRuns` is capped at the 50 newest failed runs and partial runs except
`spend_reconciliation`: its `partial` status is expected while trailing dates
are uncovered, so it remains visible only in `latestRunsBySource`. Exactly 50
entries means "at least 50", so agents should report it as a lower bound and
rely on `latestRunsBySource` for per-source status during a long outage.

Absence from `latestRunsBySource` means "no run started inside the lookback
window", not "source does not exist". A watchdog that needs to distinguish a
stopped cron from a never-configured source should widen `days` (up to 30)
and compare against the ingest source vocabulary in
`app/lib/ingest/ingest.types.ts`.

The `ingest-health` response's `metaUrlSpendCoverage` block summarizes the
most recent Meta URL-spend ingest run that produced diagnostics, which may
predate the requested lookback window; its `asOf` timestamp says when those
diagnostics were recorded. Agents must treat older `asOf` values as stale
coverage, not current coverage.

The `attributionProducts` block is source-specific and not limited by the
generic `days` lookback. It reports the newest PRODUCTS attempt, the latest
success/source-as-of, requested and observed ranges, stored row counts, and
distinct advertiser plus exact advertiser/campaign counts. `partial` means the
newest attempt failed or the successful run's audit count no longer agrees
with its facts; `stale` means the last complete snapshot is older than 48
hours. It never exposes authenticated payloads or ingest error text.

The endpoints perform no writes. v1 uses the shared `db` client; read-only
safety is behavioral and covered by tests. A dedicated read-only Neon role is
a later hardening step.

## Authentication

`Authorization: Bearer <token>`, verified with a constant-time comparison.
Never Clerk session auth, never unauthenticated; the guard fails closed when
no token is configured.

One token per consumer so each can be rotated or revoked independently:

- `AGENT_TOOLS_TOKEN_MANAGED` — Anthropic Managed Agents (scheduled briefing
  and watchdog).
- `AGENT_TOOLS_TOKEN_SLACK` — Claude Tag (Slack) Access bundle. Setup and the
  channel-scoping decision live in [`docs/claude-tag.md`](./claude-tag.md).
- `AGENT_TOOLS_TOKEN_CODEX` — local Codex `growth-analytics` MCP adapter.

Token values live in Bitwarden Secrets Manager and the Vercel project env.
Never write token values into repository files.

The Codex adapter and its operator workflow are documented in
[`codex-analytics-mcp.md`](./codex-analytics-mcp.md). The adapter delegates to
these endpoints over HTTP and owns no database query or analytics formula.

## Rotation procedure

To rotate (or revoke) one consumer's token without touching the others:

1. Generate a new random token, e.g. `openssl rand -hex 32`.
2. Update the corresponding secret in Bitwarden Secrets Manager.
3. Update the same variable in the Vercel project env and redeploy so the
   running functions pick it up.
4. Update the consumer's credential (the Managed Agent vault credential,
   Claude Tag Access bundle, or Codex parent environment) to the new value.
   For `AGENT_TOOLS_TOKEN_MANAGED` the credential lives in an Anthropic vault
   and its value is write-only, so it cannot be read back or edited in place:
   archive the credential in the Anthropic console, then re-run
   `pnpm managed-agents:deploy -- --yes`, which recreates it from BWS. See
   [`docs/managed-agents.md`](./managed-agents.md).
5. Verify the old token is rejected (401) and the new token succeeds against
   `/api/agent-tools/ingest-health`.

To revoke a consumer entirely, remove its variable from the Vercel env and
BWS; the guard only accepts tokens that are actually configured.

The guard does not log which consumer's token matched, so rotation
verification is behavioral (old token 401s, new token succeeds) rather than
log-based. Per-consumer request logging is a follow-up if abuse tracing or
rate limiting becomes necessary.
