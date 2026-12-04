# Dashboard Metric Data Completeness Plan

> Audience: an AI coding agent picking up one MR at a time. Read
> **Agent Orientation** and **Ground Truth** in full before writing code, then
> jump to the one **MR Spec** you are implementing. Each MR spec is
> self-contained. Line anchors are hints, not guarantees — confirm the symbol
> before editing.
>
> Revised 2026-07-31 after a codebase + dev-database review; updated the same
> day after MR 2 merged to `main` (`b3816c4`). Re-reconciled 2026-08-06 against
> `main` at `617fdf7`: MR 2's shipped surface, the MR 3/MR 4 open items, and
> every guardrail below were re-verified as still true; line anchors and the
> verification loop were refreshed.

## Status Board

| MR  | Scope                                    | State                             | Blocks on         |
| --- | ---------------------------------------- | --------------------------------- | ----------------- |
| 1   | Hide unavailable chart metrics           | **Merged** (`b55df04`, `225b36d`) | —                 |
| 2   | Daily coverage + reconciliation model    | **Merged** (`b3816c4`, MR !371)   | —                 |
| 3   | TikTok daily spend ingest                | **Next** — blocked (external)     | TikTok API access |
| 4   | Operator coverage diagnostics + backfill | Not started                       | MR 3 (MR 2 done)  |

Merge order: **MR 2 → MR 3 → MR 4.**

## Agent Orientation

**Read first (in this order):**

1. `docs/AGENTS.md` — domain model and the numbered project invariants this
   plan repeatedly cites (esp. 1, 6, 7, 8).
2. This plan's **Ground Truth** section — verified facts; do not re-derive them
   from the database or re-discover them by reading code.
3. The single **MR Spec** you are implementing.

**Non-negotiable guardrails (violating any is an automatic review rejection):**

- **G1 — ROAS/efficiency ratios are never stored** (invariant 1). MER fallback
  and Attribution ROAS are computed at read time. Do not add a `roas` or
  resolved-ratio column.
- **G2 — Never overwrite a non-null `daily_summary` value** (invariant 6).
  Reconciliation fills `null` spend only; recorded history wins.
- **G3 — Attribution revenue reads go through
  `daily_attribution_revenue.revenue_with_brb`** (invariant 8), never
  `attributed_sales / ad_spend` against `daily_attribution_performance`.
- **G4 — `null` = unknown, `0` = reported.** A null metric is hidden; a
  zero-valued metric stays visible and plots at 0. Never coerce unknown to 0
  in a way that fabricates a reported zero (see GT-6).
- **G5 — Coverage is scoped per `(channel, country)`**, never per channel
  (Canada is partial; see GT-3).
- **G6 — Server-only DB access** (invariant 5). Reconciliation is a
  `*.server.ts` module; never import the live `db` into a client component.

**Standard verification loop (run for every MR):**

```bash
pnpm typecheck
pnpm lint
pnpm test <changed-or-related-suites>
```

Use `pnpm test`, not a bare `pnpm vitest run`: the script supplies the
placeholder `DATABASE_URL` the unit config requires.

`*.db.test.ts` suites run against the shared BWS dev database and **must** be
invoked through `pnpm test:db` (`scripts/run-db-tests.ts`), which performs the
reserved-range sweep. Never call `vitest --config vitest.db.config.ts`
directly — `pnpm check:db-test-entry-points` runs inside `pnpm build` and fails
the build for any entry point that bypasses the runner. See the `testing` rule
for the reserved date range (`2100-*`) and `db_test` prefix conventions.
Before any manual ingest/backfill, check cron windows in
`vercel.json`; production writes use the interactive `*:prod` wrappers (see
`docs/prod-write-scripts.md`), never an unwrapped prod `DATABASE_URL`.

## Ground Truth (verified 2026-07-31 — do not re-derive)

- **GT-1 — Amazon revenue is complete.** The Amazon **Data Kiosk** ingest
  (`salesAndTrafficTrends`; SP-API is only the auth layer, so
  `ingest_runs.source` reads `amazon_spapi`) populates
  `daily_summary.total_amazon_revenue` for every day since 2026-01-01.
- **GT-2 — `daily_summary.total_ad_spend` and `.mer` are null for the entire
  history and have never been written by any code.** The sole writer is
  `buildDailySummaryUpsert` (`app/lib/ingest/amazon-ingest-dao.server.ts:182`),
  whose on-conflict clause touches only `total_amazon_revenue` and
  `day_of_week` and whose doc comment forbids touching the rest. This is a
  permanent gap, not a June-specific one. MR 1 correctly hides spend, MER, and
  Attribution ROAS today because their operands are null everywhere.
  _Still true after MR 2_: reconciliation resolves values at read time and
  never writes these columns.
- **GT-3 — Meta spend is complete for USA, partial for Canada.**
  `daily_ad_performance` has `meta` rows only. USA: every day Jan–Jul 2026.
  Canada: partial (June 5/30 days, July ~21/31). Hence G5.
- **GT-4 — Attribution has full daily coverage for both `meta` and `tiktok`**
  in `daily_attribution_performance` (tiktok since Feb, via TikTok Instant
  Experience ads — invariant 7). But the dashboard hides TikTok:
  `DASHBOARD_VISIBLE_PLATFORMS = ["META"]`
  (`app/lib/attribution/attribution-funnel.ts:68`).
- **GT-5 — No TikTok ad-spend ingest exists.** `tiktok_ads` is
  vocabulary-only (`app/lib/ingest/ingest.types.ts`), the `tiktok` channel row
  is seeded, and the campaign parsers already normalize `TIKTOK` /
  `TIKTOK_INSTANT_EXPERIENCE`, so `daily_ad_performance` FKs are satisfiable
  the day an ingest lands.
- **GT-6 — `revenue_with_brb` is COALESCE'd in the view and is never null when
  a row exists** (`app/lib/db/schema.ts:1022`). Therefore _row absence for a
  date_, not nullness, is the unknown signal for Attribution metrics.
  Independently, `attribution-summary-funnels.server.ts` coerces null sums to
  0 (`toNumber`); MR 2 must not let that coercion turn a date with no rows into
  a reported zero.
- **GT-7 — MER fallback already exists at the range grain.**
  `buildAttributionMonthKpis` computes `totalAmazonRevenue / totalAdSpend` with
  a zero-guard (`app/routes/attribution.model.ts:191`), and
  `agent-tools/daily-summary.server.ts` does likewise. Attribution ROAS is
  already a read-time derivation (`attribution.model.ts:276`,
  `divideNullableMetric`). MR 2 extended these to the daily grain via the
  reconciliation module.
- **GT-8 — `ingest_runs` cannot hold coverage metadata as-is**
  (`schema.ts:1087`): no dates-present/missing columns, no per-window unique
  constraint, and although its `status` CHECK allows `'partial'`, no ingest
  writes that value. The durable-coverage precedent is a child table FK'd to
  `ingest_runs.id` — see `meta_url_spend_coverage_diagnostics`
  (`schema.ts:1596`) — and/or the requested-vs-observed range computation in
  `app/lib/ingest/ingest-health.server.ts`.

## What MR 1 already shipped (do not rebuild)

- `availableAttributionTrendMetrics`
  (`app/routes/attribution/components/AttributionTrendChart/AttributionTrendChart.metrics.ts:98`)
  filters metrics to those with ≥1 non-null value in the window, **plus** two
  behaviors the original plan missed and that MR 2 must preserve:
  - **Platform gating** via `isDashboardVisibleMetric` (`:110`) — TikTok-scoped
    metrics hidden unless the platform is in `DASHBOARD_VISIBLE_PLATFORMS`.
  - **Aggregate de-duplication** via `isRedundantAttributionRevenueMetric`
    (`:120`) — the total Attribution line is dropped when it exactly equals a
    single visible platform's series.
- `AdGroupTrendChart.metrics.ts` does the per-row equivalent via
  `isAvailableForRow` predicates (funnel metrics gate on `hasAttributionData`).
- Chart cards render only for groups with a selected available metric; a single
  unavailable-data empty state replaces empty axes; calendar gaps plot as null.
- Tests live in `app/routes/attribution.render.test.tsx` and
  `app/routes/attribution.test.ts` (null-only hidden, all-zero visible, TikTok
  gating, de-dup, gaps). **Extend these files; do not create parallel metric
  test suites.**

## Data Contract

| Metric                                      | Source of record                                                                       | "Complete" means                                                            |
| ------------------------------------------- | -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Amazon revenue                              | `daily_summary.total_amazon_revenue`                                                   | Data Kiosk daily coverage (GT-1)                                            |
| Meta spend                                  | `daily_ad_performance` (`meta`, per country)                                           | Meta URL-matched daily coverage per country (GT-3)                          |
| TikTok spend                                | none yet → `daily_ad_performance` (`tiktok`) after MR 3                                | TikTok daily ingest + mapping                                               |
| Total ad spend                              | `daily_summary.total_ad_spend` (null everywhere; GT-2)                                 | Reconciled only when all in-scope `(channel, country)` coverage is verified |
| Attribution revenue (total / Meta / TikTok) | `daily_attribution_revenue.revenue_with_brb` (G3)                                      | Attribution daily coverage; TikTok split also gated by platform visibility  |
| MER                                         | `daily_summary.mer` when recorded; else read-time `revenue / resolved spend` (GT-7)    | Both operands resolve for the same day                                      |
| Attribution ROAS                            | read-time `revenue_with_brb / resolved spend` (GT-7, G1)                               | Resolved spend available for the same day                                   |
| Ad-group funnel / delivery                  | `daily_attribution_performance` counters + `daily_ad_group_performance` spend/delivery | Per-metric daily coverage; never inferred from another metric               |

---

## What MR 2 already shipped (merged `b3816c4`, MR !371 — do not rebuild)

All MR 2 acceptance criteria passed review. The delivered surface:

- **Reconciliation module** `app/lib/attribution/daily-spend-reconciliation.ts`
  (pure: `resolveDailySpend`, `reconcileDailySpend`, `sumResolvedDailyAdSpend`,
  `enumerateDates`, `spendScopePlatforms`) + `.server.ts`
  (`fetchDailySpendCoverageFacts`, `createDailySpendCoverageDao`,
  `recordDailySpendCoverage`, `assertSpendCoverageBackfillTarget`) +
  `.types.ts` (tri-state `MetricAvailability = "reported" | "resolved" |
"unknown"`, `ChannelCountryScope`, `DailySpendResolution`). Colocated
  `.test.ts` / `.server.test.ts` / `.server.db.test.ts`.
- **Scope is a visible constant:** `SPEND_RECONCILIATION_SCOPE` = Meta/USA
  only; `RECONCILIATION_REVENUE_COUNTRY = "USA"`. Widening it is a product
  decision, not a code cleanup (see the open question below).
- **Read path:** the `attribution.tsx` loader fetches in-scope coverage facts
  and calls `resolveDailySpend`; `attribution.model.ts` feeds resolved daily
  spend/MER/Attribution-ROAS into the trend points; `SummaryGridSection`
  labels the mapped Meta/USA scope. The dashboard resolves only loaded dates —
  full-calendar coverage belongs to the backfill/MR 4.
- **Durable coverage evidence:** new table `daily_spend_coverage`
  (`app/lib/db/schema.ts:1699`, migration `0036_white_tarot.sql`), FK'd `ON DELETE CASCADE` to
  `ingest_runs.id`, unique per `(run, date, channel_slug, country_code)`, with
  a covered⇔fact-count consistency check. New `IngestSource`
  `"spend_reconciliation"`. Written append-only by the dev backfill CLI
  `pnpm attribution:spend-coverage:backfill` (guarded by
  `assertSpendCoverageBackfillTarget`), **not** on the dashboard read path.
  Migration 0036 is applied to the shared BWS dev database. If MR 3 or MR 4
  needs a table of its own, generate forward from `0039_*` — `0037`/`0038`
  were consumed by the Campaign product CSV import (`b0f52be`).
- **Agent surfaces updated:** `agent-tools/ingest-health.server.ts` excludes
  by-design `partial` reconciliation runs from `problemRuns`; the
  data-health-watchdog, daily-briefing, and Claude Tag skill prompts learned
  the new vocabulary.
- **G2/GT-2 hold:** nothing writes `daily_summary.total_ad_spend`/`mer`;
  resolution is read-time only.

**Range-grain KPI MER (settled).** The KPI on `main` pairs numerator and
denominator to exactly the same summary dates: revenue summed over the dates
whose spend resolved, divided by that spend. The separately displayed
Amazon-revenue KPI still spans every day in range. An earlier note here
described an all-days numerator that would overstate a partial month; that is
not what `buildAttributionMonthKpis` does — read the function, not this
paragraph, if the two ever disagree again. Full-calendar completeness
deliberately does not gate the KPI; gating would blank the whole current month.

**Known deferred divergence — CLOSED 2026-08-07 (pulled forward from MR 4).**
`app/lib/agent-tools/daily-summary.server.ts` now applies the same read-time
reconciliation, with per-metric availability, an explicit `spendScope`, and
matched-dates window totals. See the pulled-forward note in MR Spec 4.

---

## MR Spec 3 — TikTok Daily Spend Ingest (BLOCKED)

**Blocker.** TikTok Business API access/credentials do not exist yet (tracked
in the halo plan's gate table; owners Max/Riley). Client + transform code may
be written against the documented API before access lands, but it cannot be
verified or merged until credentials exist. MR 2's coverage contract is now
merged: TikTok joins the model by extending `SPEND_RECONCILIATION_SCOPE`
(`ChannelCountryScope`) and writing `daily_spend_coverage` evidence — do not
invent a parallel coverage mechanism.

**Ownership (decided — see Coordination).** This MR goes **before** the halo
plan's MR-03 and **owns the shared TikTok client module, cron/wrapper
scaffolding, and secret wiring.**

**Pattern to follow.** The Amazon Attribution Products ingest (commits
`2223a91` / `00c329e`) is the repo's newest end-to-end template — copy its
shape end to end:

```
client.server.ts → transform.server.ts (pure) → dao.server.ts →
ingest.server.ts (orchestrator + CLI) → app/routes/api.cron.tiktok-*.ts
(parser-visible `export const config`, Bearer CRON_SECRET) →
vercel.json cron entry → scripts/check-vercel-cron-config.mjs entry →
scripts/tiktok-ingest-prod.sh (interactive prod wrapper) → runbook →
ingest-health surface
```

**Requirements.**

- Secret-backed client with runtime validation of upstream payloads.
- Normalize campaign/country/product/canonical-ad-group to existing vocabulary
  (parsers already handle `TIKTOK_INSTANT_EXPERIENCE`); fail loudly on unknown
  product tokens.
- Write daily facts to `daily_ad_performance` at the same grain + idempotency
  standard as Meta URL-matched spend. **Decide explicitly** whether to also
  populate `daily_ad_group_performance` (the AdGroupTrendChart reads it and
  Meta writes it).
- Record succeeded/partial/failed windows durably; a failed mapping or partial
  coverage must **not** let a cross-platform total read as complete.
- Compare source-day counts to the window before letting total-spend-derived
  metrics turn on for TikTok.
- **Update `agent-definitions/data-health-watchdog.ts:50`** — it currently
  hardcodes that `tiktok_ads` "have no daily cron; their absence is expected."
  Once a TikTok cron exists, a dead TikTok ingest must become a finding, or
  alerting silently regresses.

**Acceptance criteria.**

- [ ] `pnpm build` passes (fails if the new cron route is missing from
      `scripts/check-vercel-cron-config.mjs`).
- [ ] Client/transform unit tests cover normalization and malformed upstream
      values; DAO test covers idempotent re-ingest of one window.
- [ ] Watchdog prompt updated so a missing TikTok cron run is a finding.
- [ ] No secret ever written to a repo file, log, or error body.

**Verification.** Standard loop + `pnpm build` + `pnpm vercel:check-cron-config`.

---

## MR Spec 4 — Operator Coverage Diagnostics + Historical Backfill (LAST)

**Depends on** MR 3 (MR 2 is merged). The two agent-surface alignment items
below depend only on MR 2 and may be pulled forward into their own small MR if
MR 3 stays blocked on TikTok access.

**Pulled forward and DONE (2026-08-07).** The daily-summary alignment item was
split into its own MR, together with the briefing/watchdog prompt fixes it
enabled. Everything else in this spec — operator coverage diagnostics, the
historical backfill, and having the watchdog read `daily_spend_coverage`
instead of run status — is untouched and still waits on MR 3.

**Objective.** Make coverage legible to operators and safely backfill prior
windows once both channels are complete.

**Approach.**

- Extend the existing health surfaces rather than building new ones:
  `app/lib/ingest/ingest-health.server.ts` (today Attribution-Products-only:
  `current|stale|partial|missing` from requested-vs-observed ranges),
  aggregated by `app/lib/agent-tools/ingest-health.server.ts` and served at
  `/api/agent-tools/ingest-health` (already read + Slack-reported by the
  `data-health-watchdog` managed agent).
- Add per-metric coverage: source, dates present, dates missing,
  `(channel, country)` scope. UI precedent: `CoverageReviewPanel` under
  `app/routes/protected.url-mappings/`.
- Retain source-specific ingest errors (incl. campaign-parse failures) without
  exposing secrets.
- Flag any window where daily Amazon revenue exists but spend-derived metrics
  are unavailable (watchdog agent is the natural owner).
- Only enable cross-platform metrics for a prior window after verifying
  total-spend completeness across all in-scope channels and countries.
- ~~**Align `app/lib/agent-tools/daily-summary.server.ts` with the dashboard
  (inherited from MR 2 — this MR owns it).**~~ **DONE 2026-08-07, pulled
  forward into its own MR.** The tool now reuses MR 2's
  `fetchDailySpendCoverageFacts`, `resolveDailySpend`, and
  `sumResolvedDailyAdSpend`; it returns `totalAdSpendAvailability` and
  `merAvailability` per day, states the basis in `spendScope`, and pairs its
  window totals to the spend-covered dates (`totals.spendCoveredDays`). The
  shared prompt fragment, both managed-agent prompts, the Claude Tag skill, and
  `docs/agent-tools.md` flipped with it; the briefing now anchors on the latest
  complete day and the watchdog knows the no-writer and D-2-window facts are
  structural.
- **Teach the watchdog the `spend_reconciliation` source.** MR 2 excluded a
  by-design `partial` reconciliation run from `problemRuns`
  (`agent-tools/ingest-health.server.ts`) so it does not read as a degraded
  ingest. Once the operator surface exposes coverage, the watchdog should report
  reconciliation completeness from `daily_spend_coverage` instead of run status.

**Acceptance criteria.**

- [ ] Diagnostic reports dates-present/missing per metric per
      `(channel, country)`.
- [ ] Historical backfill is idempotent and refuses to mark a window complete
      while any in-scope channel/country is partial.
- [ ] No secret exposure in the operator surface or agent output.

---

## Coordination — TikTok namespace overlap with the halo plan

`docs/plans/tiktok-halo-amc-measurement.md` MR-03 ("TikTok Paid And Organic
Ingest") claims the same namespaces — `app/lib/ingest/tiktok-*`,
`app/routes/api.cron.tiktok-*`, `scripts/tiktok-ingest-prod.sh`, `vercel.json`,
`package.json` — but targets **weekly, account-level** paid spend
(`weekly_tiktok_activity_facts.paid_spend`), whereas this plan needs **daily**
`(date, channel, country, product)` facts in `daily_ad_performance`. Both are
blocked on the same ungranted TikTok API access.

**Decision (Emi, 2026-07-31): the completeness plan is prioritized.** This
plan's MR 3 lands first and owns the shared TikTok client, cron/wrapper
scaffolding, and secret wiring. The halo plan's MR-03 then extends that client
(or rolls the daily facts up to ISO weeks — a daily pull aggregates to weekly,
never the reverse) rather than fetching separately. Split transforms/DAOs by
grain. Mirrored into the halo plan as DEC-007/D-014 on 2026-07-31.

## Critical Files Index

- **Ingest:** `app/lib/ingest/amazon-ingest-dao.server.ts`
  (`buildDailySummaryUpsert`), `meta-url-matched-spend.server.ts` (+
  transform/DAO), `attribution-ingest.server.ts`, `ingest-lifecycle.server.ts`,
  `ingest-health.server.ts`, `last-ingest-run.server.ts`; new `tiktok-*`
  modules (MR 3).
- **Read/model:** `app/lib/attribution/attribution-summary-funnels.server.ts`
  (Meta-only spend queries), `attribution-funnel.ts`
  (`DASHBOARD_VISIBLE_PLATFORMS`), `app/routes/attribution.model.ts`,
  `attribution.tsx`.
- **UI:** `AttributionTrendChart/` and
  `AdGroupMicrolevelSection/components/AdGroupTrendChart/` (availability logic
  lives in each `.metrics.ts`).
- **Schema:** `app/lib/db/schema.ts` — `daily_summary`, `daily_ad_performance`,
  `daily_ad_group_performance`, `daily_attribution_performance`, the
  `daily_attribution_revenue` view, `ingest_runs`,
  `meta_url_spend_coverage_diagnostics`.
- **Ops/agents:** `app/lib/agent-tools/ingest-health.server.ts`,
  `app/routes/api.agent-tools.ingest-health.ts`, `app/routes/api.cron.*.ts`,
  `vercel.json`, `scripts/check-vercel-cron-config.mjs`,
  `agent-definitions/data-health-watchdog.ts`.
