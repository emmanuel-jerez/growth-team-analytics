# AGENTS.md — orientation for AI agents

> Read this first. Then read whichever of the linked docs your task touches.
> Keep this file terse: it is a map, not a tutorial.

## What this project is

Internal growth-team app that measures how **Meta** and **TikTok** ad spend
moves the needle on **Amazon** revenue for our DTC skincare line.

Funnel:

> User sees a Meta or TikTok ad → clicks through → buys on Amazon.

Per-platform ROAS is unreliable (each ad platform over-attributes). The app
reconciles three views:

- **Ad side** — daily spend + platform-attributed revenue per
  `(date, channel, country, product)`.
- **Amazon side** — actual Seller Central revenue, at two grains. The
  marketplace-wide daily total (the "Total Amazon Revenue" column in the
  legacy sheet) is hydrated into `daily_summary.total_amazon_revenue`, and
  the same Data Kiosk ingest also writes per-product/day rows to
  `daily_product_revenue` from mapped child ASINs.
- **MER** (Marketing Efficiency Ratio = total Amazon revenue / total ad spend)
  as the cross-channel sanity check that doesn't trust either platform's
  attribution. Computed at read time — see invariant 6.

Only **Meta** surfaces are visible on the dashboard today. TikTok is modeled
throughout the schema and the funnel code, but its dashboard tables and KPIs
stay hidden behind `DASHBOARD_VISIBLE_PLATFORMS` in
[`app/lib/attribution/attribution-funnel.ts`](../app/lib/attribution/attribution-funnel.ts)
until activation, and no TikTok ingest exists yet. Don't read TikTok's absence
from a page as missing data.

## Stack (one-liner)

React Router v7 (framework mode, SSR) on Vercel · Neon Postgres + Drizzle ORM ·
Clerk auth · Tailwind v4 · TypeScript strict · Vitest.

Full setup, scripts, conventions: [`README.md`](../README.md).

## Map of the repo

| Area         | Path                                                                                | What lives there                                                                                                                                                                                                              |
| ------------ | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| App code     | [`app/`](../app/)                                                                   | Routes, components, server code                                                                                                                                                                                               |
| DB schema    | [`app/lib/db/schema.ts`](../app/lib/db/schema.ts)                                   | Drizzle tables — single source of truth for the data model                                                                                                                                                                    |
| DB seeds     | [`app/lib/db/seed.ts`](../app/lib/db/seed.ts)                                       | Canonical product / channel / country slugs                                                                                                                                                                                   |
| Migrations   | [`app/lib/db/migrations/`](../app/lib/db/migrations/)                               | Versioned SQL — never edit by hand, generate via `pnpm db:generate`                                                                                                                                                           |
| Ingest       | [`app/lib/ingest/`](../app/lib/ingest/)                                             | Amazon SP-API, Amazon Attribution, URL-matched Meta spend, and Intelligems raw sync pipelines (`amazon-ingest.server.ts`, `attribution-ingest.server.ts`, `meta-url-matched-spend.server.ts`, `intelligems-ingest.server.ts`) |
| Ingest vocab | [`app/lib/ingest/ingest.types.ts`](../app/lib/ingest/ingest.types.ts)               | `IngestSource` union — same strings written to `ingest_runs.source`                                                                                                                                                           |
| Agent tools  | [`app/lib/agent-tools/`](../app/lib/agent-tools/)                                   | Query + auth helpers behind the four read-only `/api/agent-tools/*` endpoints; see [`docs/agent-tools.md`](./agent-tools.md)                                                                                                  |
| Codex skill  | [`.agents/skills/growth-team-analytics/`](../.agents/skills/growth-team-analytics/) | Canonical Codex rules and workflows for this repository.                                                                                                                                                                      |
| Code map     | [`docs/code-map.md`](./code-map.md)                                                 | Navigation guide for routes, dashboard model logic, ingest lifecycle, DB invariants, safe edit paths, and protected paths.                                                                                                    |
| Agent docs   | [`docs/`](./)                                                                       | This file + linked references below                                                                                                                                                                                           |

## Surfaces the app exposes

Signed-in pages, all mounted under `app/routes/protected.tsx` and all
`private, no-store` (invariant 9):

| Path                                  | Page                     | What it is for                                                                |
| ------------------------------------- | ------------------------ | ----------------------------------------------------------------------------- |
| `/`                                   | Amazon Revenue Dashboard | Daily Amazon revenue by month, with month totals and pending-day flags        |
| `/attribution`                        | Attribution dashboard    | Funnel tables and KPIs per `(channel, country, product)`                      |
| `/attribution/products`               | Attribution Products     | Per-ASIN Attribution PRODUCTS facts, promoted vs Brand Halo                   |
| `/unit-demand`                        | Unit Demand Dashboard    | Ordered units by sales channel plus editable demand forecasts                 |
| `/admin/url-mappings`                 | URL Mappings admin       | Destination + Meta ad-group URL mappings that drive URL-matched spend         |
| `/admin/url-mappings/coverage-review` | Coverage review          | Operator triage for unmapped and ambiguous Meta spend                         |
| `/admin/intelligems-url-tests`        | Intelligems URL Tests    | Split-test review and reconciliation; `/admin/cro-split-tests` redirects here |

A `/admin/url-mappings/coverage-ad-search` resource route serves that page's
lookups. Mutations are scope-gated on top of the sign-in requirement: `admin`
or `marketer` for URL mappings and Intelligems reconciliation, `admin` or
`unit_demand` for forecasts.

Routes outside the Clerk boundary carry their own auth. `sign-in/*` and
`robots.txt` are public. The six `api/cron/*` ingest routes and
`api/meta-token-health` require `Authorization: Bearer ${CRON_SECRET}` and
fail closed when it is unset; the four `api/agent-tools/*` read endpoints use
per-consumer bearer tokens; `api/webhooks/gitlab/neon-preview-cleanup` verifies
a GitLab signing token. `api/dev/server-cache-reset` 404s outside
`NODE_ENV=development`.

## Scheduled jobs

Every cron lives in [`vercel.json`](../vercel.json), which is the source of
truth invariant 10 sends you to. `pnpm agent:check` fails when the schedule and
route columns below stop matching it, so change both together. All times UTC:

| Schedule       | Route                                   | Ingest source                 |
| -------------- | --------------------------------------- | ----------------------------- |
| `0 0 * * *`    | `/api/cron/amazon-ingest`               | `amazon_spapi`                |
| `0 12 * * *`   | `/api/cron/attribution-products-ingest` | `amazon_attribution_products` |
| `0 13 * * *`   | `/api/meta-token-health`                | none — read-only token poll   |
| `30 13 * * *`  | `/api/cron/attribution-ingest`          | `amazon_attribution`          |
| `0 14 * * *`   | `/api/cron/meta-url-spend-ingest`       | `meta_ads`                    |
| `30 14 * * *`  | `/api/cron/northbeam-ingest`            | `northbeam`                   |
| `30 */6 * * *` | `/api/cron/intelligems-sync`            | `intelligems`                 |

The token poll writes no facts and opens no `ingest_runs` row. It runs an hour
before the Meta spend ingest so a dead system-user token is found before the
job that depends on it. Every route above raises an operational alert when it
fails — see [`docs/operational-alerts.md`](./operational-alerts.md). The Meta
spend route additionally proposes mappings for unmapped destination URLs on a
successful run — see [`docs/mapping-triage.md`](./mapping-triage.md).

Slot choice is constrained beyond avoiding collisions. The data-health watchdog
runs at 15:00 UTC and judges each source from its most recent run, so every
ingest cron must fire at least once before then —
`agent-definitions/schedule-guardrail.test.ts` fails for one that never does.
A daily cron therefore belongs before 15:00 UTC, which is why Northbeam's is at
14:30; a repeating one only needs one of its occurrences to land there, which
is how the six-hourly Intelligems sync also runs at 18:30.

## Linked agent references

- [`docs/campaign-naming-grammar.md`](./campaign-naming-grammar.md) —
  parsing contract for campaign + ad-group name strings, with edge cases
  reconciled against live campaigns and the DB seed.
- [`docs/data-model.md`](./data-model.md) —
  schema reference, fact-table grain, and the crosswalk from campaign-name
  tokens to DB columns.
- [`docs/agent-tools.md`](./agent-tools.md) — the four read-only
  `/api/agent-tools/*` endpoints: bounds, bearer tokens, and the data
  contract an agent must respect when narrating these numbers.
- [`docs/secrets.md`](./secrets.md) — where every credential lives, the
  `bws run --` pattern, and the Claude-specific `bws-guard` restriction.
- [`docs/amazon-advt-reference.md`](./amazon-advt-reference.md) — Amazon
  Advertising / Attribution account structure and identifiers.
- [`docs/amazon-attribution-products-runbook.md`](./amazon-attribution-products-runbook.md)
  — PRODUCTS ingest and CSV-import operations: backfill, health,
  reconciliation, rollback.
- [`docs/amazon-asin-backfill-runbook.md`](./amazon-asin-backfill-runbook.md) —
  ASIN → product mapping backfills via `product_external_ids`.
- [`docs/meta-url-matched-spend-runbook.md`](./meta-url-matched-spend-runbook.md)
  — URL-matched Meta spend: mappings, scheduled operation, and unmapped-spend
  investigation.
- [`docs/northbeam-ingest-runbook.md`](./northbeam-ingest-runbook.md) —
  Northbeam Data Export ingest: credentials, the scheduled run and what its
  window means, manual/backfill commands, the recorded discovery output for
  Beauty Co.'s account, and the export behaviours confirmed against real runs.
- [`docs/codex-analytics-mcp.md`](./codex-analytics-mcp.md) — the local
  read-only analytics MCP adapter over the agent-tools endpoints.
- [`docs/prod-write-scripts.md`](./prod-write-scripts.md) —
  required production-write patterns: interactive Bash wrappers for manual
  commands and the fail-closed Vercel deployment gate for automatic migrations
  and seeds.
- [`docs/dependency-policy.md`](./dependency-policy.md) —
  rules for adding / upgrading dependencies.
- [`docs/route-cache-policy.md`](./route-cache-policy.md) —
  protected routes must not return a public-cacheable `Cache-Control`.
  Enforced by a vitest guardrail; see invariant 9 below.
- [`docs/code-map.md`](./code-map.md) — where to find route boundaries,
  dashboard model logic, ingest lifecycle code, database invariants, and safe
  edit paths.
- [`docs/codex-specialist-agents.md`](./codex-specialist-agents.md) —
  project-scoped read-only Codex specialists plus the UI verification matrix
  and evidence format.
- [`docs/managed-agents.md`](./managed-agents.md) — checked-in Anthropic
  Managed Agent definitions (`agent-definitions/`), the
  `pnpm managed-agents:sync` flow, and the BWS keys involved. The sync never
  activates schedules; `pnpm managed-agents:deploy` owns the environment,
  vault, and scheduled deployments, and is the only surface that can arm or
  stop them. `pnpm managed-agents:audit` is the read-only check that live
  state still matches the definitions — a sync alone never reaches a running
  schedule, because a deployment pins its agent version at creation. It also
  checks the sentences that runbook writes about live state, so editing them
  means keeping their fixed forms; see §Claims this runbook makes about live
  state. Also holds the provisioned remote resource IDs (generated by the
  audit) and the verified live-API behaviour notes; read it before touching
  `agent-definitions/`.
- [`docs/operational-alerts.md`](./operational-alerts.md) — the incident
  ledger's first consumer: which scheduled jobs alert, what an alert is allowed
  to say, how a recovery is observed rather than predicted, and how the alerts
  relate to the watchdog's daily verdict in the same Slack channel.
- [`docs/mapping-triage.md`](./mapping-triage.md) — the ledger's second
  consumer: which unmapped destination URLs raise a proposal, how a mapping is
  drafted from the URL and when the assistant abstains instead, why approval
  stays a scope-gated human action, and how a recapture is observed.
- [`docs/claude-tag.md`](./claude-tag.md) — Claude Tag ad-hoc Q&A setup: the
  Slack Access bundle, its custom HTTP API connection using
  `AGENT_TOOLS_TOKEN_SLACK`, the single private-channel scope, and the domain
  skill in `agent-definitions/`.

## Glossary (must-know)

| Term                   | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **ASIN**               | Amazon Standard Identification Number — Amazon's per-product ID. The grain of `daily_product_revenue`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **MER**                | Marketing Efficiency Ratio = total Amazon revenue ÷ total ad spend. The cross-channel reconciliation metric. `daily_summary.mer` exists to hold it but no writer populates it today, so every surface derives MER at read time — see invariant 6.                                                                                                                                                                                                                                                                                                                                        |
| **ROAS**               | Return On Ad Spend = ad-attributed revenue ÷ ad spend. **Never stored** in fact tables — always computed in queries (see invariant below). Targets are stored per `(channel, country, product)` in `channel_targets`.                                                                                                                                                                                                                                                                                                                                                                    |
| **TOF / BOF**          | Top-of-funnel / bottom-of-funnel ad-group stages. Encoded in ad-group names.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| **Amazon Attribution** | Amazon's tag system that mints `fb.me/...`-style short links so off-Amazon ads can be tied to Amazon orders. **Meta uses it; TikTok in-feed does not; TikTok Instant Experience does** (invariant 7). That per-ad-type asymmetry is structural, not a bug.                                                                                                                                                                                                                                                                                                                               |
| **Channel**            | Ad platform (`meta`, `tiktok`). Lookup table keyed by slug.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| **Country**            | Destination market. Lookup table keyed by code (`USA`, `CAN`). See gotcha below: live campaigns use `CANADA` in name strings; the DB uses `CAN`.                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **Product**            | Internal SKU (`neck_cream`, `belly_cream`, ...). Lookup table keyed by slug.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| **Ingest source**      | One of `meta_ads`, `tiktok_ads`, `amazon_spapi`, `amazon_attribution`, `amazon_attribution_products`, `amazon_attribution_products_csv`, `amc`, `intelligems`, `northbeam`, `spend_reconciliation`, `manual`, `legacy_sheet`. Same vocabulary in code (`IngestSource`) and in `ingest_runs.source`. `spend_reconciliation` is an audit run, not an ingest: it writes no facts, only `daily_spend_coverage` evidence, and `partial` is an expected status for it. `amazon_attribution_products_csv` is operator-driven with no cron, so its runs age differently from every other source. |

## Project invariants (don't violate)

1. **ROAS is computed, never stored.** `ad_revenue / NULLIF(ad_spend, 0)` in
   queries. If you find yourself adding a `roas` column to a fact table, stop.
2. **Lookup PKs are slugs/codes, not surrogate IDs.** Fact-table queries read
   as `WHERE channel_slug = 'meta'`, no joins required for filters.
3. **Adding a new product / channel / country is one INSERT in
   [`seed.ts`](../app/lib/db/seed.ts), not a migration.** Same for new ingest
   sources — `ingest_runs.source` is free-form text on purpose.
4. **`channel_targets` uniqueness uses `NULLS NOT DISTINCT`.** A `NULL`
   `product_slug` is a real fallback row, not "any". Don't rewrite this to
   surrogate keys.
5. **The live `db` import is server-only.** Loaders, actions, route handlers,
   server modules, and explicit operational entrypoints such as
   `app/lib/db/seed.ts` may own it. Never import the live client from a client
   component or `.client.tsx` file.
6. **`daily_summary` keeps columns for daily totals even though they're
   derivable, but only `total_amazon_revenue` is written today.** Storing a
   derivable figure is intentional — it preserves what was recorded for that
   day even if upstream fact data later mutates. `total_ad_spend` and `mer`
   have no writer — only a hand edit can put a value in them, which is what
   the `reported` case below exists for. The dashboard and the agent-tools
   endpoints derive both at read time through
   `app/lib/attribution/daily-spend-reconciliation{.server,}.ts`, which
   labels each value `reported`, `resolved`, or `unknown`. Never read those
   two columns raw, and never narrate a derived total as an unqualified
   cross-channel figure: the reconciliation scope is Meta/USA only.
7. **TikTok in-feed ads have no Amazon Attribution links; TikTok Instant
   Experience ads do.** In-feed TikTok routes app-to-Amazon directly with
   no tag and reconciles via MER only. TikTok Instant Experience ads
   route through a TikTok-hosted landing page with an Attribution-tagged
   Amazon link, and feed `daily_attribution_performance` like Meta
   (channel slug `tiktok`). Reconciliation logic should expect both
   click-level and MER-level signal for TikTok.
8. **BRB belongs in the ROAS numerator for any Attribution-backed
   channel.** Reads MUST go through
   `daily_attribution_revenue.revenue_with_brb`, never compute
   `attributed_sales / ad_spend` directly against
   `daily_attribution_performance`. The view encodes
   `COALESCE(attributed_sales, 0) + COALESCE(brb_bonus_amount, 0)` so a
   missing BRB row never zeros out a real sale.
9. **Protected routes must not be edge-cacheable.** Any route mounted
   under `app/routes/protected.tsx` must export a `headers` function that
   returns `Cache-Control: private, no-store` — never omit `headers`, and
   never return `s-maxage`, `public`, or `stale-while-revalidate`. Vercel's
   edge cache will otherwise serve rendered HTML to logged-out visitors before
   Clerk middleware runs. See
   [`docs/route-cache-policy.md`](./route-cache-policy.md); enforced by
   `app/routes/protected-route-cache.test.ts`.
10. **Manual ingest/report runs must avoid cron windows.** Before Codex runs
    any manual ingest command or upstream report-generating command, it must
    check the current time against the cron definitions in
    [`vercel.json`](../vercel.json) and the corresponding
    `app/routes/api.cron.*.ts` route modules. If the manual command would start
    within 30 minutes before or after any scheduled cron time, Codex must stop
    and ask the user whether to continue. This protects the scheduled jobs from
    upstream API rate limits.
11. **Vercel React Router route config must be parser-visible.** For
    Vercel-specific route settings such as `maxDuration`, keep
    `export const config = { ... }` as a direct exported object literal in the
    route module. Do not wrap it with `as const`, reference another constant, or
    compute the value; `@vercel/static-config` may miss it and Vercel will use
    the default function settings. Verify duration changes after `pnpm build`
    by checking `.vercel/react-router-build-result.json`, or run
    `pnpm vercel:check-cron-config` for the cron route guardrail.

## Task conventions

Load the matching files under
`.agents/skills/growth-team-analytics/rules/` for implementation conventions,
verification requirements, Git workflow, and environment safety. The skill's
routing table is the canonical index; this domain guide intentionally does not
repeat those task-level rules.

## Gotchas an agent will hit

1. **Country code mismatch.** Campaign-name strings use `CANADA`
   (e.g. `NECKCREAM_META_CANADA_20260203`); the DB uses `CAN`. The parser
   must normalize. See [`docs/campaign-naming-grammar.md`](./campaign-naming-grammar.md#country).
2. **TikTok platform token can be multi-word.** Live campaigns include
   `NECKCREAM_TIKTOK_INSTANT_EXPERIENCE_USA_20260220` — `TIKTOK_INSTANT_EXPERIENCE`
   is one logical platform that normalizes to channel slug `tiktok`. Don't
   split on `_` and assume position.
3. **Two campaign-name styles coexist.** Amazon Attribution uses underscores
   (`NECKCREAM_META_USA_20260203`). The Meta UI ("FB Report Campaign Name")
   uses dash-separated human form (`Neck Cream - TOF - English - Meta - USA`).
   Both must round-trip into the same `(product, channel, country, ...)` tuple.
4. **Influencer traffic is Attribution-backed and rolls into product
   totals.** Current Amazon ADVT influencer campaigns have their own Amazon
   Attribution links; their Attribution ad-group names carry a whole-word
   `INFLUENCER` token. Confirmed influencer URL mappings join the regular
   `meta / USA / <product>` bucket (so influencer spend is part of
   Meta/product totals and the MER denominator) under a dedicated
   influencer canonical ad-group key — there is no `meta_influencer`
   channel or persisted sub-channel attribute. The Attribution dashboard
   derives a reporting-only Influencer bucket from the ad-group label
   (`attribution-funnel-temperature.ts`). The Meta UI suffix
   `Influencer campaign` still parses to `isInfluencer: true`, and
   unstructured influencer campaign names still drop at parse, but do not
   describe structured Amazon ADVT influencer campaigns as excluded by
   design.
5. **Product list in the world ≠ product list in seeds.** Live campaigns
   may run for SKUs that aren't yet in [`seed.ts`](../app/lib/db/seed.ts),
   and seeds may include SKUs that don't yet have campaigns. Treat
   [`seed.ts`](../app/lib/db/seed.ts) as the canonical product list and
   reconcile against live campaigns when ingest lands — the parser must
   fail loudly on unknown product tokens (see
   [`campaign-naming-grammar.md`](./campaign-naming-grammar.md)).
6. **Amazon ingest and URL-matched Meta spend ingest are live.** Amazon SP-API
   (`amazon-ingest.server.ts`) and Amazon Attribution
   (`attribution-ingest.server.ts`) write through their ingest pipelines.
   URL-matched Meta spend (`meta-url-matched-spend.server.ts`) writes matched
   rows to `daily_ad_performance`; broader Meta/TikTok ingest remains pending.
