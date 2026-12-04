# Amazon × Meta/TikTok Analytics

Internal growth-team app for measuring how **Meta** and **TikTok** ad spend
moves the needle on **Amazon** revenue for our product line (Neck Cream, Belly
Cream, Eye Gel, etc.).

The funnel we're modeling:

> User sees a Meta or TikTok ad → clicks through → buys on Amazon.

Per-platform ROAS lies in isolation (each platform over-attributes), so the app
combines:

- **Ad side** — daily spend + platform-attributed revenue per
  `(date, channel, country, product)`.
- **Amazon side** — actual Seller Central revenue, as marketplace-wide daily
  totals and per-product/day rows from mapped child ASINs.
- **MER** (Marketing Efficiency Ratio = total Amazon revenue / total ad spend)
  as the cross-channel sanity check. Derived at read time, not stored — see
  invariant 6 in [`docs/AGENTS.md`](docs/AGENTS.md).

Meta is the only platform currently visible on the dashboard. TikTok is
modeled in the schema and the funnel code but its surfaces stay hidden until
activation, and no TikTok ingest exists yet.

## Stack

- React Router v7 (framework mode, SSR) on Vercel
- Neon Postgres + Drizzle ORM (`@neondatabase/serverless` HTTP driver)
- Clerk auth, Tailwind v4, shadcn/ui, Base UI
- TypeScript, ESLint, Prettier, Vitest

## Getting started

```bash
pnpm install
bws run -- pnpm dev   # http://localhost:5173
```

### Headless browser checks

Playwright is configured for SSH-friendly Chromium runs on the Orb machine.
The test runner starts the normal React Router dev server on
`http://127.0.0.1:4173` and reuses an already-running local server outside CI,
so the same server can stay open for host-browser review. Set
`PLAYWRIGHT_PORT` when that port is already occupied.

Two reliability guards run before any spec:

- **Port preflight.** When the configured port is held by a process the
  runner cannot reuse (its readiness probe is `GET /robots.txt`), the run
  fails immediately and `scripts/e2e-port-preflight.mjs` prints the holding
  process's pid, command, and working directory — the classic case is a dev
  server leaked from an already-removed worktree — instead of the opaque
  "Port ... is already in use" abort or webServer timeout. Kill the reported
  pid, or rerun with `PLAYWRIGHT_PORT` set to a free port.
- **Cold-Vite warmup.** The `warmup` Playwright project
  (`tests/e2e/warmup.setup.ts`) runs before the spec project and drives the
  routes the specs visit until one full pass completes without Vite
  dependency re-optimization or manifest-patch churn. First runs against a
  cold dev server (fresh worktree, new commits, cleared `.vite` cache) used
  to fail console-error assertions with "Outdated Optimize Dep" 504s and
  "Failed to fetch dynamically imported module" errors; with the warmup, a
  red run means a real regression whether the server was cold or warm. The
  warmup retries only those specific churn signatures — it does not add spec
  retries and does not loosen anything the specs assert. After its clean
  pass it POSTs the dev-only `/api/dev/server-cache-reset` route: the app's
  in-process TTL caches (month descriptors, ad-group annotation inputs, CRO
  split-test reports) carry no query key, so any pre-run page visit — the
  warmup's own, or host-browser review of a reused dev server — would
  otherwise hide rows the e2e fixtures seed afterwards, for up to a cache
  TTL (five minutes for the longest).

```bash
pnpm exec playwright install chromium
pnpm test:e2e
pnpm test:e2e:trace
```

Failure artifacts are written under the ignored `test-results/` directory.
Screenshots, traces, and videos are retained on failure; use
`pnpm exec playwright show-trace <trace.zip>` when a retained trace needs
deeper inspection. The web server inherits `DATABASE_URL` when it is already
set, or `PLAYWRIGHT_DATABASE_URL` when a Playwright-specific database should
be used, and otherwise uses a local placeholder that is enough for public
routes that do not query the database. If the host is missing system browser
libraries, install them outside this repo with
`pnpm exec playwright install-deps chromium`.

Database-backed browser specs should import `test` and `expect` from
`tests/e2e/fixtures/e2e-test.ts`. The fixture expects migrations and seed data
to already be applied to the target dev/test database, inserts deterministic
rows in the reserved `2099-*` date range with an `e2e_` prefix, and cleans only
those rows after the worker finishes. Use the BWS-backed dev database or a
disposable Neon test database, never production:

```bash
bws run -- pnpm db:migrate
bws run -- pnpm db:seed
bws run -- pnpm test:e2e
```

### Rendered route checks

Rendered React workflow tests are available locally with `pnpm test:render`.
They run `app/**/*.render.test.{ts,tsx}` specs in jsdom with fixture data, so
route UI state can be covered without a real database or Clerk session. The
same specs also run as the `render` project of the main Vitest config, so
`pnpm test` executes both the node-environment unit project and the jsdom
render project in one pass (db and e2e suites stay separate).

### Coverage reports

Vitest coverage reports are available locally with `pnpm test:coverage`. The
run executes the unit and render projects together and merges them into a
single report, so components exercised only by render tests report their real
coverage instead of 0%. The script preserves an existing `DATABASE_URL` and
otherwise uses a placeholder URL, so route guardrails can import server
modules without requiring a real database connection. Reports are written to
the ignored `coverage/` directory.

Coverage thresholds live in `vite.config.ts`. A global floor covers every
included file, and per-glob floors add narrower protection for
`app/components/**`, `app/routes/**`, `app/lib/attribution/**`,
`app/lib/ingest/**`, `app/lib/intelligems-url-testing/**`,
`app/lib/meta-url-coverage/**`, `app/lib/cro-split-tests/**`,
`app/lib/agent-tools/**`, `app/lib/admin/**`, `agent-definitions/**`, and
`scripts/analytics-mcp/**`. A glob floor is an extra floor, not a carve-out:
matching files still count toward the global number.

These are ratchet floors: they exist to stop decay. Each number is the
measured actual truncated to an integer and dropped 3 points — except
`app/components/**`, `app/lib/attribution/**`, and `app/lib/ingest/**`, which
keep older, looser floors set before that rule existed and are due a ratchet.
To raise a floor, temporarily set its glob to `100`, run `pnpm test:coverage`,
and read the real actual out of vitest's `ERROR: Coverage for …` lines.
Measure on `origin/main` at the moment you set the floor: unrelated merges
move these numbers.

The 3-point band is size-blind, so on the smallest trees it is about one item
of headroom — `app/lib/admin/**` covers 28 of 28 functions, so one uncovered
new function trips its floor and, because coverage runs pre-push, blocks the
push until it is tested. That is the ratchet working as intended.

Four floor failures are legitimate rather than decay, and all are fixed by
lowering that floor in the same change rather than by bypassing the hook,
which repo policy forbids. The first is a new module covered only by a
`*.db.test.ts`: the db suite is excluded from this report, so correctly tested
DAO code still reads as uncovered, which is most likely in
`app/lib/agent-tools/**`, `app/lib/admin/**`, and `app/lib/ingest/**`. The
second is a new ops or bootstrap entry point untested by choice — the same
accepted category as the entry points described below — which will drop a
small tree like `agent-definitions/**` under its floor. The third is code exercised only outside the
in-process unit and render run — a subprocess or a Playwright page load, which
is why `app/entry.server.tsx` and `scripts/analytics-mcp/server.ts` read near
zero despite having tests. For a framework-invoked entry point no in-process
test can move that number; where the module exposes a seam, as `server.ts`
does, writing one is the better answer than lowering the floor. The fourth is
deleting well-covered code, which lowers the surviving average.
Re-derive the floor the same way you would to raise one, and say in the merge
request which floors moved and why.

The report covers `app/**` plus `agent-definitions/**` and
`scripts/analytics-mcp/**`; both have real vitest suites that were previously
invisible to the floors. Three things hold those two trees' numbers down.
`deploy.ts`, `sync.ts`, and `audit.ts` are untested by choice at 0%, the same
accepted exception as `app/lib/db/seed.ts` — each is a CLI shell whose logic
lives in a pure module beside it that is tested. `server.ts` reads 5.4% but is
actually
covered end-to-end by `stdio.integration.test.ts`, which spawns it as a
subprocess, so the coverage cannot be attributed to it — the same artifact
that leaves `app/entry.server.tsx` at 0% despite every Playwright page load
running it. Third, real client code genuinely is undertested. Exclude those
four entry points before judging the rest — and re-derive the figure rather
than trusting one quoted here. It moves with every merge, and this paragraph
has already carried a stale one.

Other tested tooling under `scripts/` — `db-test-entry-point-checks.ts` and
the `.mjs` guard scripts — still sits outside the report. That is a deliberate
follow-up rather than a principled exclusion; folding it in means re-deriving
every floor, so it belongs in its own change.

`pnpm test:coverage` also runs as the first step of the pre-push Git hook, so
every push enforces the coverage floors — they are a gate, not an honor
system. See the hooks summary in the "Working in this repo" section below.

### Database integration tests

Database-backed tests are opt-in and run with `pnpm test:db`. Set
`DATABASE_URL` to the shared BWS dev database (the standard target) or another
non-production database; the runner applies Drizzle migrations, sweeps
leftovers from the db-test reserved range (see below), and then runs only
`app/**/*.db.test.{ts,tsx}` specs. These tests may mutate the target
database, so do not point them at production.

That migrate step runs through the same driver assertion as the two production
migration paths: drizzle-kit picks its database driver from whatever is
installed, so a dependency change can move the transport without touching any
code, and the run stops with a message naming the driver instead of continuing
on it. A `pnpm test:db` that refuses to start for that reason is telling you
about the lockfile, not about the database. See
[`docs/dependency-policy.md`](docs/dependency-policy.md).

The suite's determinism contract, in force since the shared dev database
became the permanent target:

- **Tests must pass on a dirty shared database.** A `*.db.test.ts` spec may
  not assume empty tables, that its rows are the only rows, that its rows win
  a global "latest/newest" ordering by default, or any global row count.
  Assert on rows the test created, fenced by the test's own identifiers or
  sentinel dates, or seed sentinel values that deterministically win the
  ordering the function under test actually uses.
- **Reserved sentinel range.** Database tests own dates and timestamps in
  `2100-01-01..2100-12-31` and identifiers prefixed `db_test` (any casing,
  e.g. `DB_TEST_COVERAGE_REVIEW`). E2E fixtures own `2099-*` and the `e2e_`
  prefix (`tests/e2e/fixtures/e2e-database.ts`); db tests must not seed
  `2099-*`. The db range sits _above_ e2e's so a db fixture that must win a
  "newest" ordering also out-ranks leftover e2e rows from an interrupted e2e
  run.
- **A suite reserves a month only when it has to.** Suites normally share the
  range because their assertions are fenced by a test-owned column. A table
  keyed by date alone has no such column — `daily_summary` is the current
  example — so a suite writing one takes a month for itself and records it in
  a file-level comment. Taken so far: `2100-09` by
  `app/lib/ingest/amazon-ingest-dao.server.db.test.ts` and `2100-10` by
  `app/lib/agent-tools/daily-summary.server.db.test.ts`.
- **Suites clean up their own rows** in `beforeEach`/`afterEach`, and
  `scripts/run-db-tests.ts` additionally sweeps the reserved range at suite
  start so an aborted previous run cannot poison the next one. The sweep's
  table list lives in `scripts/db-test-sweep.ts` and deletes only
  reserved-range/prefix rows — never e2e's `2099-*` tier. A suite that writes
  a reserved-range table the sweep does not list yet must add it there.
- **One entry point.** Every db script goes through
  `scripts/run-db-tests.ts`, including the subset ones
  (`test:db:agent-tools`, `test:db:attribution-products-csv-import`), which
  pass their file list to it as arguments. Running
  `vitest --config vitest.db.config.ts` directly — by hand or from a new
  script — skips the migrate and the sweep.
- **What is enforced, and what stays convention.**
  `pnpm check:db-test-entry-points` runs inside `pnpm build`, so
  `.husky/pre-push` and every Vercel deploy execute it, and it fails the build
  when a `test:db*` script does not call `scripts/run-db-tests.ts`, when any
  other executable surface (`package.json`, `.husky/*`, `scripts/*`) names the
  db vitest config, when the sweep lists a table or column
  `app/lib/db/schema.ts` no longer defines, or when a `*.db.test.ts` suite
  writes reserved-range rows into a table the sweep does not clear. It is
  static analysis over files, so what it cannot see stays convention: a
  command typed into a terminal, and writes routed through a DAO rather than
  a direct `.insert(table)` / `.update(table)` / `.delete(table)` call.
- **Files run serially** (`fileParallelism: false` in `vitest.db.config.ts`):
  several functions under test answer global "latest" questions or perform
  full-sync deletes (the Intelligems sync DAO removes every experience
  snapshot missing from its payload), so parallel test files would mutate
  each other's fixtures.
- **Run one database-touching suite at a time.** Do not run `pnpm test:db`
  and `pnpm test:e2e` concurrently against the same database: the tiers
  reserve disjoint sentinel ranges, but e2e seeds and cleanup can still race
  db-test assertions that consult global state. Do not run two db entry points
  concurrently either — every one of them sweeps at startup, so the second
  deletes the first's in-flight fixtures. A subset script started alongside a
  full `pnpm test:db` run counts.

### Secrets

**Secrets live in Bitwarden Secrets Manager (BWS), never in `.env`
files.** Prefix every command that needs secrets with `bws run --`,
which fetches them from BWS and injects them only into that one
process. Full setup (machine account, keychain storage, OrbStack
launch script, rotation) is in [`docs/secrets.md`](docs/secrets.md).

`.env.local` is committed and holds only **non-sensitive**
configuration — API versions, region codes, marketplace IDs, public
OAuth client IDs. It is the only local env file the tooling reads
(`.env`, `.env.development.local`, and `.env.production.local` are
intentionally unused). `node --env-file=.env.local` does not override
env vars already in the process, so BWS-provided values always win.

Required from BWS for local dev:

- `DATABASE_URL` — Neon **pooled** connection string for your per-MR
  dev branch
- Clerk **dev** keys (`VITE_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`)
- SP-API secrets (`AMAZON_LWA_CLIENT_SECRET`, `AMAZON_LWA_REFRESH_TOKEN`)
- Amazon Ads secrets (`AMAZON_ADS_CLIENT_SECRET`, `AMAZON_ADS_REFRESH_TOKEN`)
- `META_ACCESS_TOKEN`
- `INTELLIGEMS_ACCESS_TOKEN`

For prod writes (Amazon backfill / data corrections) use
`pnpm amazon:ingest:prod`, which prompts for the prod `DATABASE_URL`
interactively and runs the ingest behind three independent safety
gates. The same pattern applies to `pnpm attribution:ingest:prod`,
`pnpm attribution:products:ingest:prod`,
`pnpm attribution:products:import-csv:prod`,
`pnpm meta:url-spend:ingest:prod`, `pnpm northbeam:ingest:prod`,
`pnpm intelligems:sync:prod`, `pnpm db:migrate:prod`, and
`pnpm db:seed:prod` — see
[`docs/prod-write-scripts.md`](docs/prod-write-scripts.md).
`pnpm attribution:spend-coverage:backfill` is deliberately development-only;
its production wrapper remains part of the planned operator-backfill work.
Production deployment env vars are managed in the Vercel dashboard
(source of truth for prod).

Amazon Attribution product facts can be restated in the BWS-backed development
database with `pnpm attribution:products:ingest`. The default window is the
latest 16 complete US marketplace days; bounded overrides use
`--since YYYY-MM-DD --until YYYY-MM-DD` and cannot exceed the API's current
90-day history. Production runs use the guarded
`pnpm attribution:products:ingest:prod` wrapper. The daily PRODUCTS cron
explicitly restates 30 complete days to capture Amazon's day-28 revisions; see
[`docs/amazon-attribution-products-runbook.md`](docs/amazon-attribution-products-runbook.md)
for backfill, health, reconciliation, and rollback steps.

Campaign-level Amazon Attribution **Daily Breakdown** CSV exports use the
separate `pnpm attribution:products:import-csv` command. It requires one CSV,
an advertiser label, a campaign label, and the export's inclusive `--since` /
`--until` window; it preserves the CSV's combined totals and marks omitted
units sold as unavailable. The importer appends `(CSV import)` to a plain
advertiser label so these reports cannot collide with API campaign identities.
Use `pnpm attribution:products:import-csv:prod` only after its migrations have
deployed to production; the wrapper asks for the production database URL and
requires typed `WRITE PROD`. The runbook has exact development and production
commands.

Env vars needed app-wide are read through
[`app/lib/env/env.server.ts`](app/lib/env/env.server.ts), which validates them
with Zod and loads `.env.local` automatically for tooling. Validation runs
lazily on first read so importing the module never throws at load time.

That schema is not the only env reader, by design. Vars that belong to one
integration are checked where they are consumed, so an ingest CLI does not fail
on a var only the dashboard needs. Amazon SP-API credentials get a full Zod
schema in
[`amazon-spapi-client.server.ts`](app/lib/ingest/amazon-spapi-client.server.ts);
the per-consumer agent-tool bearer tokens get a fail-closed presence check in
[`app/lib/agent-tools/auth.server.ts`](app/lib/agent-tools/auth.server.ts),
which refuses to serve when none is configured. When adding a var, put it in
`serverEnvSchema` if the server bundle needs it generally, otherwise check it
explicitly where it is consumed rather than reading `process.env` inline at the
point of use.

## Database

Schema: [`app/lib/db/schema.ts`](app/lib/db/schema.ts). Lookup tables
(`products`, `channels`, `countries`) use slug/code primary keys so fact-table
queries read naturally and adding a new SKU/market is one INSERT — no
migration.

Tables:

- `products`, `channels`, `countries` — lookups keyed by slug/code.
- `daily_summary` — one row per calendar day. Holds total Amazon revenue,
  total ad spend, MER, contribution margin, ASIN-vs-overall diffs, and notes.
  Totals are derivable from fact tables but stored to preserve the recorded
  figure even if upstream data later mutates.
- `daily_product_revenue` — Amazon revenue per product per day. Composite PK
  `(date, product_slug)`.
- `daily_ad_performance` — ad spend + platform-attributed revenue per
  `(date, channel, country, product)`. ROAS is computed in queries, never
  stored.
- `daily_attribution_product_performance` — Amazon Attribution PRODUCTS facts
  per profile-local day, ad group, publisher, external ASIN, and
  promoted/brand-halo conversion type. Internal `product_slug` enrichment is
  optional.
- `daily_attribution_product_csv_performance` — audited manual Campaign
  product-report CSV totals, kept separate from API facts because the export
  does not supply a conversion-type split or units sold.
- `channel_targets` — time-versioned per-`(channel, country, product_slug)`
  ROAS targets. `product_slug = NULL` is a fallback row; uniqueness uses
  `NULLS NOT DISTINCT` on the natural key. Seeded with the initial default
  target rows used by the dashboard model.
- `ingest_runs` — audit log for ingest jobs. `status` is CHECK-constrained,
  `source` is free-form text (matches the `IngestSource` union in
  [`app/lib/ingest/ingest.types.ts`](app/lib/ingest/ingest.types.ts)) so new
  sources can be added without a migration. Indexed on `(source, started_at DESC)`.

```bash
pnpm db:migrate      # apply versioned SQL from app/lib/db/migrations
pnpm db:migrate:prod # interactive wrapper: prompts for the prod DATABASE_URL, runs drizzle-kit migrate against prod
pnpm db:deploy:prod  # Vercel-only: migrate and apply additive seeds before a production build
pnpm db:seed         # idempotent: seeds products, channels, countries, channel_targets
pnpm db:seed:prod    # interactive wrapper: prompts for the prod DATABASE_URL, runs db:seed against prod
pnpm db:generate  # after editing schema.ts — commit the generated SQL
pnpm db:studio    # ad-hoc inspection
```

`pnpm db:migrate:prod` and `pnpm db:seed:prod` invoke
[`scripts/db-migrate-prod.sh`](scripts/db-migrate-prod.sh) and
[`scripts/db-seed-prod.sh`](scripts/db-seed-prod.sh) respectively, and
gate the write behind the same `assertProdSafety` flow as
`pnpm amazon:ingest:prod`. Vercel uses the separate non-interactive
`pnpm db:deploy:prod` gate; see
[`docs/prod-write-scripts.md`](docs/prod-write-scripts.md) for both production
write paths.

`pnpm db:migrate`, `pnpm db:migrate:prod`, the `pnpm db:deploy:prod` step
Vercel runs, and the `migration-validation` pipeline job all spawn drizzle-kit
through
[`app/lib/db/drizzle-kit-migrate.server.ts`](app/lib/db/drizzle-kit-migrate.server.ts),
which stops the run when drizzle-kit announces a database driver other than
`pg`. drizzle-kit picks that driver from what is installed rather than from
anything we configure, so it is one dependency change away from moving. The
db-test runner and `pnpm db:push` are outside that check; neither is a
production migration path nor a merge gate. See
[`docs/dependency-policy.md`](docs/dependency-policy.md).

`pnpm db:push` is fine for local prototyping; ship via `db:generate` +
`db:migrate`. Use `pnpm db:studio` for ad-hoc local inspection of seeded lookup
data and current ROAS targets.

Import `db` from `~/lib/db` **only in server code** (loaders, actions, route
handlers). Never import it from client components.

## Ingest

Ingest code lives in [`app/lib/ingest/`](app/lib/ingest/). The shared
`IngestSource` union (`meta_ads`, `tiktok_ads`, `amazon_spapi`,
`amazon_attribution`, `amazon_attribution_products`,
`amazon_attribution_products_csv`, `amc`, `intelligems`,
`spend_reconciliation`, `manual`, `legacy_sheet`) is the same vocabulary
written to `ingest_runs.source`. Not every value has a pipeline yet:
`tiktok_ads` and `amc` are reserved for planned work, and
`spend_reconciliation` is an audit run that writes coverage evidence rather
than facts.

Scheduled runs are defined in [`vercel.json`](vercel.json), and each of the five
ingest sections below states its own schedule in its first paragraph.
[`docs/AGENTS.md`](docs/AGENTS.md) carries the one table that lists all five
together.

The ingest scripts load non-sensitive vars from `.env.local`; secrets (SP-API
credentials, Intelligems token, `DATABASE_URL`) must be supplied via
`bws run -- pnpm <script>`. Each ingest also has a `:prod` wrapper, and they all
work the same way: the wrapper prompts for the prod `DATABASE_URL` (hidden
input, never persisted) and exports it into a single short-lived process, and
the run itself is then gated on `INGEST_TARGET=prod`, a host allowlist match,
and a typed `WRITE PROD` confirmation on a TTY. See
[`docs/prod-write-scripts.md`](docs/prod-write-scripts.md).

### Amazon Data Kiosk (production)

Runs daily at `0 0 * * *` UTC through
[`/api/cron/amazon-ingest`](app/routes/api.cron.amazon-ingest.ts), writing
`ingest_runs` rows with `source = 'amazon_spapi'`.

Amazon ingest is fully implemented. The pipeline fetches the US Sales &
Traffic `salesAndTrafficTrends` dataset via Data Kiosk, transforms mapped
child-ASIN rows into `daily_summary.total_amazon_revenue` and
`daily_product_revenue`, and upserts them in a single batched Neon HTTP
transaction alongside an `ingest_runs` audit row.

Key modules:

- `amazon-spapi-client.server.ts` — shared Amazon auth and SP-API/Data Kiosk
  HTTP primitives
- `amazon-data-kiosk-client.server.ts` — Data Kiosk query construction,
  polling, document download, and retry handling
- `amazon-transform.server.ts` — pure transforms from Data Kiosk and historical
  report JSON into ingest row shapes
- `amazon-ingest.server.ts` — orchestrator (dependency-injected for
  testability) + CLI entry point

CLI scripts:

```bash
pnpm amazon:ingest         # run the full ingest pipeline against the dev DB
pnpm amazon:ingest:prod    # interactive wrapper: prompts for the prod DATABASE_URL
```

The prod wrapper is
[`scripts/amazon-ingest-prod.sh`](scripts/amazon-ingest-prod.sh); the other
ingests each have their own equivalent under `scripts/`.

For the January 2026 ASIN Performance trial backfill, run
`pnpm amazon:ingest --since 2026-01-01 --until 2026-01-31` in dev or
`pnpm amazon:ingest:prod --since 2026-01-01 --until 2026-01-31` in
production. Use the verification and resume steps in
[`docs/amazon-asin-backfill-runbook.md`](docs/amazon-asin-backfill-runbook.md).

#### Daily automation (Vercel Cron)

Vercel cron schedules are UTC-only, so what `0 0 * * *` means locally shifts
with DST:

| UTC slot | Approx. local time (America/Los_Angeles) | Window         |
| -------- | ---------------------------------------- | -------------- |
| `00:00`  | 17:00 PDT / 16:00 PST (previous day)     | late afternoon |

The run catches Amazon's restatements of Data Kiosk Sales & Traffic rows over
the trailing window. The ingest is idempotent (`onConflictDoUpdate` on
`daily_summary.date`), so re-running across the trailing 7-day window is
safe — each run simply restates the same dates with fresher numbers.

The route ([`app/routes/api.cron.amazon-ingest.ts`](app/routes/api.cron.amazon-ingest.ts))
shares the same composition the CLI uses
(`runAmazonIngestWithDefaults`) and runs the prod-safety gate in
unattended mode. Each invocation writes one `ingest_runs` row; check
that table for pass/fail history (`source = 'amazon_spapi'`).
If Data Kiosk does not finish inside the route's poll budget, the failed
`ingest_runs.error_message` preserves the Data Kiosk query id. The next cron
for the same trailing window resumes that query id instead of creating another
upstream query, until the query completes or Amazon returns a terminal failure.

Required Vercel env vars (Production scope only):

- `CRON_SECRET` — random 32+ byte string. Vercel automatically attaches
  `Authorization: Bearer ${CRON_SECRET}` to scheduled requests; the
  route fails closed when this var is unset.
- `INGEST_TARGET=prod` — required by the prod-safety gate to consent
  to writing the production Neon DB.
- `DATABASE_URL` — prod Neon pooled URL.
- `AMAZON_LWA_*`, `AMAZON_SP_API_*` — SP-API credentials (already
  required for the CLI).

Trigger a manual run for testing (after a deployment):

```bash
curl -H "Authorization: Bearer $CRON_SECRET" \
  https://<deployment-url>/api/cron/amazon-ingest
```

> **Plan tier note:** the route sets `maxDuration = 1800`s, the
> 30-minute extended duration available to Vercel **Pro** functions with Fluid
> Compute. The ingest uses a shorter Data Kiosk poll timeout so it can persist
> a resumable query id before the function reaches the Vercel ceiling.

### Amazon Attribution PRODUCTS (production)

Runs daily at `0 12 * * *` UTC through
[`/api/cron/attribution-products-ingest`](app/routes/api.cron.attribution-products-ingest.ts),
90 minutes before the PERFORMANCE job that shares the Amazon Ads API, and
records an independent `amazon_attribution_products` ingest run.

It replaces the latest 30 complete profile-local days and requests every
advertiser returned by the US profile without a campaign or product allowlist.
The authenticated ingest-health endpoint reports last success/source-as-of,
requested and observed ranges, row count, and distinct advertiser/campaign
counts. Operational steps are in
[`docs/amazon-attribution-products-runbook.md`](docs/amazon-attribution-products-runbook.md).

CLI scripts:

```bash
pnpm attribution:products:ingest # PRODUCTS facts against the dev DB
pnpm attribution:products:ingest:prod # interactive PRODUCTS prod wrapper
pnpm attribution:products:import-csv # Campaign product-report CSVs against the dev DB
pnpm attribution:products:import-csv:prod # interactive Campaign CSV prod wrapper
```

### Amazon Attribution PERFORMANCE (production)

Runs daily at `30 13 * * *` UTC through
[`/api/cron/attribution-ingest`](app/routes/api.cron.attribution-ingest.ts).
Once per day is enough because Attribution numbers settle slower than SP-API
and one daily restatement is sufficient. Idempotent on
`(date, ad_group_id, publisher)`.

Per-`(date × ad_group × publisher)` performance from the Amazon
Attribution API (`POST /attribution/report`,
`reportType: PERFORMANCE`, `groupBy: "ADGROUP"`) lands in
`daily_attribution_performance`. ROAS reads must go through the
`daily_attribution_revenue` view, which adds BRB
(`COALESCE(attributed_sales, 0) + COALESCE(brb_bonus_amount, 0)`) —
see invariant 8 in [`docs/AGENTS.md`](docs/AGENTS.md).

Key modules:

- `attribution-client.server.ts` — Amazon Ads API client (LWA OAuth,
  pagination, retry with backoff); the only module the PRODUCTS ingest above
  shares, which is why the two jobs are scheduled 90 minutes apart
- `attribution-transform.server.ts` — pure transform from API rows
  to `DailyAttributionPerformanceRow[]`
- `attribution-ingest.server.ts` — orchestrator + CLI entry point
- `attribution-campaign-parser.server.ts` — parses campaign / ad-group
  names per [`docs/campaign-naming-grammar.md`](docs/campaign-naming-grammar.md)

CLI scripts:

```bash
pnpm attribution:ingest         # run against the dev DB
pnpm attribution:ingest:prod    # interactive prod wrapper (same gate as amazon:ingest:prod)
```

### URL-matched Meta spend (production)

Runs daily at `0 14 * * *` UTC through
[`/api/cron/meta-url-spend-ingest`](app/routes/api.cron.meta-url-spend-ingest.ts),
recording a `meta_ads` ingest run.

Each run defaults to the trailing seven marketplace-local days. Use
`--since YYYY-MM-DD --until YYYY-MM-DD` only for explicit, controlled reruns.
See [`docs/meta-url-matched-spend-runbook.md`](docs/meta-url-matched-spend-runbook.md)
for scheduled operation, mapping details, backfills, and unmapped spend
investigation.

A successful scheduled run also drafts mapping proposals for destination URLs
carrying unmapped spend and posts them to Slack for review
([`docs/mapping-triage.md`](docs/mapping-triage.md)). The CLI scripts below do
not, so a controlled rerun never posts proposals about the dates it is repairing.

CLI scripts:

```bash
pnpm meta:url-spend:ingest # ingest URL-matched Meta spend; defaults to the trailing 7 marketplace-local days
pnpm meta:url-spend:ingest:prod # interactive prod wrapper for URL-matched Meta spend
```

### Intelligems sync (production)

Runs every six hours at `30 */6 * * *` UTC — `00:30`, `06:30`, `12:30`, and
`18:30` — through
[`/api/cron/intelligems-sync`](app/routes/api.cron.intelligems-sync.ts). The
six-hour cadence is below half the shortest completed July rollout test
observed when the capture schedule was set.

The sync is read-only against the beta External API. It lists experiences,
fetches detail configuration, validates the consumed fields, and writes
sanitized raw snapshots plus split URL redirect members to local tables. Use
`bws run -- pnpm intelligems:sync` for a manual sync; `--page-size <n>` and
`--max-pages <n>` are available as API-usage bounds. The scheduled defaults list
up to 25 pages of 20 experiences (500 total) and fail closed when the last page
is still full rather than persisting a truncated snapshot. Detail configuration
is reused only when both the validated list lifecycle and update timestamp
match the stored snapshot, with a maximum reuse age of seven days so unreliable
timestamps cannot preserve stale detail indefinitely. Pass `--force-refresh`
when upstream timestamps are suspect. Detail refreshes are capped at 40 per
sync to stay within Intelligems rate limits and the Vercel deadline; newly
started and previously unseen `content/url` experiences are prioritized ahead
of stale already-started refreshes, and remaining stale non-live details drain
across later six-hour runs. Use
`bws run --shell /bin/bash -- 'pnpm intelligems:sync:prod'` only for an
intentional production raw-sync write; BWS supplies the Intelligems token while
the wrapper prompts for the production `DATABASE_URL` and runs the same
production safety gates as the other ingest scripts. The durable sync is
unfiltered so the latest-state tables do not retain stale rows for experiences
omitted by a mutable status filter.

Automatic reconciliation remains bounded to Intelligems `content/url`
experiences whose lifecycle overlaps July 2026. Run
`bws run --shell /bin/bash -- 'pnpm intelligems:reconciliation:rollout'` for a
read-only dev dry-run that reports candidate, eligible, excluded, ignored, and
blocked counts plus stable experience IDs. Passing `--apply-dispositions`
first records the six approved append-only rollout policies (five
Shopify-funnel exclusions and the dev installation ignore), then prints the
same dry-run. The apply mode is idempotent and refuses to replace a later
operator override. Production disposition writes must use
`pnpm intelligems:reconciliation:rollout:prod --apply-dispositions`, including
the hidden production URL prompt and typed `WRITE PROD` confirmation. Do not
set `INTELLIGEMS_AUTO_RECONCILIATION_ENABLED=1` until the production dry-run,
Slack destination, and internal review URL are approved.

The scheduled sync requires these Vercel Production environment variables:
`CRON_SECRET`, `INGEST_TARGET=prod`, `DATABASE_URL`, and
`INTELLIGEMS_ACCESS_TOKEN`. Provision the Intelligems token before enabling the
cron; the sync resolves it before starting an `ingest_runs` audit row.

CLI scripts:

```bash
pnpm intelligems:sync      # read Intelligems experience config into dev raw sync tables
pnpm intelligems:sync:prod # interactive prod wrapper for Intelligems raw sync
pnpm intelligems:reconciliation:rollout # read-only July reconciliation dry-run
pnpm intelligems:reconciliation:rollout:prod # interactive prod DB wrapper; read-only unless --apply-dispositions is passed
```

### Meta token management

Meta Marketing API access uses a manually rotated, non-expiring system-user
token. Do not exchange this token through Meta `/oauth/access_token`: Meta may
return a short-lived replacement, which would overwrite the intended "never"
token.

A read-only check is available for debugging:

```bash
bws run -- pnpm meta:token:check
```

The same read-only check is exposed at
[`/api/meta-token-health`](app/routes/api.meta-token-health.ts), both for
authenticated manual use and as a daily cron at 13:00 UTC — an hour before the
Meta URL-matched spend ingest that depends on the token. It calls Meta
`/debug_token`, treats `expires_at: 0` as non-expiring, and never writes to
Bitwarden Secrets Manager; the schedule does not relax that. A failed scheduled
check raises an operational alert for a human to act on
([`docs/operational-alerts.md`](docs/operational-alerts.md)).

Required Vercel env vars:

- `CRON_SECRET`
- `META_ACCESS_TOKEN`
- `META_APP_ID`
- `META_APP_SECRET`
- `META_AD_ACCOUNT_ID`
- `META_API_VERSION` (optional; defaults to the app default)

Manual health check:

```bash
curl -H "Authorization: Bearer $CRON_SECRET" \
  https://<deployment-url>/api/meta-token-health
```

Responses are intentionally token-free: `{ ok: true, status: "valid",
... }`,
`{ ok: false, status: "manual_rotation_required", error: "manual rotation required" }`
when the current Meta token is already invalid and must be replaced by an
operator, or `{ ok: false, error: "..." }` for other failures.

### Neon preview branch cleanup

The Neon Vercel integration creates a database branch named
`preview/<git-branch>` for Vercel preview deployments. Neon only removes those
branches after the last associated Vercel deployment is deleted, so merged MRs
can leave idle preview database branches behind for much longer than the code
branch exists.

Configure a GitLab project webhook for **Merge request events** pointing at:

```text
https://<production-deployment-url>/api/webhooks/gitlab/neon-preview-cleanup
```

In GitLab's webhook auth section, use **Generate signing token** and save the
generated value as `GITLAB_NEON_CLEANUP_SIGNING_TOKEN` in Vercel. The route
verifies GitLab's `webhook-signature` HMAC and rejects stale delivery
timestamps before deleting anything. During migration only, it can also fall
back to GitLab's legacy **Secret token** / `X-Gitlab-Token` header when
`GITLAB_NEON_CLEANUP_WEBHOOK_SECRET` is set and no signature is present.

When GitLab sends a merged MR event with `target_branch = main`, the route
deletes the Neon branch named `preview/<source_branch>`. Non-merged MR events
and MRs targeting another branch are ignored. If the Neon branch is already
gone, the route returns `{ ok: true, status: "not_found", ... }`.

Required Vercel env vars:

- `GITLAB_NEON_CLEANUP_SIGNING_TOKEN` — GitLab-generated webhook signing token.
- `GITLAB_NEON_CLEANUP_WEBHOOK_SECRET` — optional legacy GitLab secret-token
  fallback while migrating existing webhooks.
- `NEON_PROJECT_ID` — Neon project ID that owns the Vercel preview branches.
- `NEON_API_KEY` — Neon API key with permission to list and delete branches.

## Auth

Clerk (Google-only SSO). All non-public routes are gated by layout-level
middleware — see the root layout for the protected boundary. The app does not
require a Clerk organization or an active organization session.

Production mutation access does not use Clerk custom organization roles.
Configure Clerk session token custom claims to expose app-owned scopes from
public metadata:

```json
{
  "accessScopes": "{{user.public_metadata.accessScopes}}"
}
```

Supported scopes are `admin`, `marketer`, and `unit_demand`. `admin` and
`marketer` can mutate URL mappings and reconcile Intelligems URL tests; `admin`
and `unit_demand` can edit unit-demand forecasts. Preview deployments allow any
signed-in reviewer to mutate preview data.

## Working in this repo (devs & agents)

- **Package manager: pnpm only.** Never `npm` / `npx` — use `pnpm dlx`,
  `pnpm exec`, `pnpm add [-D]`.
- **Project rules live in `.agents/skills/growth-team-analytics/rules/`.**
  High-risk and machine-checkable rules are enforced by TypeScript, ESLint,
  structural tests, and `pnpm agent:check`; judgment-based conventions remain
  agent guidance. Load the task-matching rule instead of copying its detailed
  policy into another document.
- **Git:** never `--no-verify`. Use GitLab MRs and the context-packet headings
  defined by the canonical Git rule.
- **Git hooks (Husky):** pre-commit runs lint-staged (ESLint, Prettier,
  related Vitest specs, `tsc --noEmit`) and `pnpm audit --audit-level=high`.
  Pre-push runs `pnpm test:coverage` (the unified unit+render coverage suite,
  including its ratchet floors) and then `pnpm build`. A push therefore costs
  a full coverage run plus a build; if that feels slow, push less often — do
  not bypass the hooks. The hooks are the fast feedback loop and GitLab CI is
  the independent gate; see [Continuous
  integration](#continuous-integration).
- **Project guidance:** keep agent-facing guidance in `docs/` and
  `.agents/skills/growth-team-analytics/rules/`.
- **Env files are agent-readable and writable.** `.env` / `.env.*` files hold
  non-sensitive configuration only. Never add secrets, credentials, tokens,
  database URLs, or `BWS_ACCESS_TOKEN`; sensitive values live in Bitwarden
  Secrets Manager or an OS keychain.

### Codex project setup

- Trust the repository before relying on `.codex/config.toml`. Codex skips
  project configuration for untrusted folders; repository rules, Git hooks,
  and server-side controls remain the safety fallback.
- In a multi-folder local project, make this repository root the primary
  folder. New tasks, Git operations, and automatic discovery of `AGENTS.md`,
  skills, and project configuration use the primary folder.
- In the ChatGPT desktop app, select the `Growth Team Analytics` local
  environment when starting a worktree task. It installs frozen dependencies
  automatically and exposes actions for app startup and verification.
- The `Start app` action requires the `bws` CLI and a per-session
  `BWS_ACCESS_TOKEN` loaded from the OS keychain as described in
  [`docs/secrets.md`](docs/secrets.md).
- Start a new task after pulling or changing checked-in Codex configuration.
  Restart Codex if the new project configuration or local environment is not
  discovered.
- Project-scoped read-only specialists and their UI evidence contract are
  documented in
  [`docs/codex-specialist-agents.md`](docs/codex-specialist-agents.md).
- The four-tool local analytics MCP adapter, its BWS-backed bearer token, and
  startup diagnostics are documented in
  [`docs/codex-analytics-mcp.md`](docs/codex-analytics-mcp.md).
- Open `/hooks` after pulling or changing `.codex/hooks.json` or
  `.codex/hooks/**`. Review the project-local command definitions, then trust
  their current hashes; Codex skips new or changed hooks until this review is
  renewed.
- The `PreToolUse` hook blocks direct `main` writes, Git hook bypasses,
  destructive Git/worktree operations, and commands that could print
  BWS-backed secrets. Its remediation is part of the denial. The `Stop` hook
  runs `pnpm agent:check` only when Codex configuration or agent guidance
  changed.
- Safety-relevant Git subcommands and targets must be literal. Dynamic
  subcommands, push refspecs, and branch-switch targets fail closed, as do Git
  mutation commands that delete files, refs, stashes, remotes, or worktree
  metadata.
- BWS-backed execution is limited to reviewed `pnpm` scripts, `project-devctl`,
  and `gitlab-mr`. Add another child command to the checked-in allowlist only
  after reviewing its output behavior. Opaque shell dispatch, arbitrary
  interpreters under BWS, extra arguments on allowlisted `pnpm` scripts, and
  indirect bootstrap-file reads fail closed; add needed variants as reviewed
  package scripts.
- Project hooks supplement the command sandbox, approval prompts, repository
  Git hooks, and CI. They do not replace any of those boundaries, and Codex
  ignores them when the project is untrusted or their current hash has not been
  approved.
- The local environment targets Linux first. It contains no secrets and starts
  the app through the repository-documented BWS command.

## Scripts

```bash
pnpm dev | build | start
pnpm typecheck | lint | format | format:check
pnpm agent:check | agent:garden
pnpm test | test:watch | test:render | test:coverage
pnpm test:db | test:db:agent-tools | test:db:attribution-products-csv-import
pnpm test:e2e | test:e2e:trace
pnpm check:db-test-entry-points
pnpm check:dependency-waivers # add --shape-only to skip the expiry comparison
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
pnpm attribution:spend-coverage:backfill # dev DB only; no production wrapper yet
pnpm meta:url-spend:ingest | meta:url-spend:ingest:prod
pnpm northbeam:ingest | northbeam:ingest:prod
pnpm intelligems:sync | intelligems:sync:prod
pnpm intelligems:reconciliation:rollout | intelligems:reconciliation:rollout:prod
pnpm meta:token:check
pnpm mcp:analytics
pnpm managed-agents:sync | managed-agents:deploy
pnpm managed-agents:audit # read-only; non-zero on drift, or on a stale runbook claim
```

Run only one database-touching entry point at a time: every `test:db*` entry
point sweeps shared fixtures at startup, and e2e seeds and cleanup can race
db-test assertions that consult global state. See "Database integration tests"
above for the full rule.

## Continuous integration

`.gitlab-ci.yml` holds four jobs with separate triggers.

`verify` is the pre-merge gate. It runs on every merge request pipeline and on
pushes to `main`, installs from a frozen lockfile in a clean container, and
then runs `pnpm typecheck`, `pnpm test:coverage`, and `pnpm build`. It needs no
CI/CD variables and no secrets. It duplicates the Git hooks on purpose: the
hooks are the fast local loop and prove that one checkout passes, while this
job is the only check that the exact commit being merged installs and passes
somewhere nobody has configured. Even `pnpm typecheck`, the closest thing to a
repeat, differs where it matters: pre-commit runs `tsc` only when a commit
stages TypeScript, and against whatever generated route types happen to be
sitting in the working tree, while this regenerates them first and runs
regardless of what the commit touched. It matters that all of this happens
pre-merge, because the first remote build is Vercel's, and that one applies
production database migrations before it builds the app.

`migration-validation` is the second pre-merge gate, on the same triggers, and
it exists because `verify` cannot answer any of its four questions. It starts a
throwaway Postgres service container — pinned to the major the Neon branches
run — applies every migration in `app/lib/db/migrations` to it from empty,
applies the committed seed to the result twice, regenerates from
`app/lib/db/schema.ts` and fails if a new migration appears, and finally builds
a second database directly from `app/lib/db/schema.ts` and compares the two.
The first step catches SQL that generates fine and fails on apply. The second
catches seed data the migrated schema will not accept — a not-null column no
seed row supplies, a lookup row whose foreign key no longer resolves — and, on
the repeat, a seed that is not idempotent, which would break every deploy after
the one that introduced it. The third catches a schema edit whose migration was
never generated. The fourth is the only one that catches a migration SQL file
edited by hand after it was generated: such an edit applies cleanly, and it
leaves the snapshot that regeneration compares against agreeing with the
schema, so only the database it built disagrees. All four would otherwise be
found by the Vercel production build described above, after merge, against the
real database; that build migrates and then seeds, so the seed was the half with
no gate in front of it. The job holds no credentials: its container trusts local
connections and is discarded when the job ends. It depends on the `pg`
devDependency, which no application code imports — see
[`pg` is load-bearing](docs/dependency-policy.md#pg-is-load-bearing)
before removing it.

The seed step runs `pnpm db:seed:validate`, not `pnpm db:seed`. The application
database client speaks Neon's SQL-over-HTTP protocol and cannot address a plain
Postgres server at all, so `scripts/validate-seed.ts` connects with `pg` and
hands that client to the same `seedDatabase` the production deploy calls. The
seed statements under test are the committed ones; only the transport differs.

The schema comparison is deliberately narrow, because a check that reddens on
formatting gets switched off. It reads both databases through the same
`pg_catalog` queries and compares what Postgres itself renders, so a check
constraint written `IN ('a','b')` and one written `= ANY (ARRAY['a','b'])` come
back as one string, and column order — which a migrated database and a
one-pass build will almost always disagree about, harmlessly — never reaches
the diff at all. `scripts/migrated-schema-catalog.ts` lists what is compared
and what is left out. To run it against a local throwaway Postgres, point
`DATABASE_URL` at it, apply the migrations, then run
`pnpm db:check-migrated-schema`; it creates and drops one database beside the
one you name, and refuses a host in the production allowlist outright.

`managed-agent-drift-audit` runs only on its schedule — see [The scheduled
audit](docs/managed-agents.md#the-scheduled-audit).

`dependency-waiver-expiry` also runs only on that schedule. It reports
release-age waivers in `pnpm-workspace.yaml` that are past the removal date
recorded in their comment, which is a thing only the calendar can change, so no
merge gate could catch it. The half of that contract a commit can break — a
waiver with no dated comment, or one missing from the ledger in
[Release-Age Waivers](docs/dependency-policy.md#release-age-waivers) — is
checked by `pnpm agent:check` instead, and so fails on the merge request that
introduces it.

Tags and pushes to branches other than `main` still create no pipeline, and a
branch with an open merge request gets one pipeline, not two.

Two things live outside the repo, in **Settings → Merge requests**: **Pipelines
must succeed**, which is what actually blocks a merge on a red `verify` or
`migration-validation`, and **Skipped pipelines are considered successful**.
Enable the merge check only after a green pipeline has run on `main`; turning
it on while some open MR has no pipeline yet would block that MR, since an MR
without a pipeline cannot satisfy the check.

## Deployment

Deployed on Vercel via `@vercel/react-router`. Commits to `main` deploy to
the production environment automatically; PRs get preview URLs with their
own env scope. Before a production application build, Vercel runs
`pnpm db:deploy:prod`, which verifies the production deployment context and
database host, applies pending Drizzle migrations, and inserts any missing
idempotent seed rows. Preview and local builds skip this production database
step. Migrations must remain compatible with the currently serving application
because the database update precedes promotion of the new deployment.

### Skew protection

Browser tabs left open across a production deploy keep referencing the previous
deployment's hashed route-module chunks; without protection those requests 404
and React Router reloads the current page instead of completing the navigation.
`app/entry.server.tsx` sets Vercel's `__vdpl` skew-protection cookie (scoped to
`/assets`, see `app/lib/routing/skew-protection.server.ts`) on document
responses so stale tabs keep fetching assets from their own deployment. This
only activates when **Skew Protection** is enabled in the Vercel project
settings (Settings → Advanced), which also requires the "Enable access to
System Environment Variables" project setting; set the skew-protection Maximum
Age to at least a full workday so overnight tabs stay covered. Without the
dashboard toggle the cookie is not set and the pre-existing reload behavior
remains.
