# TikTok → Amazon Halo Measurement (AMC)

```yaml
plan:
  id: tiktok-halo-amc-measurement
  version: 3
  status: blocked
  primary_consumer: claude
  repository: growth-team-analytics
  current_mr: null
  completed_mrs: [MR-01]
  next_mr: MR-02
  merge_order: [MR-01, MR-02, MR-03, MR-04]
  parallel_groups:
    - [MR-02, MR-03]
  branch: null
  worktree: null
  head_ref: main
  head_sha: resolve_from_head_ref
  reviewed_head_sha: 1bc4dab200bb66e5c175db718b359497d0387bd2
  updated_at: 2026-08-06T00:00:00Z
  checkpoint_phase: awaiting_external_access
progress:
  MR-01: complete
  MR-02: blocked
  MR-03: blocked
  MR-04: pending
next_action: collect the AMC schema/access evidence, then activate MR-02
```

## Executor Contract

- Startup: `CLAUDE.md` auto-loads; invoke the `growth-team-analytics` skill,
  read `docs/AGENTS.md`, this plan, and the rules named under Governing
  Context. Verify the checked-out branch and HEAD against the checkpoint, then
  revalidate the external contract required by the next MR.
- Activation: set exactly one MR to `active`, set `current_mr`, branch,
  worktree, and exact `next_action`, and checkpoint this file before
  implementation edits.
- Implementation: one write owner and at most one `current_mr`. The
  `parallel_groups` entry describes dependency and file-ownership eligibility;
  it does not authorize concurrent mutation of this plan. Truly concurrent
  MR-02/MR-03 work requires separate MR execution-state artifacts and one
  initiative rollup owner.
- Completion: satisfy the active MR's exit conditions, record bounded evidence,
  merge or otherwise record the MR outcome, then run the repository's
  independent MR review loop
  (`.claude/skills/growth-team-analytics/workflows/mr-review-loop.md`).
- Stop: do not guess external fields, identifiers, joins, permissions, or
  semantics. Checkpoint the blocker, safe work already completed, and the
  minimum evidence or decision needed to resume.
- Checkpoint: update initiative state, MR state, discoveries, decisions,
  verification, risks, and `next_action` after material findings, verification,
  handoff, compaction, task switching, blocking, or completion.

## Objective

Deliver a protected weekly report that separates Amazon purchases into
Amazon-ad-exposed and organic cohorts, then relates organic lift to TikTok paid
and organic activity at 0-, 1-, and 2-week lags.

The MVP is complete when a bounded, repeatable AMC pull persists Retail
Purchases and Shopping Insights aggregates and the protected `/tiktok-halo`
report displays weekly total, ad-exposed, and organic sales at account level
and for mapped hero products supported by the returned data.

The initiative is complete when scheduled AMC and TikTok ingests feed the full
report, locked baseline and reliability inputs are operational, all acceptance
and validation gates are represented, and each MR has passed its exit
conditions.

## Scope Exclusions

- This is a proxy/correlation model, not TikTok click attribution.
- Branded-search/SQP data remains external corroboration; this initiative does
  not ingest it.
- No manual upload or data-entry UI for AMC or TikTok facts.
- No raw AMC impression, event, or customer-level rows leave AMC when the
  workflow query can aggregate the cohort in AMC.
- No budget automation or causal claim based only on implied halo ROAS.
- No new standalone application; this remains a module of this repository.

## Governing Context

- Repository and domain: `CLAUDE.md`, `docs/AGENTS.md`, `docs/code-map.md`,
  `docs/data-model.md`
- Planning and resume:
  `.claude/skills/growth-team-analytics/rules/docs-plans.md`,
  `.agents/skills/growth-team-analytics/workflows/durable-execution.md`
  (the durable-execution workflow has no `.claude/` twin yet; read it from
  `.agents/` — read-only, and never edit `.codex/`)
- Data, ingest, and security:
  `.claude/skills/growth-team-analytics/rules/db-ingest.md`,
  `.claude/skills/growth-team-analytics/rules/security-env.md`,
  `docs/prod-write-scripts.md`, `docs/secrets.md`
- Routes and UI:
  `.claude/skills/growth-team-analytics/rules/route-modules.md`,
  `.claude/skills/growth-team-analytics/rules/api-routes.md`,
  `.claude/skills/growth-team-analytics/rules/react.md`,
  `.claude/skills/growth-team-analytics/rules/file-structure.md`,
  `.claude/skills/growth-team-analytics/rules/styling.md`,
  `.claude/skills/growth-team-analytics/rules/frontend-interactions.md`,
  `.claude/skills/growth-team-analytics/rules/playwright-visual.md`,
  `docs/route-cache-policy.md`
- Verification:
  `.claude/skills/growth-team-analytics/rules/testing.md`

Staleness caveat (D-009): commit `ba8711d` updated
`.agents/skills/growth-team-analytics/rules/db-ingest.md` and
`rules/security-env.md` for automated Vercel production migrations, and the
`.claude/` twins have not yet been re-synced. Where the two trees disagree on
production database deployment, `docs/prod-write-scripts.md` is authoritative.

## Stakeholder Decisions

- Build spec owner/date: Max Hale, July 2026.
- Both AMC and TikTok edges are API ingests with scheduled workflows; manual
  CLI execution is an operational trigger, not the primary data-entry method.
- Baseline source window is April 1–May 31, 2026. The locked baseline uses only
  the eight full ISO weeks from Monday April 6 through Sunday May 31.
- Pulled-back ad spend during the baseline is accepted.
- June 1–15, 2026 is a known buy-box-loss window. Max owns confirmation of the
  exact account/product scope and any additional dates.
- Weeks with reliability flags remain visible but are excluded from
  correlation interpretation.
- The initial report is a protected dashboard, not a recurring export.

## Initiative Invariants

- The AMC workflow defines the ad-exposed cohort from DSP and Sponsored Ads
  exposure and subtracts it from Retail Purchases totals. Shopping Insights is
  corroborating behavior data; it does not change the purchase-cohort
  subtraction.
- Organic sales and purchasers are derived as `total - ad_exposed`; they are
  not separate facts.
- Organic lift, lift percent, and implied halo ROAS are query-time values.
  Divide-by-zero or missing-spend cases return no ratio.
- `product_slug = NULL` is the explicit account total, not an unknown product
  and not the sum of the selected hero products.
- AMC ASIN output maps through `product_external_ids` rows with source
  `amazon_child_asin` (the `AMAZON_CHILD_ASIN_SOURCE` constant in
  `app/lib/ingest/attribution-products-dao.server.ts`). Unmapped returned
  ASINs fail the affected ingest before writes; they are never silently
  discarded or folded into account/product rows.
- Facts use ISO Monday `week_start` values. Baseline periods contain complete
  Monday–Sunday weeks. Database checks (`ISODOW = 1`) already enforce this at
  the persisted grain.
- Ingest date ranges are finite. Re-runs are idempotent at the persisted fact
  grain and create bounded, secret-free `ingest_runs` audit evidence through
  `app/lib/ingest/ingest-lifecycle.server.ts` helpers.
- Raw customer identifiers and event/impression rows do not persist in the app
  database.
- API credentials, tokens, database URLs, and `BWS_ACCESS_TOKEN` live only in
  Bitwarden Secrets Manager, Vercel secrets, or an OS keychain. `.env*` may
  contain non-sensitive identifiers/configuration only (client IDs and profile
  IDs follow the documented `AMAZON_ADS_*` precedent in `docs/secrets.md`).
- Every production-writing CLI has a `scripts/*-prod.sh` wrapper and calls
  `assertProdSafety` before writes. Additionally, since `ba8711d`, merged
  migrations auto-apply to production during the Vercel build
  (`pnpm db:deploy:prod` in the checked-in `buildCommand`) before the new app
  is promoted — every new migration must be backward-compatible with the
  currently serving application.
- Before any manual ingest or upstream report-generating execution, compare the
  current time with every schedule in `vercel.json` (five crons at revision
  `1bc4dab`). Stop for user confirmation inside the ±30-minute cron safety
  window.
- `/tiktok-halo` is registered inside the `layout("routes/protected.tsx", ...)`
  block in `app/routes.ts` — protection comes from that layout's `requireAuth`
  middleware, not from the route filename — and always returns
  `Cache-Control: private, no-store` via an exported `headers` function.
- Vercel cron route `config` exports remain direct object literals. A new cron
  route must be added in four places or guardrails fail: the route module,
  `app/routes.ts`, `vercel.json`, and `EXPECTED_CRON_CONFIGS` in
  `scripts/check-vercel-cron-config.mjs`;
  `app/routes/cron-route-registration.test.ts` cross-checks `app/routes.ts`
  against `vercel.json`.
- New `bws run -- pnpm <script>` invocations are blocked by
  `.claude/hooks/bws-guard.mjs` until a harness-improvement allowlist entry
  exists (precedent:
  `docs/harness-improvements/allow-attribution-products-bws-scripts.json`).

## Source Authority

Use sources in this order for each implementation decision:

1. Stakeholder decisions recorded above and any later dated written
   clarification from Max/Emi.
2. A fresh authenticated J Cole AMC schema/access capture: exact dataset,
   table, field, join-key, template/workflow, schedule, privacy, and result
   contracts available to this advertiser seat.
3. Current official Amazon Ads/AMC documentation for the confirmed APIs and
   datasets, re-fetched when MR-02 starts.
4. Current official TikTok for Business developer documentation for the
   approved paid and organic APIs, re-fetched when MR-03 starts.
5. Checked-in repository contracts and the governing context above.

The stakeholder shorthand “FSI,” “Amazon Shopping Insights,” or “Flexible
Shopping Insights” is not an implementation identifier. MR-02 must record the
exact name exposed by the authenticated AMC schema before client or query
contracts are finalized.

Do not store screenshots, raw schema dumps, tokens, customer-level data, or API
payloads in this plan. Record only secret-free identifiers and conclusions
needed to reproduce the implementation decision.

## Reference Implementation Pattern

The Amazon Attribution Products pipeline (commits `2223a91`, `6551b0a`,
`05f968e`, `00c329e` — all merged after this plan's previous review point) is
the canonical end-to-end template for MR-02 and MR-03. Read these files before
designing the AMC or TikTok modules; prefer their shapes over inventing new
ones:

| Concern                      | Template file(s)                                                                                                                                 |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| HTTP client + retry + error  | `app/lib/ingest/attribution-client.server.ts` on top of `app/lib/ingest/amazon-request-layer.server.ts`                                          |
| LWA OAuth primitives         | `fetchLwaAccessToken`, `createLwaTokenCache` in `amazon-request-layer.server.ts` (each client owns its own cache instance)                       |
| Runtime validation/transform | `app/lib/ingest/attribution-products-transform.server.ts` (Zod schema typed `z.ZodType<...>`, duplicate collapsing, `numeric(14,2)` guards)      |
| DAO + idempotent writes      | `app/lib/ingest/attribution-products-dao.server.ts` (delete-then-upsert in window, batched inserts, ASIN→slug enrichment, fail on unmapped ASIN) |
| Orchestrator + CLI           | `app/lib/ingest/attribution-products-ingest.server.ts` (window parsing/validation, out-of-window row rejection, unattended mode)                 |
| Run auditing                 | `app/lib/ingest/ingest-lifecycle.server.ts` (`startIngestLifecycle`, `failIngestLifecycle`, `computeDefaultIngestWindow`, `parseCliWindow`)      |
| Prod safety                  | `app/lib/ingest/prod-safety.server.ts` + `scripts/attribution-products-ingest-prod.sh` (six-step wrapper shape)                                  |
| Cron route                   | `app/routes/api.cron.attribution-products-ingest.ts` (bearer `CRON_SECRET`, fail-closed 401, `config = { maxDuration: ... }` literal)            |
| Protected report route       | `app/routes/attribution.products.tsx` + `.types.ts` + `.render.test.tsx`; server reads in `app/lib/attribution-products/*.server.ts`             |
| Components                   | `app/components/AttributionProducts/<Component>/<Component>.tsx` + `.types.ts`                                                                   |
| E2E                          | `tests/e2e/attribution-products.spec.ts` with `tests/e2e/fixtures/e2e-database.ts`                                                               |
| Operator runbook             | `docs/amazon-attribution-products-runbook.md`                                                                                                    |

What the template does not cover (MR-02 must build fresh, from the confirmed
AMC contract): AMC instance/workflow endpoints, async workflow submit + poll,
and AMC-specific headers. No AMC client, AMC env var, or async workflow-polling
helper exists anywhere in the repo today.

LWA gotcha recorded in code comments: a refresh token minted for a different
LWA app returns HTTP 500 `ServerError`, not 400 — remember this when debugging
AMC auth, and confirm whether the AMC API accepts the existing Amazon Ads LWA
app or needs its own app/scope before reusing
`AMAZON_ADS_CLIENT_ID`/`AMAZON_ADS_CLIENT_SECRET`/`AMAZON_ADS_REFRESH_TOKEN`.

## Architecture And Dependencies

```text
MR-01 foundation (merged commit 8aed904)
├── MR-02 AMC ingest + MVP report ──┐
└── MR-03 TikTok ingest ────────────┼── MR-04 full report + scheduling
                                   ┘
```

Ownership map:

| Area                                            | Durable owner                                                                        |
| ----------------------------------------------- | ------------------------------------------------------------------------------------ |
| Weekly fact schema and pure halo calculations   | `app/lib/db/schema.ts`, `app/lib/tiktok-halo/`                                       |
| AMC client, transforms, persistence, and CLI    | `app/lib/ingest/amc-*`                                                               |
| TikTok client, transforms, persistence, and CLI | `app/lib/ingest/tiktok-*`                                                            |
| Report reads and display derivation             | `app/lib/tiktok-halo/*.server.ts` and route-local modules                            |
| Protected report route                          | `app/routes/tiktok-halo.*` (registered inside the protected layout), `app/routes.ts` |
| Report components                               | `app/components/TiktokHalo/`                                                         |
| Scheduled triggers                              | `app/routes/api.cron.*`, `vercel.json`, `scripts/check-vercel-cron-config.mjs`       |
| Production CLI boundaries                       | `scripts/*-prod.sh`, `package.json`, `README.md`                                     |

Route-file naming (`tiktok-halo.tsx` vs `protected.tiktok-halo.tsx`) is an
implementation choice; both shapes exist on `main`. Protection is conferred by
registration inside the protected layout in `app/routes.ts`, and the private
no-store `headers` export is required either way
(`app/routes/protected-route-cache.test.ts` enforces it).

Recommended merge order is MR-01 → MR-02 → MR-03 → MR-04. MR-02 and MR-03 are
dependency-eligible for parallel development after separate state artifacts
and non-overlapping ownership are assigned, but sequential execution is the
default because both may touch shared scripts, documentation, ingest
vocabulary, and this plan.

## External Dependencies And Activation Gates

| Dependency                                 | Owner                 | Minimum activation evidence                                                                                                                                                             | Blocks                   |
| ------------------------------------------ | --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| AMC API access for the advertiser instance | Max/J Cole           | Secret available through the approved secret path; authenticated read succeeds without exposing the secret                                                                              | MR-02                    |
| AMC schema and workflow contract           | J Cole schema session | Exact dataset/table/field identifiers, cohort join keys, permitted query templates, result grain, workflow polling, scheduling, privacy thresholds, and bounded historical availability | MR-02                    |
| TikTok paid API access                     | Max/Riley             | Approved app/account scope and authenticated bounded read for spend; the shared client and daily spend facts land via the completeness plan's MR 3 first (DEC-007)                      | Paid portion of MR-03    |
| TikTok organic content access              | Max/Riley             | Approved account scope and authenticated bounded read for post/view metrics, or a stakeholder decision to defer those columns                                                           | Organic portion of MR-03 |
| Buy-box reliability dates/scope            | Max                  | Secret-free date ranges with account/product scope                                                                                                                                      | MR-04 reliability data   |

If TikTok paid access arrives before organic access, do not silently write
organic zeros. `weekly_tiktok_activity_facts.paid_spend`,
`organic_post_count`, and `video_views` are all `NOT NULL` today (see R-003),
so a paid-only grant forces an explicit choice: split MR-03, or persist
missingness through a generated forward migration. Checkpoint that decision.

## MR Contracts

### MR-01: Schema And Calculation Foundation

```yaml
mr:
  id: MR-01
  status: complete
  depends_on: []
  parallel_with: []
  objective: establish durable weekly grains and pure halo calculations without external calls
  owns:
    - app/lib/db/schema.ts
    - app/lib/db/db.types.ts
    - app/lib/db/migrations/0029_flowery_ken_ellis.sql
    - app/lib/db/migrations/0030_bouncy_cloak.sql
    - app/lib/db/migrations/0031_rapid_nebula.sql
    - app/lib/db/migrations/meta/
    - app/lib/db/tiktok-halo.db.test.ts
    - app/lib/tiktok-halo/
    - app/lib/ingest/ingest.types.ts
    - docs/data-model.md
  must_not_touch:
    - live AMC or TikTok APIs
    - protected report routes
    - vercel.json
  next_action: none
```

Delivered by merged commit `8aed904a318280401d37cba513633f8672c7f747`:

- Weekly AMC purchase, Shopping Insights, and TikTok activity facts
  (`weekly_amc_purchase_facts`, `weekly_amc_shopping_insight_facts`,
  `weekly_tiktok_activity_facts`) with Monday/non-negative/exposed-subset
  checks and `NULLS NOT DISTINCT` grains.
- `reliability_windows` and versionable `tiktok_halo_baselines` storage.
- Pure calculation module `app/lib/tiktok-halo/tiktok-halo.ts`:
  `deriveOrganicCohort`, `compareOrganicSalesToBaseline`,
  `calculateImpliedHaloRoas`, `activityWeekStartForLiftWeek`,
  `findLaggedTiktokActivity`, `buildWeeklyHaloRows`, `annotateReliability`,
  with types, fixtures, and tests alongside.
- `amc` ingest-source vocabulary and matching data-model documentation.

Exit when:

- Complete. Any contract change discovered in MR-02 or MR-03 requires a
  documented compatibility decision and generated follow-up migration
  (numbering currently continues at `0039_*`; `0032`–`0035` were consumed by
  Intelligems and Attribution Products, `0036` by the completeness plan's
  `daily_spend_coverage`, and `0037`–`0038` by the Campaign product CSV
  import); do not rewrite historical migrations.

### MR-02: AMC Ingest And MVP Report

```yaml
mr:
  id: MR-02
  status: blocked
  depends_on: [MR-01]
  parallel_with: [MR-03]
  objective: persist bounded AMC weekly cohorts and display the protected MVP split
  owns:
    - app/lib/ingest/amc-*
    - app/lib/tiktok-halo/*.server.ts
    - app/routes/tiktok-halo.*
    - app/components/TiktokHalo/
    - app/routes.ts
    - scripts/amc-ingest-prod.sh
    - docs/amc-runbook.md
    - package.json
    - README.md
    - docs/data-model.md
    - docs/secrets.md
  must_not_touch:
    - app/lib/ingest/tiktok-*
    - app/routes/api.cron.tiktok-*
    - vercel.json
    - stored halo ROAS or organic-lift columns
  next_action: obtain and checkpoint the authenticated AMC schema/workflow contract
```

Requirements:

- Implement an AMC client boundary, source-owned runtime validation, workflow
  submission/polling, transform, DAO, orchestrator, and CLI using the confirmed
  API contract, mirroring the Reference Implementation Pattern decomposition.
  Reuse `amazon-request-layer.server.ts` HTTP/retry/error primitives and
  `ingest-lifecycle.server.ts` audit helpers; build the async workflow
  submit/poll layer fresh from the confirmed contract.
- Resolve the AMC auth question before coding the client: same Amazon Ads LWA
  app (reuse `AMAZON_ADS_*` values with a separate token cache) or a new LWA
  app/scope (new env vars registered in `docs/secrets.md`, secrets in BWS
  only, non-sensitive IDs in `.env.local`). Checkpoint the decision.
- Query Retail Purchases plus DSP/Sponsored exposure inside AMC so persisted
  output contains only weekly aggregate total/ad-exposed sales and purchasers.
- Fetch confirmed Shopping Insights aggregates for the same bounded weeks and
  account/product scopes.
- Validate complete ISO weeks, non-negative values, exposed-as-subset,
  currency/unit semantics, and ASIN mapping (via `product_external_ids`,
  source `amazon_child_asin`) before a transaction writes either dataset.
- Re-running the same range replaces/upserts the same fact grain without
  duplicates or partial mixed-contract results.
- Record `ingest_runs` success/failure and bounded coverage counts without
  payloads, customer identifiers, or secrets.
- Provide development and production CLI scripts (`amc:ingest`,
  `amc:ingest:prod`). The production command uses the required wrapper and
  `assertProdSafety`; README's Scripts section documents both. Add the
  harness-improvement allowlist entry if the dev command runs under `bws run`.
- Add `/tiktok-halo` inside the protected layout with loader/data access in
  server-only modules and a private no-store `headers` export. MVP columns are
  week, scope, total sales, ad-exposed sales, and derived organic sales;
  missing/empty/error states are explicit.
- Write `docs/amc-runbook.md` following the attribution-products runbook shape
  (bounded windows, rerun semantics, failure triage, cron-safety check).
- If live AMC fields do not fit MR-01 storage, checkpoint the mismatch and
  approve the smallest generated forward migration (`0039_*` or later,
  backward-compatible with the serving app) before changing the model.
- Optional, checkpoint if taken: parameterize
  `app/lib/ingest/ingest-health.server.ts` (currently hard-scoped to
  `ATTRIBUTION_PRODUCTS_SOURCE`) so AMC coverage joins the ingest-health
  surface and the data-health-watchdog managed agent.

Verification:

- [ ] `pnpm test -- app/lib/ingest/amc app/lib/tiktok-halo app/routes/tiktok-halo app/routes/protected-route-cache.test.ts` — transforms, idempotency boundaries, cohort derivation, route states, and private caching
- [ ] `pnpm test:db` — weekly grains, transaction/upsert behavior, subset checks, and unmapped-ASIN failure
- [ ] `pnpm typecheck` — route, loader, client, and persisted contracts
- [ ] `pnpm lint` — project conventions
- [ ] One bounded historical full-week dev pull outside all cron safety windows — both datasets persist atomically and `ingest_runs` coverage is inspectable
- [ ] Playwright `/tiktok-halo` at desktop and mobile widths — populated, empty, flagged, and error states; no console/network failures

Exit when:

- The activation evidence is recorded, a bounded historical week is
  reproducible, AMC reruns are idempotent, the protected MVP displays live dev
  data, all verification passes, and MR/review identifiers are checkpointed.

### MR-03: TikTok Paid And Organic Ingest

```yaml
mr:
  id: MR-03
  status: blocked
  depends_on: [MR-01]
  parallel_with: [MR-02]
  objective: persist bounded weekly paid spend and approved organic activity
  owns:
    - app/lib/ingest/tiktok-*
    - app/routes/api.cron.tiktok-*
    - scripts/tiktok-ingest-prod.sh
    - scripts/check-vercel-cron-config.mjs
    - package.json
    - README.md
    - vercel.json
  must_not_touch:
    - app/lib/ingest/amc-*
    - app/routes/tiktok-halo.*
    - stored halo ROAS or organic-lift columns
  next_action: wait for the completeness plan's MR 3 to land the shared TikTok client, then obtain and checkpoint the organic API contract and extend the client
```

Coordination (DEC-007): `docs/plans/dashboard-metric-data-completeness.md`
MR 3 lands **before** this MR and owns the shared TikTok client, the
`api.cron.tiktok-*` route, `scripts/tiktok-ingest-prod.sh`, secret wiring, and
the `vercel.json`/`EXPECTED_CRON_CONFIGS` entries, delivering daily
`(date, channel, country, product)` spend facts into `daily_ad_performance`.
This MR then extends that client rather than fetching separately, and derives
`weekly_tiktok_activity_facts.paid_spend` by rolling the daily facts up to ISO
weeks (a daily pull aggregates to weekly, never the reverse). The `owns` list
above applies to the halo-specific extensions — weekly transforms/DAOs and the
organic-metrics client surface — not to re-creating the shared scaffolding.

Requirements:

- Re-fetch official TikTok documentation after access grants identify the
  usable APIs and versions; keep paid and organic permissions explicit.
- Extend the shared TikTok client landed by the completeness plan's MR 3 with
  any organic-metrics endpoints; implement halo-owned runtime validation,
  weekly transforms, DAO, orchestrator, manual CLI, thin cron route (if a
  separate weekly trigger is needed), and `ingest_runs` audit evidence,
  mirroring the Reference Implementation Pattern decomposition.
- Derive weekly paid spend from the daily `daily_ad_performance` facts; do not
  issue a second paid-spend pull against the TikTok API.
- Aggregate source data to ISO weeks using a documented account timezone and
  currency contract. Never mix currencies or silently treat missing activity
  as zero.
- Make reruns idempotent at `week_start` (the table's primary key). Preserve
  paid spend and organic post/view completeness semantics supported by the
  live API. `weekly_tiktok_activity_facts` has no product dimension and all
  three activity columns are `NOT NULL` — partial availability requires a
  checkpointed decision and a generated forward migration, not sentinel zeros.
- Add a production wrapper and `assertProdSafety` gate, plus README Scripts
  entries and any needed BWS allowlist harness-improvement entry.
- Add a non-conflicting Vercel schedule only after the manual historical pull
  passes. Register the cron in all four required places (route module with a
  literal `config` export, `app/routes.ts`, `vercel.json`,
  `EXPECTED_CRON_CONFIGS` in `scripts/check-vercel-cron-config.mjs`);
  `cron-route-registration.test.ts` and `pnpm vercel:check-cron-config` both
  gate this.

Verification:

- [ ] `pnpm test -- app/lib/ingest/tiktok app/routes/api.cron.tiktok app/routes/cron-route-registration.test.ts` — validation, week boundaries, currency/timezone behavior, idempotency, audit summaries, auth, sanitized errors, and cron registration
- [ ] `pnpm test:db` — persisted grain and missingness constraints
- [ ] `pnpm typecheck` — API, ingest, and cron contracts
- [ ] `pnpm lint` — project conventions
- [ ] `pnpm vercel:check-cron-config` — route registration, schedule, and direct config object (requires a prior `pnpm build`)
- [ ] One bounded historical dev pull outside all cron safety windows — paid and approved organic fields reconcile to source totals and rerun cleanly

Exit when:

- Paid and organic access decisions are explicit, a bounded historical pull
  reconciles and reruns idempotently, cron configuration passes, all
  verification passes, and MR/review identifiers are checkpointed.

### MR-04: Full Report, Operational Inputs, And AMC Schedule

```yaml
mr:
  id: MR-04
  status: pending
  depends_on: [MR-02, MR-03]
  parallel_with: []
  objective: operationalize baseline, reliability, lag analysis, full reporting, and AMC scheduling
  owns:
    - app/lib/tiktok-halo/
    - app/routes/tiktok-halo.*
    - app/components/TiktokHalo/
    - app/routes/api.cron.amc-*
    - scripts/tiktok-halo-*-prod.sh
    - scripts/check-vercel-cron-config.mjs
    - package.json
    - README.md
    - vercel.json
  must_not_touch:
    - persisted halo ROAS or organic-lift columns
    - SQP or branded-search ingestion
    - budget automation
  next_action: activate only after MR-02 and MR-03 are complete
```

Requirements:

- Add server-only report reads that select the exact locked baseline period and
  exact account/product scope; missing or duplicate baselines fail explicitly
  (matching `buildWeeklyHaloRows` semantics and the documented data-model
  contract).
- Add development and production-safe CLIs to compute/lock the Apr 6–May 31
  baseline and manage dated reliability windows. No manual-entry UI.
- Extend `/tiktok-halo` with TikTok spend, post/view metrics, selected lag,
  Shopping Insights context, baseline, organic lift dollars/percent, implied
  halo ROAS, and reliability flags.
- Show 0-, 1-, and 2-week lag interpretations without rewriting source weeks.
  Flagged weeks remain displayed and are excluded only from correlation
  interpretation.
- Add the AMC cron route and non-conflicting Vercel schedule after live manual
  AMC ingest is stable, registering it in all four required places. Confirm
  the Vercel plan's cron-count limit before adding schedules beyond the five
  existing at revision `1bc4dab`.
- Represent interpretation gates in the report or adjacent guidance:
  8–12 consecutive complete weeks, response in both up/down directions, at
  least three independent lift weeks corroborated by external branded search,
  and exclusion of unreliable weeks from correlation reads.
- Optional, checkpoint if taken: surface halo ingest health or weekly results
  through the managed-agents Slack delivery path (`agent-definitions/`,
  `docs/managed-agents.md`) instead of building a bespoke notifier.

Verification:

- [ ] `pnpm test -- app/lib/tiktok-halo app/routes/tiktok-halo app/routes/api.cron.amc app/routes/protected-route-cache.test.ts app/routes/cron-route-registration.test.ts` — baseline selection, lags, flags, display states, caching, cron auth, and sanitized errors
- [ ] `pnpm test:db` — baseline lock/revision behavior, reliability windows, and server query grain
- [ ] `pnpm typecheck` — report and operational contracts
- [ ] `pnpm lint` — project conventions
- [ ] `pnpm vercel:check-cron-config` — AMC route and schedule visibility (requires a prior `pnpm build`)
- [ ] Baseline dry run against the eight full weeks — included weeks and account/product scopes match the locked contract before production write
- [ ] Playwright `/tiktok-halo` at desktop and mobile widths — dense, incomplete, reliable, and flagged states; lag controls and empty/error states

Exit when:

- Baseline and reliability operations are production-safe, scheduled ingests
  pass guardrails, the complete report exposes inputs and interpretation
  limits, all verification passes, and MR/review identifiers are checkpointed.

## Acceptance

- [ ] AMC and TikTok pulls are bounded, idempotent, audited, and safe to rerun.
- [ ] Account and hero-product rows preserve explicit scope and fail loudly on
      unmapped source identifiers.
- [ ] The protected report exposes total, ad-exposed, and organic cohorts and
      never public-caches authenticated data.
- [ ] Full reporting derives baseline lift and implied halo ROAS at query time
      for 0-, 1-, and 2-week TikTok lags.
- [ ] Missing data and unreliable weeks remain visible and cannot masquerade as
      zero or reliable signal.
- [ ] Production writes and scheduled routes satisfy repository safety
      contracts, including migration backward-compatibility with the serving
      app under automated Vercel database deployment.
- [ ] Validation gates prevent the proxy metric from being presented as causal
      or budget-ready before sufficient evidence exists.
- [ ] Every MR contract has recorded verification and review outcomes.
- [ ] A fresh-task resume test reconstructs the next action, ownership,
      prohibitions, and remaining verification from repository state plus this
      file without relying on conversation history.

## Discoveries

```yaml
discoveries:
  - id: D-001
    date: 2026-07-28
    evidence: commit 8aed904a318280401d37cba513633f8672c7f747 is reachable from main
    impact: MR-01 is complete; remaining work must preserve its shipped schema and calculation contracts or use forward migrations
  - id: D-002
    date: 2026-07-28
    evidence: current repository security-env rule
    impact: the prior plan's allowance for API secrets in .env.local is obsolete; all sensitive AMC and TikTok values require BWS, Vercel secrets, or an OS keychain
  - id: D-003
    date: 2026-07-28
    evidence: authenticated AMC schema capture has not been recorded in this plan
    impact: MR-02 remains blocked and exact Shopping Insights identifiers and workflow fields must not be guessed
  - id: D-004
    date: 2026-07-31
    evidence: commits 2223a91, 05f968e, 6551b0a, 00c329e shipped the Amazon Attribution Products pipeline (client/transform/DAO/orchestrator/CLI/prod wrapper/cron route/report route/runbook/ingest-health)
    impact: supersedes older exemplars as the reference template for MR-02/MR-03; see the Reference Implementation Pattern section
  - id: D-005
    date: 2026-07-31
    evidence: app/lib/ingest/amazon-request-layer.server.ts exports fetchLwaAccessToken/createLwaTokenCache/amazonRequest with retry classes; app/lib/ingest/attribution-client.server.ts notes a cross-LWA-app refresh token fails with HTTP 500 ServerError, not 400
    impact: AMC client can reuse HTTP/OAuth primitives but must confirm whether the AMC API accepts the existing Amazon Ads LWA app; no AMC client or async workflow-polling helper exists in the repo
  - id: D-006
    date: 2026-07-31
    evidence: commit ba8711d added pnpm db:deploy:prod to the Vercel buildCommand with a fail-closed env gate; docs/prod-write-scripts.md documents it
    impact: merged migrations auto-apply to production before app promotion, so every MR-02/MR-03/MR-04 migration must be backward-compatible with the currently serving application
  - id: D-007
    date: 2026-07-31
    evidence: migrations 0032–0035 exist on main (Intelligems and Attribution Products; latest is 0035_mushy_redwing.sql)
    impact: the next generated migration for this initiative is 0036_*, not 0032_*
  - id: D-008
    date: 2026-07-31
    evidence: app/routes/attribution.products.tsx is protected solely by registration inside layout("routes/protected.tsx") in app/routes.ts; protected.tsx exports requireAuth middleware
    impact: the previous plan's app/routes/protected.tiktok-halo* ownership naming was a convention assumption; protection comes from layout registration, and route filename shape is an implementation choice
  - id: D-009
    date: 2026-07-31
    evidence: ba8711d updated .agents/skills/growth-team-analytics/rules/db-ingest.md and security-env.md; the .claude twins were last touched in 142b613 and diff shows drift; scripts/check-agent-guidance.mjs validates only .agents
    impact: .claude rule copies are stale on production database deployment; docs/prod-write-scripts.md is authoritative where the trees disagree
  - id: D-010
    date: 2026-07-31
    evidence: app/routes/cron-route-registration.test.ts cross-checks app/routes.ts against vercel.json; scripts/check-vercel-cron-config.mjs holds a hardcoded EXPECTED_CRON_CONFIGS list validated during pnpm build; vercel.json has five crons
    impact: new cron routes in MR-03/MR-04 must be registered in four places or build/tests fail; check the Vercel plan cron-count limit before adding schedules
  - id: D-011
    date: 2026-07-31
    evidence: .claude/hooks/bws-guard.mjs blocks unallowlisted bws run child commands; 05f968e added docs/harness-improvements/allow-attribution-products-bws-scripts.json
    impact: new amc:*/tiktok:* dev commands run under bws run need an equivalent harness-improvement allowlist entry
  - id: D-012
    date: 2026-07-31
    evidence: weekly_tiktok_activity_facts has week_start as primary key, no product dimension, and NOT NULL paid_spend/organic_post_count/video_views
    impact: confirms R-003 concretely; a paid-only TikTok grant cannot land rows without a forward migration or an explicit stakeholder decision
  - id: D-013
    date: 2026-07-31
    evidence: commits 1bc4dab and 00c329e shipped managed-agents Slack delivery and an ingest-health surface (app/lib/ingest/ingest-health.server.ts, hard-scoped to attribution products; agent-definitions/data-health-watchdog.ts)
    impact: MR-02/MR-04 can join existing health-monitoring and Slack-delivery paths instead of building bespoke notifiers; requires parameterizing ingest-health or adding a sibling module
  - id: D-014
    date: 2026-07-31
    evidence: commit b3816c4 merged the completeness plan's MR 2 (daily spend reconciliation) with migration 0036_white_tarot creating daily_spend_coverage, new IngestSource spend_reconciliation, and the SPEND_RECONCILIATION_SCOPE constant; its plan records Emi's 2026-07-31 decision that the completeness plan owns the shared TikTok ingest scaffolding
    impact: supersedes D-007, and MR-03 becomes an extension of the completeness plan's TikTok client with weekly rollup from daily facts rather than an independent fetch
  - id: D-015
    date: 2026-08-06
    evidence: re-checked this plan against main at 617fdf7; commit b0f52be (guarded Campaign product CSV import) consumed migrations 0037_melodic_emma_frost and 0038_flashy_plazm, and no TikTok client, api.cron.tiktok-* route, or tiktok row in daily_ad_performance has landed since
    impact: next forward migration is 0039_*, not 0037_*; DEC-007's ownership split and the MR-03 dependency on the completeness plan's MR 3 both still hold unchanged
```

## Decision Log

```yaml
decisions:
  - id: DEC-001
    date: 2026-07-28
    decision: manage the initiative as a living plan with one active MR and one write owner
    rationale: the work spans external contracts, four MRs, data, ingest, routes, operations, and handoffs
  - id: DEC-002
    date: 2026-07-28
    decision: retain the four-MR product breakdown and make MR-02/MR-03 only dependency-eligible for parallel work
    rationale: their external dependencies are independent, but shared plan, package, docs, and scheduling paths make uncoordinated concurrent writes unsafe
  - id: DEC-003
    date: 2026-07-28
    decision: require live contract revalidation at MR activation rather than embedding guessed API fields in the plan
    rationale: advertiser-seat AMC schemas and TikTok permissions are load-bearing and may differ from public or stale documentation
  - id: DEC-004
    date: 2026-07-31
    decision: retarget the plan's primary consumer to Claude and cite .claude/ rule paths, keeping the .agents/ durable-execution workflow as a read-only reference
    rationale: execution has moved to Claude Code; the cited rules exist in both trees, and the durable-execution workflow exists only under .agents/
  - id: DEC-005
    date: 2026-07-31
    decision: adopt the Amazon Attribution Products pipeline as the binding reference template for MR-02/MR-03 module decomposition
    rationale: it is the newest reviewed end-to-end ingest+report+ops pattern on main and encodes the current auditing, prod-safety, cron, and runbook conventions
  - id: DEC-006
    date: 2026-07-31
    decision: describe the report route as layout-registered (app/routes/tiktok-halo.* inside the protected layout) rather than mandating a protected.* filename
    rationale: protection is conferred by app/routes.ts layout registration and the private no-store headers guardrail, not by filename convention
  - id: DEC-007
    date: 2026-07-31
    decision: the completeness plan's MR 3 lands first and owns the shared TikTok client, cron route, prod wrapper, secret wiring, and vercel.json entries; halo MR-03 extends that client for organic metrics and derives weekly paid spend by rolling daily daily_ad_performance facts up to ISO weeks
    rationale: Emi prioritized the completeness plan on 2026-07-31; one client and one paid-spend pull avoid duplicate TikTok API integrations, and daily facts aggregate to weekly while the reverse is impossible
```

## Verification Evidence

```yaml
verification:
  - id: V-001
    date: 2026-07-28
    scope: plan-reconciliation
    command: git show --stat 8aed904 && repository inspection of shipped schema, tests, and docs
    status: pass
    result: MR-01 outputs are present on main and the next implementation scope begins at MR-02
  - id: V-002
    date: 2026-07-28
    scope: fresh-task-resume
    command: read repository guidance, plan state, MR-02 contract, risks, branch, and HEAD without prior-task summary
    status: pass
    result: reconstructed the AMC evidence gate, MR-02 ownership and prohibitions, remaining verification, and exact activation action without conversation history
  - id: V-003
    date: 2026-07-31
    scope: plan-reconciliation
    command: repository inspection at 1bc4dab (schema, migrations 0029–0035, app/lib/tiktok-halo, ingest pipeline files, routes.ts, vercel.json, scripts, docs, skill trees)
    status: pass
    result: MR-01 contract intact and untouched since 8aed904; reference pattern, migration numbering, prod-deploy automation, cron guardrails, route-protection mechanism, and skill-tree drift reconciled into version 3 of this plan
```

## Unresolved Risks

```yaml
risks:
  - id: R-001
    status: open
    risk: AMC seat schema, workflow permissions, privacy thresholds, or historical availability may not support the proposed cohort and product grain
    unblock: authenticated schema/workflow evidence plus stakeholder approval for any required grain or MVP adjustment
  - id: R-002
    status: open
    risk: TikTok paid and organic metrics may require separate grants or expose incompatible completeness, timezone, or currency semantics
    unblock: authenticated bounded reads and an explicit missing-data contract
  - id: R-003
    status: open
    risk: weekly_tiktok_activity_facts NOT NULL activity columns (confirmed at 1bc4dab) cannot represent partial API availability
    unblock: live contract evidence and, if needed, an approved generated forward migration compatible with the serving app
  - id: R-004
    status: open
    risk: exact buy-box loss dates and scope may overlap the locked baseline
    unblock: Max confirms secret-free date/product scope and stakeholders decide whether flagged baseline weeks remain included
  - id: R-005
    status: open
    risk: the AMC API may require a different LWA app/scope than the existing Amazon Ads credentials, delaying MR-02 after schema evidence arrives
    unblock: one authenticated AMC call using the existing Ads LWA app, or provisioning of AMC-specific credentials through BWS
```

## Final Outcome

```yaml
outcome:
  status: pending
  merge_requests:
    - id: MR-01
      status: merged
      commit: 8aed904a318280401d37cba513633f8672c7f747
  review_iterations: 0
  human_decisions:
    - baseline source window is 2026-04-01 through 2026-05-31
    - locked baseline uses full ISO weeks 2026-04-06 through 2026-05-31
    - SQP remains external corroboration
    - unreliable weeks remain displayed
```
