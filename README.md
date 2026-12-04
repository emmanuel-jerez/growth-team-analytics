# Growth Team Analytics (Amazon × Meta/TikTok)

## What this is

An internal web app for the Beauty Co. growth team. It shows how much Amazon
revenue our Meta (Facebook/Instagram) and TikTok ads bring in for products like
Neck Cream, Belly Cream and Eye Gel.

## Why it exists

The path we care about is:

> A shopper sees a Meta or TikTok ad → clicks it → buys on Amazon.

Each ad platform reports its own results, and each one tends to take too much
credit. So the platform's own **ROAS** (return on ad spend: revenue divided by
ad cost) is not reliable on its own. This app puts the ad numbers next to the
real Amazon sales numbers, so the team can judge ads against what was actually
sold.

## What you get

- **Signed-in dashboards** (Google sign-in) for the growth team:
  - **Amazon Revenue** (home page): daily Amazon revenue by month, with month
    totals and flags for days whose data is not final yet.
  - **Attribution**: ad spend, ad-driven revenue and ROAS by channel, country
    and product. "Attribution" means deciding which ad gets credit for a sale.
  - **Attribution Products**: per-product Amazon Attribution results, split
    into sales of the advertised product and sales of other products from the
    same brand ("brand halo").
  - **Unit Demand**: units ordered by sales channel, plus editable demand
    forecasts.
  - **Admin pages**: link ad landing-page URLs to products (URL mappings),
    review ad spend that is not linked yet, and review Intelligems split tests
    (A/B tests of page versions).
- **MER** (Marketing Efficiency Ratio = total Amazon revenue ÷ total ad
  spend). This is a whole-business check that does not trust any one
  platform's credit claims.
- **Slack messages** in a private analytics channel:
  - a weekly growth briefing every Monday, written by an AI agent;
  - a daily data-health check that flags missing or late data;
  - alerts when a scheduled data job fails (silent on healthy days);
  - suggested URL mappings for ad spend that is not linked to a product yet;
  - answers to ad-hoc questions asked in that channel.

Today only Meta appears on the dashboards. TikTok is planned: the app is built
to hold its data, but TikTok data is not collected yet.

## How it works

1. Scheduled jobs pull data every day from Amazon (sales and attribution),
   Meta (ad spend), Northbeam (a cross-channel attribution tool) and
   Intelligems (split-test setup).
2. The jobs save that data in the app's database and log each run, so missing
   or failed runs are visible.
3. The dashboards read the database and calculate ROAS and MER on the fly.
4. AI agents read the same numbers through read-only connections and post the
   briefing, health checks and answers to Slack.
5. Team members with the right access can edit URL mappings, split-test
   reviews and demand forecasts in the admin pages.

---

## For developers

Deeper references live in [`docs/`](docs/). Start with
[`docs/AGENTS.md`](docs/AGENTS.md) (domain orientation, invariants, scheduled
jobs table) and [`docs/code-map.md`](docs/code-map.md).

### Stack

- React Router v7 (framework mode, SSR) on Vercel
- Neon Postgres + Drizzle ORM (`@neondatabase/serverless` HTTP driver)
- Clerk auth, Tailwind v4, shadcn/ui, Base UI
- TypeScript, ESLint, Prettier, Vitest, Playwright

### Getting started

```bash
pnpm install
bws run -- pnpm dev   # http://localhost:5173
```

### Secrets and environment variables

**Secrets live in Bitwarden Secrets Manager (BWS), never in `.env` files.**
Prefix every command that needs secrets with `bws run --`. It injects them into
that one process only. Full setup (machine account, keychain storage,
rotation) is in [`docs/secrets.md`](docs/secrets.md).

`.env.local` is committed and holds only non-sensitive config: API versions,
region codes, marketplace IDs, public OAuth client IDs. It is the only local
env file the tooling reads. `node --env-file=.env.local` does not override
existing env vars, so BWS values always win.

Required from BWS for local dev:

- `DATABASE_URL`: Neon **pooled** connection string for your per-MR dev branch
- Clerk dev keys: `VITE_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`
- SP-API: `AMAZON_LWA_CLIENT_SECRET`, `AMAZON_LWA_REFRESH_TOKEN`
- Amazon Ads: `AMAZON_ADS_CLIENT_SECRET`, `AMAZON_ADS_REFRESH_TOKEN`
- `META_ACCESS_TOKEN`
- `INTELLIGEMS_ACCESS_TOKEN`
- Northbeam: `NORTHBEAM_API_KEY`, `NORTHBEAM_DATA_CLIENT_ID`

Production env vars are managed in the Vercel dashboard (source of truth for
prod).

Where env vars are read:

- App-wide vars go through
  [`app/lib/env/env.server.ts`](app/lib/env/env.server.ts). It validates with
  Zod, loads `.env.local` for tooling, and validates lazily on first read.
- Vars that belong to one integration are checked where they are used, so an
  ingest CLI does not fail on a dashboard-only var. Examples:
  [`amazon-spapi-client.server.ts`](app/lib/ingest/amazon-spapi-client.server.ts)
  (Zod schema) and
  [`app/lib/agent-tools/auth.server.ts`](app/lib/agent-tools/auth.server.ts)
  (fail-closed bearer-token check).
- When adding a var: put it in `serverEnvSchema` if the server needs it
  generally; otherwise check it where it is consumed. Do not read
  `process.env` inline.

### Production writes

Every production write goes through an interactive `:prod` wrapper. The
wrapper prompts for the prod `DATABASE_URL` (hidden, never saved) and runs one
short-lived process. The run is then gated on `INGEST_TARGET=prod`, a host
allowlist match and a typed `WRITE PROD` confirmation on a TTY. Wrappers:

`amazon:ingest:prod`, `attribution:ingest:prod`,
`attribution:products:ingest:prod`, `attribution:products:import-csv:prod`,
`meta:url-spend:ingest:prod`, `northbeam:ingest:prod`, `intelligems:sync:prod`,
`intelligems:reconciliation:rollout:prod`, `db:migrate:prod`, `db:seed:prod`.

See [`docs/prod-write-scripts.md`](docs/prod-write-scripts.md).
`pnpm attribution:spend-coverage:backfill` is dev-only; it has no production
wrapper yet.

### Database

Schema: [`app/lib/db/schema.ts`](app/lib/db/schema.ts). Full reference:
[`docs/data-model.md`](docs/data-model.md).

Lookup tables (`products`, `channels`, `countries`) use slug/code primary keys.
Adding a new product or market is one INSERT, no migration.

Main tables:

- `daily_summary`: one row per day. Total Amazon revenue, total ad spend, MER,
  contribution margin, ASIN-vs-overall diffs, notes. Stored so the recorded
  figure survives later upstream changes.
- `daily_product_revenue`: Amazon revenue per product per day,
  PK `(date, product_slug)`.
- `daily_ad_performance`: ad spend + platform-attributed revenue per
  `(date, channel, country, product)`. ROAS is computed in queries, never
  stored.
- `daily_attribution_performance`: Amazon Attribution PERFORMANCE facts. ROAS
  reads must use the `daily_attribution_revenue` view, which adds the Brand
  Referral Bonus (BRB). See invariant 8 in [`docs/AGENTS.md`](docs/AGENTS.md).
- `daily_attribution_product_performance`: Amazon Attribution PRODUCTS facts
  per profile-local day, ad group, publisher, external ASIN and
  promoted/brand-halo type.
- `daily_attribution_product_csv_performance`: audited manual Campaign CSV
  totals, kept apart from API facts (no conversion-type split or units).
- `daily_northbeam_ad_performance`: Northbeam ad-level export, joinable to Meta
  by platform ad ID.
- `channel_targets`: time-versioned ROAS targets per
  `(channel, country, product_slug)`. `product_slug = NULL` is a fallback row;
  uniqueness uses `NULLS NOT DISTINCT`.
- `ingest_runs`: audit log for ingest jobs. `status` is CHECK-constrained;
  `source` is free text matching `IngestSource` in
  [`ingest.types.ts`](app/lib/ingest/ingest.types.ts). Indexed on
  `(source, started_at DESC)`.

MER is derived at read time, not stored (invariant 6).

```bash
pnpm db:migrate      # apply versioned SQL from app/lib/db/migrations
pnpm db:migrate:prod # interactive prod wrapper
pnpm db:deploy:prod  # Vercel-only: migrate + additive seeds before a prod build
pnpm db:seed         # idempotent: products, channels, countries, channel_targets
pnpm db:seed:prod    # interactive prod wrapper
pnpm db:generate     # after editing schema.ts; commit the generated SQL
pnpm db:studio       # ad-hoc inspection
```

- Ship schema changes with `db:generate` + `db:migrate`. `pnpm db:push` is for
  local prototyping only.
- `db:migrate`, `db:migrate:prod`, `db:deploy:prod` and the
  `migration-validation` CI job run drizzle-kit through
  [`drizzle-kit-migrate.server.ts`](app/lib/db/drizzle-kit-migrate.server.ts).
  It stops if drizzle-kit picks a driver other than `pg`, because drizzle-kit
  picks its driver from what is installed. See
  [`docs/dependency-policy.md`](docs/dependency-policy.md).
- Import `db` from `~/lib/db` **only in server code** (loaders, actions, route
  handlers), never in client components.

### Data jobs (ingest)

Code lives in [`app/lib/ingest/`](app/lib/ingest/). Schedules are in
[`vercel.json`](vercel.json) (UTC); [`docs/AGENTS.md`](docs/AGENTS.md#scheduled-jobs)
has the full table. Cron routes require `Authorization: Bearer ${CRON_SECRET}`
and fail closed when it is unset. Every scheduled job raises an
[operational alert](docs/operational-alerts.md) on failure.

`IngestSource` values: `meta_ads`, `tiktok_ads`, `amazon_spapi`,
`amazon_attribution`, `amazon_attribution_products`,
`amazon_attribution_products_csv`, `amc`, `intelligems`, `northbeam`,
`spend_reconciliation`, `manual`, `legacy_sheet`. `tiktok_ads` and `amc` are
reserved for planned work. `spend_reconciliation` writes coverage evidence,
not facts.

Ingest scripts load non-sensitive vars from `.env.local`; run them with
`bws run -- pnpm <script>`.

| UTC schedule   | Job                                   | Notes |
| -------------- | ------------------------------------- | ----- |
| `0 0 * * *`    | Amazon Data Kiosk (`amazon_spapi`)    | US Sales & Traffic; restates a trailing window |
| `0 12 * * *`   | Attribution PRODUCTS                  | Restates the latest 30 complete days |
| `0 13 * * *`   | Meta token health                     | Read-only check; no ingest row |
| `30 13 * * *`  | Attribution PERFORMANCE               | 90 min after PRODUCTS (shared Ads API client) |
| `0 14 * * *`   | URL-matched Meta spend (`meta_ads`)   | Trailing 7 days; drafts mapping proposals |
| `30 14 * * *`  | Northbeam                             | Trailing 14 days |
| `30 */6 * * *` | Intelligems sync                      | Read-only against the beta API |

Daily jobs must fire before the 15:00 UTC data-health watchdog;
`agent-definitions/schedule-guardrail.test.ts` enforces this.

#### Amazon Data Kiosk

- Route: [`/api/cron/amazon-ingest`](app/routes/api.cron.amazon-ingest.ts).
  Fetches `salesAndTrafficTrends`, maps child-ASIN rows into
  `daily_summary.total_amazon_revenue` and `daily_product_revenue`, and
  upserts them with an `ingest_runs` row in one batched transaction.
- Idempotent (`onConflictDoUpdate` on `daily_summary.date`), so re-running the
  trailing 7-day window is safe.
- If Data Kiosk does not finish in the poll budget, the failed run keeps the
  query id in `ingest_runs.error_message`. The next cron resumes that query.
- The route sets `maxDuration = 1800` (Vercel Pro with Fluid Compute).
- Modules: `amazon-spapi-client.server.ts` (auth + HTTP),
  `amazon-data-kiosk-client.server.ts` (query, polling, download, retry),
  `amazon-transform.server.ts` (pure transforms),
  `amazon-ingest.server.ts` (orchestrator + CLI).
- Backfill example: `pnpm amazon:ingest --since 2026-01-01 --until 2026-01-31`.
  See [`docs/amazon-asin-backfill-runbook.md`](docs/amazon-asin-backfill-runbook.md).
- Required Vercel Production vars: `CRON_SECRET`, `INGEST_TARGET=prod`,
  `DATABASE_URL`, `AMAZON_LWA_*`, `AMAZON_SP_API_*`.

Manual trigger after a deploy (same pattern for other cron routes):

```bash
curl -H "Authorization: Bearer $CRON_SECRET" \
  https://<deployment-url>/api/cron/amazon-ingest
```

#### Amazon Attribution PRODUCTS and CSV import

- Route: [`/api/cron/attribution-products-ingest`](app/routes/api.cron.attribution-products-ingest.ts).
  Requests every advertiser on the US profile, no allowlist. Restates 30 days
  to catch Amazon's day-28 revisions.
- Manual: `pnpm attribution:products:ingest` defaults to the latest 16
  complete days; `--since/--until` up to the API's 90-day history.
- Campaign **Daily Breakdown** CSVs: `pnpm attribution:products:import-csv`
  needs one CSV, an advertiser label, a campaign label and an inclusive
  `--since/--until` window. It appends `(CSV import)` to the advertiser label.
  Run the `:prod` variant only after its migrations are in production.
- Runbook: [`docs/amazon-attribution-products-runbook.md`](docs/amazon-attribution-products-runbook.md).

#### Amazon Attribution PERFORMANCE

- Route: [`/api/cron/attribution-ingest`](app/routes/api.cron.attribution-ingest.ts).
  Per `(date × ad_group × publisher)` from `POST /attribution/report`
  (`reportType: PERFORMANCE`, `groupBy: "ADGROUP"`). Idempotent on that key.
- Modules: `attribution-client.server.ts` (shared with PRODUCTS),
  `attribution-transform.server.ts`, `attribution-ingest.server.ts`,
  `attribution-campaign-parser.server.ts`
  (per [`docs/campaign-naming-grammar.md`](docs/campaign-naming-grammar.md)).

#### URL-matched Meta spend

- Route: [`/api/cron/meta-url-spend-ingest`](app/routes/api.cron.meta-url-spend-ingest.ts).
  Defaults to the trailing 7 marketplace-local days; use `--since/--until`
  only for controlled reruns.
- A successful scheduled run posts mapping proposals for unmapped spend to
  Slack ([`docs/mapping-triage.md`](docs/mapping-triage.md)). CLI runs do not.
- Runbook: [`docs/meta-url-matched-spend-runbook.md`](docs/meta-url-matched-spend-runbook.md).

#### Northbeam

- Route: [`/api/cron/northbeam-ingest`](app/routes/api.cron.northbeam-ingest.ts).
  Runbook: [`docs/northbeam-ingest-runbook.md`](docs/northbeam-ingest-runbook.md).

#### Intelligems sync

- Route: [`/api/cron/intelligems-sync`](app/routes/api.cron.intelligems-sync.ts).
  Lists experiences, fetches detail config, validates consumed fields, and
  stores sanitized raw snapshots plus split URL redirect members. Unfiltered,
  so stale rows do not linger.
- Defaults: up to 25 pages × 20 experiences; fails closed if the last page is
  still full. Detail is reused only when lifecycle and update time match, for
  at most 7 days. At most 40 detail refreshes per run; new and unseen
  `content/url` experiences go first.
- Manual: `bws run -- pnpm intelligems:sync` (`--page-size`, `--max-pages`,
  `--force-refresh`). Production:
  `bws run --shell /bin/bash -- 'pnpm intelligems:sync:prod'`.
- Reconciliation is limited to `content/url` experiences overlapping July 2026.
  Dry run: `bws run --shell /bin/bash -- 'pnpm intelligems:reconciliation:rollout'`.
  `--apply-dispositions` records the six approved append-only policies first
  (idempotent; never replaces a later operator override). Production uses the
  `:prod` wrapper.
- Do not set `INTELLIGEMS_AUTO_RECONCILIATION_ENABLED=1` until the production
  dry run, Slack destination and internal review URL are approved.
- Required Vercel Production vars: `CRON_SECRET`, `INGEST_TARGET=prod`,
  `DATABASE_URL`, `INTELLIGEMS_ACCESS_TOKEN`.

#### Meta token health

- Meta uses a manually rotated, non-expiring system-user token. **Do not
  exchange it through `/oauth/access_token`**: Meta may return a short-lived
  token that replaces it.
- Check: `bws run -- pnpm meta:token:check`, or
  [`/api/meta-token-health`](app/routes/api.meta-token-health.ts) (also a
  daily cron). It calls `/debug_token`, treats `expires_at: 0` as
  non-expiring, and never writes to BWS.
- Responses are token-free: `status: "valid"`,
  `status: "manual_rotation_required"`, or `{ ok: false, error }`.
- Vercel vars: `CRON_SECRET`, `META_ACCESS_TOKEN`, `META_APP_ID`,
  `META_APP_SECRET`, `META_AD_ACCOUNT_ID`, optional `META_API_VERSION`.

#### Neon preview branch cleanup

- Vercel previews get a Neon branch `preview/<git-branch>`. Neon keeps it
  until the last Vercel deployment is deleted, so merged MRs leave idle
  branches.
- Add a GitLab **Merge request events** webhook to
  `https://<production-deployment-url>/api/webhooks/gitlab/neon-preview-cleanup`.
  Use **Generate signing token** and store it as
  `GITLAB_NEON_CLEANUP_SIGNING_TOKEN` in Vercel.
- On a merged MR into `main`, the route deletes `preview/<source_branch>`.
  Other events are ignored; a missing branch returns `status: "not_found"`.
- Vercel vars: `GITLAB_NEON_CLEANUP_SIGNING_TOKEN`, `NEON_PROJECT_ID`,
  `NEON_API_KEY`, and optionally `GITLAB_NEON_CLEANUP_WEBHOOK_SECRET` (legacy
  `X-Gitlab-Token` fallback during migration).

### AI agents and agent tools

- Four read-only endpoints under `/api/agent-tools/*` expose dashboard data
  with per-consumer bearer tokens: [`docs/agent-tools.md`](docs/agent-tools.md).
- Managed agents (weekly briefing, Mondays 15:30 UTC; daily data-health
  watchdog, 15:00 UTC) are defined in [`agent-definitions/`](agent-definitions/).
  The briefing is still named `growth-daily-briefing` on purpose. See
  [`docs/managed-agents.md`](docs/managed-agents.md).
- Slack Q&A setup: [`docs/claude-tag.md`](docs/claude-tag.md).
- Local analytics MCP adapter (`pnpm mcp:analytics`):
  [`docs/codex-analytics-mcp.md`](docs/codex-analytics-mcp.md).

### Auth

- Clerk, Google-only SSO. Non-public routes are gated in the root/protected
  layout. No Clerk organization is required.
- Mutation access uses app-owned scopes from Clerk public metadata. Add this
  session-token custom claim:

  ```json
  {
    "accessScopes": "{{user.public_metadata.accessScopes}}"
  }
  ```

- Scopes: `admin`, `marketer`, `unit_demand`. `admin`/`marketer` can edit URL
  mappings and reconcile Intelligems URL tests. `admin`/`unit_demand` can edit
  forecasts. On preview deployments any signed-in user can edit preview data.

### Testing

| Command | What it runs |
| ------- | ------------ |
| `pnpm test` | Unit (node) + render (jsdom) Vitest projects |
| `pnpm test:render` | `app/**/*.render.test.{ts,tsx}` with fixture data, no DB or Clerk |
| `pnpm test:coverage` | Unit + render with merged coverage and floors |
| `pnpm test:db` | `app/**/*.db.test.{ts,tsx}` against a non-production DB |
| `pnpm test:e2e` / `test:e2e:trace` | Playwright browser specs |

#### Coverage floors

- Thresholds live in `vite.config.ts`: a global floor plus per-glob floors.
  Glob floors add protection; they are not carve-outs.
- They are ratchet floors: measured actual, truncated, minus 3 points.
  `app/components/**`, `app/lib/attribution/**` and `app/lib/ingest/**` still
  have older, looser floors.
- To raise a floor: set its glob to `100`, run `pnpm test:coverage` on
  `origin/main`, and read the real number from the `ERROR: Coverage for …`
  lines.
- Lowering a floor in the same change is legitimate for: code tested only by
  `*.db.test.ts`; a new untested ops/bootstrap entry point; code exercised only
  in a subprocess or Playwright; deleting well-covered code. Say which floors
  moved and why in the MR. Never bypass the hook.
- Known low numbers: `deploy.ts`, `sync.ts`, `audit.ts` and
  `app/lib/db/seed.ts` are untested CLI shells by choice. `server.ts` and
  `app/entry.server.tsx` are covered only from outside the process.
- `scripts/db-test-entry-point-checks.ts` and the `.mjs` guard scripts are
  outside the report for now.
- Coverage runs in the pre-push hook, so floors are a gate.

#### Database tests

`pnpm test:db` targets the shared BWS dev database (or another non-production
database). It applies migrations through the same driver check, sweeps the
reserved range, then runs the db specs. Rules:

- **Pass on a dirty shared database.** Assert only on rows the test created,
  fenced by its own IDs or sentinel dates. No global counts or "latest row"
  assumptions.
- **Reserved ranges.** DB tests own `2100-01-01..2100-12-31` and IDs prefixed
  `db_test` (any case). E2E owns `2099-*` and the `e2e_` prefix.
- **Reserve a month only when needed** (date-keyed tables like
  `daily_summary`), and record it in a file comment. Taken: `2100-09`
  (`amazon-ingest-dao.server.db.test.ts`), `2100-10`
  (`daily-summary.server.db.test.ts`).
- **Clean up** in `beforeEach`/`afterEach`. `scripts/run-db-tests.ts` also
  sweeps tables listed in `scripts/db-test-sweep.ts`; add new reserved-range
  tables there.
- **One entry point.** Every `test:db*` script goes through
  `scripts/run-db-tests.ts`. Running `vitest --config vitest.db.config.ts`
  directly skips migrate and sweep. `pnpm check:db-test-entry-points` (part of
  `pnpm build`) enforces this statically.
- **Files run serially** (`fileParallelism: false`).
- **One database-touching run at a time.** Never run `test:db` and `test:e2e`
  together, or two `test:db*` scripts together, against the same database.

#### Browser (e2e) tests

```bash
pnpm exec playwright install chromium
bws run -- pnpm db:migrate
bws run -- pnpm db:seed
bws run -- pnpm test:e2e
```

- The runner starts the dev server on `http://127.0.0.1:4173` (override with
  `PLAYWRIGHT_PORT`) and reuses a running server outside CI.
- **Port preflight:** if another process holds the port,
  `scripts/e2e-port-preflight.mjs` prints its pid, command and working
  directory (often a dev server left by a removed worktree).
- **Warmup:** `tests/e2e/warmup.setup.ts` drives the visited routes until Vite
  stops re-optimizing, retrying only those churn errors. It then calls the
  dev-only `/api/dev/server-cache-reset` so in-process caches do not hide
  seeded rows.
- DB-backed specs import `test`/`expect` from
  `tests/e2e/fixtures/e2e-test.ts`. They insert `2099-*` / `e2e_` rows and
  clean them up. Use the dev or a disposable Neon database, never production.
- The server uses `DATABASE_URL`, else `PLAYWRIGHT_DATABASE_URL`, else a
  placeholder that works for public routes.
- Failure artifacts go to `test-results/`; open traces with
  `pnpm exec playwright show-trace <trace.zip>`. Missing system libraries:
  `pnpm exec playwright install-deps chromium`.

### Working in this repo (devs and agents)

- **pnpm only.** Never `npm`/`npx`; use `pnpm dlx`, `pnpm exec`, `pnpm add`.
- **Rules** live in `.agents/skills/growth-team-analytics/rules/` (Codex) and
  `.claude/skills/growth-team-analytics/rules/` (Claude Code). Checkable rules
  are enforced by TypeScript, ESLint, structural tests and `pnpm agent:check`.
- **Git:** never commit on `main` or use `--no-verify`. Use GitLab MRs.
- **Hooks (Husky):** pre-commit runs lint-staged (ESLint, Prettier, related
  Vitest specs, `tsc --noEmit`) and `pnpm audit --audit-level=high`. Pre-push
  runs `pnpm test:coverage` then `pnpm build`. Do not bypass them.
- **Env files** hold non-sensitive config only. Never add secrets, tokens,
  database URLs or `BWS_ACCESS_TOKEN`.
- **Manual ingests:** avoid starting one within 30 minutes of a scheduled cron
  in `vercel.json`.

#### Codex project setup

- Trust the repository so Codex loads `.codex/config.toml`, and make this repo
  the primary folder in multi-folder projects.
- In the desktop app, pick the `Growth Team Analytics` local environment. Its
  `Start app` action needs the `bws` CLI and a keychain-loaded
  `BWS_ACCESS_TOKEN` ([`docs/secrets.md`](docs/secrets.md)).
- After changing `.codex/hooks.json` or `.codex/hooks/**`, open `/hooks` and
  re-trust their hashes. The `PreToolUse` hook blocks `main` writes, hook
  bypasses, destructive Git operations and commands that could print secrets.
  The `Stop` hook runs `pnpm agent:check` when agent config changed.
- BWS-backed execution is limited to reviewed `pnpm` scripts, `project-devctl`
  and `gitlab-mr`. Add new commands as reviewed package scripts.
- Read-only specialists:
  [`docs/codex-specialist-agents.md`](docs/codex-specialist-agents.md).

### Scripts

```bash
pnpm dev | build | start
pnpm typecheck | lint | format | format:check
pnpm agent:check | agent:garden
pnpm test | test:watch | test:render | test:coverage
pnpm test:db | test:db:agent-tools | test:db:attribution-products-csv-import
pnpm test:e2e | test:e2e:trace
pnpm check:db-test-entry-points
pnpm check:dependency-waivers # --shape-only skips the expiry comparison
pnpm check:drizzle-kit-entry-point
pnpm check:prod-wrappers
pnpm vercel:check-cron-config | vercel:check-db-deploy-config
pnpm db:generate | db:push | db:studio | db:explain:attribution
pnpm db:migrate | db:migrate:prod | db:deploy:prod
pnpm db:seed | db:seed:prod
pnpm amazon:ingest | amazon:ingest:prod
pnpm attribution:ingest | attribution:ingest:prod
pnpm attribution:products:ingest | attribution:products:ingest:prod
pnpm attribution:products:import-csv | attribution:products:import-csv:prod
pnpm attribution:spend-coverage:backfill # dev DB only
pnpm meta:url-spend:ingest | meta:url-spend:ingest:prod
pnpm northbeam:ingest | northbeam:ingest:prod
pnpm intelligems:sync | intelligems:sync:prod
pnpm intelligems:reconciliation:rollout | intelligems:reconciliation:rollout:prod
pnpm meta:token:check
pnpm mcp:analytics
pnpm managed-agents:sync | managed-agents:deploy
pnpm managed-agents:audit # read-only; non-zero on drift or a stale runbook claim
```

### Continuous integration

`.gitlab-ci.yml` has four jobs.

- **`verify`** (pre-merge, MRs and `main`): frozen install in a clean
  container, then `pnpm typecheck`, `pnpm test:coverage`, `pnpm build`. No
  secrets. It repeats the hooks on purpose: it proves the exact merged commit
  passes on a clean machine, and it regenerates route types before typecheck.
- **`migration-validation`** (pre-merge): on a throwaway Postgres pinned to
  Neon's major version, it
  1. applies all migrations from empty;
  2. runs `pnpm db:seed:validate` twice (catches bad and non-idempotent seeds);
  3. regenerates from `schema.ts` and fails if a new migration appears;
  4. builds a second database from `schema.ts` and compares the two (catches
     hand-edited migration SQL).

  It needs the `pg` devDependency; see
  [`pg` is load-bearing](docs/dependency-policy.md#pg-is-load-bearing). The
  comparison uses `pg_catalog` and ignores column order; see
  `scripts/migrated-schema-catalog.ts`. Run it locally with
  `pnpm db:check-migrated-schema` against a throwaway Postgres.
- **`managed-agent-drift-audit`** (scheduled only): see
  [the scheduled audit](docs/managed-agents.md#the-scheduled-audit).
- **`dependency-waiver-expiry`** (scheduled only): reports release-age waivers
  in `pnpm-workspace.yaml` past their removal date. Missing dated comments are
  caught by `pnpm agent:check`.

Pushes to non-`main` branches without an MR, and tags, create no pipeline.
In GitLab **Settings → Merge requests**, enable **Pipelines must succeed**
(after a green `main` pipeline) and **Skipped pipelines are considered
successful**.

### Deployment

- Vercel via `@vercel/react-router`. `main` deploys to production; MRs get
  preview URLs with their own env scope.
- Before a production build, Vercel runs `pnpm db:deploy:prod`: it checks the
  deployment context and database host, applies pending migrations and inserts
  missing idempotent seed rows. Migrations must stay compatible with the
  currently serving app, because they run before the new deployment goes live.
- **Skew protection:** `app/entry.server.tsx` sets Vercel's `__vdpl` cookie
  (scoped to `/assets`, see `app/lib/routing/skew-protection.server.ts`) so
  tabs left open across a deploy keep loading their own assets. Enable **Skew
  Protection** and "Enable access to System Environment Variables" in Vercel
  project settings, with a Maximum Age of at least a workday. Without it,
  stale tabs reload the page instead.
