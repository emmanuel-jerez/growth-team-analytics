# Code Map

Use this map after `docs/AGENTS.md` when you need to find the right edit path
quickly. It describes where behavior lives today and the boundaries agents
should preserve while refactoring.

## Route Layout

- `app/routes.ts` is the route registry. Public utility routes are mounted
  directly, while dashboard pages sit under `app/routes/protected.tsx`.
- `app/routes/protected.tsx` is the authenticated layout boundary. It requires
  a signed-in Clerk user, not a Clerk organization. Routes under it must stay
  private/no-store and must not return public cache headers.
- The pages under that boundary are `home.tsx` (`/`), `attribution.tsx`
  (`/attribution`), `attribution.products.tsx` (`/attribution/products`),
  `protected.unit-demand.tsx` (`/unit-demand`), `protected.url-mappings.tsx`
  with its `.coverage-review` page and `.coverage-ad-search` resource route
  (`/admin/url-mappings/*`), and `protected.intelligems-url-tests.tsx`
  (`/admin/intelligems-url-tests`). `protected.cro-split-tests.tsx` is mounted
  only as a legacy redirect to the Intelligems page. All are React Router
  route modules: keep loader, headers, meta, and route-level composition there
  and move reusable domain logic into `app/lib/` or route-adjacent helpers.
- Larger routes split their loader, action, filters, revalidation, and types
  into sibling files (`<route>.loader.server.ts`, `<route>.action.server.ts`,
  `<route>.filters.ts`, `<route>.revalidation.ts`, `<route>.types.ts`) rather
  than growing one module. Follow the split that already exists for the route
  you are editing.
- Route sibling `*.types.ts` files hold route-local data contracts. Preserve
  this pattern when creating new route modules or extracted helpers.
- Cron API routes live in `app/routes/api.cron.*.ts` and delegate to ingest
  modules. Keep route handlers thin so auth, scheduling, and ingest behavior are
  easy to review separately.
- Read-only agent endpoints live in `app/routes/api.agent-tools.*.ts` over
  helpers in `app/lib/agent-tools/`. They authenticate with per-consumer
  bearer tokens, never Clerk sessions, and their bounds and response contract
  are documented in `docs/agent-tools.md`. Two more handlers sit outside the
  Clerk boundary and carry their own bearer or signature check:
  `api.meta-token-health.ts` and `api.webhooks.gitlab.neon-preview-cleanup.ts`.
  `api.dev.server-cache-reset.ts` has no token; it 404s unless
  `NODE_ENV=development`.

## Dashboard Grid And Model Logic

- Shared table/grid UI lives in `app/components/WideGrid/` and
  `app/components/SplitGrid/`, and small controls live in `app/components/`.
  These components should stay generic and free of database imports.
- `WideGrid` renders one table covering one or more column groups; pass
  `onSort` to make its headers sortable. `SplitGrid` renders the same rows as
  one `WideGrid` per column group, each panel owning its own sort state. The
  comparator is pure and lives in `app/components/WideGrid/WideGrid.sort.ts`.
- Attribution funnel model helpers live in `app/lib/attribution/`. This
  is the preferred home for pure funnel, row, total, and display derivation that
  can be tested without React Router.
- Attribution data access helpers use `.server.ts` files in
  `app/lib/attribution/`. Keep database reads server-only and pass serialized
  data into route/UI components.
- Cross-route formatting helpers live under `app/lib/formatting/`. Keep
  null-as-zero aggregation semantics separate from null-as-missing display
  semantics so analytics output remains reviewable.
- Month descriptors live in `app/lib/months/`; marketplace-day pending-row logic
  lives in `app/lib/time/`.

## Ingest Lifecycle

- Ingest routes call server modules under `app/lib/ingest/`; CLI entrypoints are
  colocated in those modules and exposed through `pnpm` scripts.
- Source vocabulary is centralized in `app/lib/ingest/ingest.types.ts` and
  source-specific `*.types.ts` files. Keep strings aligned with
  `ingest_runs.source`.
- Amazon SP-API ingest is in `amazon-ingest.server.ts`, with client and
  transform code split into `amazon-spapi-client.*` and `amazon-transform.*`.
- Amazon Attribution PERFORMANCE ingest is in `attribution-ingest.server.ts`;
  PRODUCTS uses the separate `attribution-products-*` validator, transform,
  DAO, and ingest modules. Both share the transport/auth client, while their
  fact grains and ingest-run sources remain isolated.
- Meta URL-matched spend ingest is in `meta-url-matched-spend.server.ts`, with
  campaign parsing, creative URL extraction, and marketing client modules
  nearby.
- Intelligems raw sync is in `intelligems-ingest.server.ts`, with the
  read-only External API client in `intelligems-client.server.ts` and snapshot
  persistence in `intelligems-dao.server.ts`.
- Northbeam ad-level ingest is in `northbeam-ingest.server.ts`, with the async
  export client in `northbeam-client.server.ts`, CSV parsing and row building
  in `northbeam-transform.server.ts`, and window-replacing persistence in
  `northbeam-dao.server.ts`. Scheduled daily at 14:30 UTC through
  `api.cron.northbeam-ingest.ts`, with the same modules serving manual and
  backfill runs from the CLI. See
  [`docs/northbeam-ingest-runbook.md`](./northbeam-ingest-runbook.md).
- Intelligems URL testing comparison logic is in
  `app/lib/intelligems-url-testing/`. It reads synced split URL members against
  active URL mappings, Meta ad-group URL mappings, and CRO split-test rows, then
  returns mismatch and suggested-action codes. The rollout modules in the same
  directory own the shared July cohort predicate, read-only classification,
  approved append-only dispositions, and operator-visible capture/crosswalk/
  attempt evidence. The automatic reconciliation server consumes the same
  cohort predicate before mutating CRO rows. The legacy manual reconciliation
  server remains available as an operator retry path. Ad-group drilldown
  control/variant annotations also live in this directory and read Intelligems
  rows directly so stale local CRO member roles do not decide those labels.
- The user-facing manual CRO split-test admin module has been retired. The
  protected `/admin/cro-split-tests` route remains only as a legacy redirect to
  `/admin/intelligems-url-tests`; current operator workflow starts from the
  Intelligems URL test review page.
- Production-write wrappers live in `scripts/*-prod.sh` and must follow
  `docs/prod-write-scripts.md`.

## Operational Alerting

- `app/lib/operational-incidents/` owns the durable ledger behind alerts. The
  DAO is the whole surface a consumer needs: open an incident, remember its Slack
  thread, list what a source has not finished with, close one out. Three reads
  rather than one: a failure is only ever `open`, a mapping proposal waits for a
  human in `proposal_pending`, and a proposal that has already closed still
  records which coverage rows and dates were reported — which is what lets triage
  say something once instead of on every run. The pure `operational-incidents.ts`
  beside it holds the evidence bounds and enforces them on write and again on
  read.
- `app/lib/alert-delivery/` owns outbound delivery. `slack-delivery.server.ts`
  posts and replies in threads; `narration.server.ts` makes one Claude Messages
  call to phrase an alert.
- The rule that shapes both: **code assigns the facts, severity, and blast
  radius; the model only writes the sentence.** Anything that must classify
  identically every time is deterministic code, so `narration-contract.ts` is
  pure and resolves the MER direction itself rather than letting the model infer
  it. Every narration failure — missing key, outage, refusal, contract violation
  — degrades to a code-assembled sentence rather than dropping the alert.
- `app/lib/operational-alerts/` is the first consumer of both, and the only one
  the scheduled routes call. `alert-classification.ts` holds the static
  source-to-blast-radius map and the whitelist that turns an error's class into
  a category slug; `incident-recovery.ts` holds the date arithmetic that decides
  what a failure cost and when a later run has given it back;
  `operational-alerts.server.ts` is the orchestration, and swallows its own
  failures so an alert can never break the job it reports on.
- `app/lib/mapping-triage/` is the second consumer, and the only one that runs on
  a _successful_ run: it proposes mappings for unmapped Meta destination URLs and
  settles proposals a mapping has since answered (`docs/mapping-triage.md`).
  `mapping-candidates.server.ts` holds the drafting and abstention rules,
  `mapping-proposal-message.ts` the sentences and the coverage-review deep link,
  `mapping-triage.server.ts` the orchestration. It reads the coverage internals
  directly rather than through an endpoint, and reuses `incident-recovery.ts` for
  the date arithmetic — the question "did this run write the dates?" is the same
  one whether the answer is called a recovery or a recapture.
- Which dates a source has actually covered is read through
  `app/lib/ingest/ingest-run-coverage.server.ts`, kept apart from
  `last-ingest-run.server.ts` because one answers a reporting-date question and
  the other a wall-clock "last updated" one.

## Database Invariants

- The Drizzle schema lives in `app/lib/db/schema.ts`; generated migrations live
  in `app/lib/db/migrations/` and should be generated, not hand-edited.
- Lookup tables use stable slugs/codes as primary keys. Add products, channels,
  countries, or ingest source names through `app/lib/db/seed.ts` when possible.
- Fact tables store spend and revenue, not ROAS. Compute ROAS in queries with a
  divide-by-zero guard.
- `daily_summary` stores daily totals and MER intentionally, even when they are
  derivable, so historical dashboard figures remain durable.
- Attribution-backed revenue reads should use
  `daily_attribution_revenue.revenue_with_brb` so BRB stays in the numerator.
- `channel_targets` relies on `NULLS NOT DISTINCT` for nullable product
  fallback rows.

## Safe Edit Paths

- For UI-only changes, prefer `app/components/`, route-local components, or
  `app/routes/*.tsx` files that do not import `~/lib/db`.
- For pure analytics behavior, prefer `app/lib/attribution/`,
  `app/lib/formatting/`, or route-adjacent model files
  with focused tests.
- For ingest behavior, edit the smallest source-specific module and its local
  tests before introducing shared lifecycle helpers.
- For database changes, update `schema.ts`, generate migrations with the
  project script, and update `seed.ts` only for canonical lookup data.
- For agent-facing guidance, use `docs/` for durable project orientation and
  `.agents/skills/growth-team-analytics/rules/` for Codex-specific rules.

## Project Guidance

- Do not write credentials, tokens, database URLs, private keys, or
  `BWS_ACCESS_TOKEN` into repository files.
- Existing project guidance belongs in `docs/` and
  `.agents/skills/growth-team-analytics/rules/`.
