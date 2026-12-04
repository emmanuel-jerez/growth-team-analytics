# Performance Audit Remediation Plan

> Audience: an AI coding agent picking up one MR at a time. Read **Agent
> Orientation** and **Ground Truth** in full before writing code, then jump to
> the one **MR Spec** you are implementing. Line anchors are hints, not
> guarantees — confirm the symbol before editing.
>
> Source: performance audit of 2026-08-07 (re-verification of the 2026-07-10
> baseline plus a sweep of code merged since), cross-checked by two independent
> passes and direct code spot-checks at `main` `8189608`.

## Status Board

| MR  | Scope                                                          | State       | Blocks on |
| --- | -------------------------------------------------------------- | ----------- | --------- |
| 1   | url-mappings: gate coverage review + revalidation guard        | Done        | —         |
| 2   | Intelligems review page: batch rollout queries + revalidation  | Done        | —         |
| 3   | Attribution Products: index + SQL aggregation + loader fan-out | Done        | —         |
| 4   | Range caps: attribution custom span, Unit Demand `all` view    | Not started | UX input  |
| 5   | Low-priority cleanups: lookup caches, exception indexing       | Not started | —         |

MRs 1–3 were independent and ran in parallel, and their code does not overlap.
MR 3 merged `main` in to pick up the nanoid audit exception that landed there
separately, and retired it per its own recorded removal condition — the patched
3.3.17 cleared the release-age gate on 2026-08-10, so the override replaces the
exception. MR 2's branch carried the same exception; it was dropped when MR 2
rebased onto `main`, and it should not come back. Remaining order by impact:
**MR 5 → MR 4** (MR 4 waits on a product decision about limits).

## Agent Orientation

**Read first:** `docs/AGENTS.md` (invariants), then this plan's Ground Truth,
then your MR spec. Skill rules `route-modules.md` and `db-ingest.md` apply to
every MR here.

**Guardrails (violating any is an automatic review rejection):**

- **G1 — Protected routes stay non-edge-cacheable** (invariant 9). Loader
  changes must not touch or remove the `headers` exports returning
  `Cache-Control: private, no-store`.
- **G2 — Server-only DB access** (invariant 5). All query batching stays in
  `*.server.ts` modules.
- **G3 — Never hand-edit migrations.** New indexes go through
  `app/lib/db/schema.ts` + `pnpm db:generate`.
- **G4 — Reuse the established cache pattern.** Any new request-level cache
  follows the single-flight TTL shape of
  `app/lib/intelligems-url-testing/ad-group-annotation-input-cache.server.ts`
  (WeakMap keyed by `Database`, in-flight promise collapse, generation counter)
  or `app/lib/attribution/cro-split-test-report-cache.server.ts`. Do not invent
  a third pattern.
- **G5 — Agent-tools changes obey RR-03** (`AGENTS.md`): bearer auth, finite
  bounds, read-only behavior, `private, no-store`, and redacted errors must
  survive untouched.
- **G6 — Reuse the revalidation pattern.** New `shouldRevalidate` exports
  mirror `app/routes/attribution.revalidation.ts` (client-only param allowlist,
  multi-value-aware comparison, bail to `defaultShouldRevalidate` on form
  submissions / origin / pathname changes) and get an equivalent unit test
  (see `app/routes/attribution.revalidation.test.ts`).

**Standard verification loop (every MR):**

```bash
pnpm typecheck
pnpm lint
pnpm test <changed-or-related-suites>
```

`*.db.test.ts` suites run only via `pnpm test:db`. Before any manual
ingest/backfill, check cron windows in `vercel.json`. For loader-cost claims,
verify with the dev server: load the route, count queries/TTFB before vs.
after (the method that produced the audit's measurements).

## Ground Truth (verified 2026-08-07 — do not re-derive)

- **GT-1** — `app/routes/attribution.tsx:157` already exports
  `shouldRevalidate` via `app/routes/attribution.revalidation.ts`
  (client-only params `adgroup`, `layout`, `tables`). This is the repo's
  reference implementation; no other route has one.
- **GT-2** — The url-mappings loader
  (`app/routes/protected.url-mappings.loader.server.ts:101-108`) awaits
  `loadMetaUrlCoverageReview(coverageFilters)` unconditionally, but
  `filters.view` defaults to `"mappings"`
  (`app/routes/protected.url-mappings.filters.ts`) and
  `UrlMappingAdminView.tsx` renders `CoverageReviewPanel` only when
  `view === "coverage"`. The coverage review runs four queries, one of which
  reads up to `MAX_DIAGNOSTIC_ROWS = 10_000` diagnostic rows
  (`app/lib/meta-url-coverage/coverage-review.server.ts:45`) that are then
  aggregated in JS (`coverage-review.ts:170-222`) — on every default-view load,
  and again on every mapping-row click (the row link only changes the `id`
  search param).
- **GT-3** — `UrlMappingAdminView.tsx:32` reads `loaderData.coverageReview.filters`
  for the coverage tab links, so a gated loader must still return a well-formed
  empty review object, never `null`.
- **GT-4** _(fixed by MR 2 — kept as the record of what the fan-out was)_ — The
  Intelligems review page loader
  (`app/routes/protected.intelligems-url-tests.loader.server.ts:49-70`) calls
  `runIntelligemsJulyRolloutDryRun` (`app/lib/intelligems-url-testing/rollout.server.ts:78-83`),
  which awaits per candidate; per candidate, `loadEligibilityInput`
  (`automatic-reconciliation-dao.server.ts:74-130`) runs 3 parallel + 3 serial
  queries, and `resolveEligibilityMembers` (`:155-189`) awaits
  `resolveMemberIdentity` (one query via
  `attribution-crosswalk.server.ts:283-312`) per member observation. Order of
  200+ serialized Neon round trips per page load. The same loader also fetches
  `fetchIntelligemsUrlMappingComparison(db)` with no filter arguments (six
  full-table reads, `comparison.server.ts:109-212`) and narrows in JS by the
  `q`/`status` search params. No `shouldRevalidate` on the route.
- **GT-5** _(TTL raised to 5 minutes by MR 2)_ — The annotations path already
  consumes
  `fetchIntelligemsUrlMappingComparisonDataset` through a 60s single-flight
  cache (`ad-group-annotation-input-cache.server.ts`,
  `AD_GROUP_ANNOTATION_INPUT_CACHE_TTL_MS = 60_000`). Intelligems data moves
  only on the 6-hourly `intelligems-sync` cron.
- **GT-6** _(fixed by MR 3 — kept as the record of what the scan was)_ —
  Attribution Products campaign picker
  (`app/lib/attribution-products/attribution-products-report.server.ts:71-88`)
  does `selectDistinct(advertiserName, campaignId)` from
  `daily_attribution_product_performance` filtered only by a date range.
  Existing indexes (`app/lib/db/schema.ts:1177-1183`) lead with `campaign_id`,
  `product_asin`, `product_slug`, or `last_ingest_run_id`, and the table grows
  with daily ingest. (MR 3 correction: the **primary key** does lead with
  `(date, advertiser_name, campaign_id)`, so an access path existed — it is just
  eight columns wide, wide enough that the planner preferred a sequential scan.
  The fix is a narrow copy, not a new ordering.)
- **GT-7** _(fixed by MR 3 — kept as the record of what the fetch was)_ — The
  Products report (`attribution-products-report.server.ts:180-216`)
  selects fact rows at full grain (date × ad_group × publisher × ASIN ×
  conversion type) for up to `ATTRIBUTION_PRODUCTS_MAX_RANGE_DAYS = 366` days,
  then folds to per-date and per-ASIN totals in JS
  (`attribution-products-report.ts:121-156`). A wide campaign over a year is
  ~150k rows serialized to produce ≤366 + ≤~40 output rows.
- **GT-8** _(fixed by MR 3)_ — Independent serial awaits exist in two loaders:
  `attribution.tsx:173` (`loadAmazonRevenueMonthDescriptors` blocks a
  `Promise.all` member that doesn't need it) and
  `attribution.products.tsx:61-70` (months, then campaign options — fully
  independent).
- **GT-9** — Attribution custom range validation
  (`app/routes/attribution.model.ts:407-413`) enforces only `since <= until`;
  no maximum span. July measurement: a 2-year custom range renders ~13k grid
  cells.
- **GT-10** — Unit Demand defaults to `range=month` (~270 rows), but
  `range=all` × the default `product=all` builds a full 365 × 9 cross product
  (`protected.unit-demand.model.ts:118-145`, products from
  `app/lib/unit-demand/products.ts`) = **3,285 rows, each with its own
  `<Form>`** (`UnitDemandTable.tsx:44-52`, `:104-125`). Virtualization was
  evaluated and rejected in July (sticky header/column/footer requirement).
- **GT-11** — `validateSlugFilters`
  (`app/lib/agent-tools/slug-filters.server.ts:22-56`) runs up to three full
  lookup-table selects per agent-tools request before the real query. Tables
  are tiny and static.
- **GT-12** — Coverage-review exception matching is O(diagnostics × exceptions):
  `addDiagnosticToAccumulator` → `findMatchingException`
  (`coverage-review.ts:493-513`) linear-scans exceptions per diagnostic row;
  the search predicate does a second scan (`:702-714`).
- **GT-13** — Verified clean; do not "fix": spend-reconciliation,
  attribution-products ingest + CSV DAO batching, both sortable tables
  (client-side, memoized), `DateRangeFields`, `useAutoDismiss`, agent-tools
  query bounds, hand-rolled SVG charts. The influencer URL reporting branch is
  unmerged — nothing from it is on `main`.

## MR Specs

### MR 1 — url-mappings: gate the coverage review and stop row-click revalidation

Requirements:

- The default (`mappings`) view load must not execute the coverage-review
  queries or JS aggregation. Gate on `filters.view === "coverage"` in
  `protected.url-mappings.loader.server.ts`; return an empty review object
  (see GT-3) — add/reuse an `emptyMetaUrlCoverageReview(coverageFilters)`
  constructor near the review builder so the shape stays owned by
  `app/lib/meta-url-coverage/`.
- Add a `shouldRevalidate` for the route following G6, treating the
  presentation-only params (`id`, plus the editor's `mode`/`draftUrl`-style
  params — confirm the exact set against `protected.url-mappings.filters.ts`
  and the components before hardcoding) as client-only. Switching `view` **must**
  still revalidate, since the loader now branches on it.
- Unit tests: revalidation predicate (mirroring
  `attribution.revalidation.test.ts`) and a loader test asserting the coverage
  path is skipped on the mappings view and present on the coverage view.

Critical files: `app/routes/protected.url-mappings.loader.server.ts`,
`app/routes/protected.url-mappings/route.ts` (export wiring),
`app/routes/protected.url-mappings.filters.ts`,
`app/lib/meta-url-coverage/coverage-review.server.ts`,
`UrlMappingAdminView.tsx` (read-only: confirm GT-3 consumers).

Verification: standard loop + dev-server before/after on
`/admin/url-mappings` (default view: coverage queries absent; coverage tab:
unchanged output; row click: no loader re-run).

Outcome (implemented 2026-08-07): the coverage gate shipped as specified
(reusing the existing `emptyMetaUrlCoverageReview`). The revalidation guard
shipped with `mode` and `draftUrl` as the client-only set. The confirmation
step this spec mandated showed `id` is **not** presentation-only: the loader
materializes `selectedMapping` and its `snapshots` (revert forms) from it, and
the view renders entirely from loader data, so suppressing id-revalidation
would freeze the selection or pair revert forms with the wrong mapping's
history. Row clicks therefore still revalidate, but the loader they re-run is
now auth + five small indexed queries (~0.2s warm dev TTFB vs ~1.2s with the
coverage queries). Client-only `mode`/`draftUrl` required the view to overlay
those two params from the live URL (`overlayClientOnlyUrlMappingFilters`),
and the guard is asymmetric: only navigations landing in create mode are
suppressed, because leaving create mode (e.g. browser Back after a
create-form post) must re-run the loader to restore the list view's default
selection over the create-mode `selectedMapping: null` snapshot.
Follow-up only if row-click latency ever matters again: move the snapshots
fetch behind a `useFetcher` resource route so `id` can join the client-only
set.

### MR 2 — Intelligems review page: batch the rollout dry-run and guard revalidation

Requirements:

- Eliminate the per-candidate/per-member query fan-out (GT-4). Load members,
  observations, attempts, evidence, dispositions, and crosswalk rows for **all**
  candidate experience IDs with one `inArray` query per table, index in memory,
  and keep `runIntelligemsJulyRolloutDryRun`'s per-candidate evaluation logic
  pure. The DAO interface (`IntelligemsRolloutReadDao`) may change shape;
  keep eligibility semantics identical — the existing unit tests for
  `evaluateIntelligemsAutomationEligibility` and the GT-13 clean areas must not
  change behavior.
- `resolveMemberIdentity`'s crosswalk lookups: batch by distinct
  `attributionTag` across all members (the crosswalk resolver is pure given the
  tag rows), or feed it from a prefetched map.
- Add `shouldRevalidate` (G6) treating `q` and `status` as client-only —
  filtering already happens in JS via `filterComparison`, so no data changes.
  Note: MR 1 landed a second verbatim copy of the G6 predicate
  (`protected.url-mappings.revalidation.ts`). Rather than a third mirror,
  consider extracting a shared helper under `app/lib/routing/` that takes the
  client-only param set (and an optional landing-state predicate, which the
  url-mappings copy needs) and refactoring the existing two onto it.
- Optional, in scope if trivial: raise
  `AD_GROUP_ANNOTATION_INPUT_CACHE_TTL_MS` from 60s toward 5 minutes (GT-5
  justifies it); otherwise leave for MR 5.
- Tests: DAO batching (db test suite via `pnpm test:db` if it touches query
  code covered there), revalidation predicate unit test, and an assertion that
  a dry run over N candidates issues a bounded number of queries (mock DAO
  call-count test).

Critical files: `app/lib/intelligems-url-testing/rollout.server.ts`,
`app/lib/intelligems-url-testing/automatic-reconciliation-dao.server.ts`,
`app/lib/attribution/attribution-crosswalk.server.ts` (read; extend only if a
batch entry point is needed),
`app/routes/protected.intelligems-url-tests.loader.server.ts`, new
`protected.intelligems-url-tests.revalidation.ts`.

Verification: standard loop + dev-server query count on
`/admin/intelligems-url-tests` before/after (expect dozens → single digits of
round-trip waves).

Outcome (implemented 2026-08-07): the fan-out is gone. Measured on the dev
database over a seeded cohort of six July candidates with two members each,
whose attribution tag resolves all the way through the crosswalk to a reporting
fact: **61 → 9** round trips (2.77s → 0.38s), and one candidate costs the same
9 as six, so the cost no longer tracks cohort size. Per candidate the cron path
went 11 → 9; its loop shape is unchanged, so its total stays linear.
`loadEligibilityInput` and the batch share one implementation
(`app/lib/intelligems-url-testing/eligibility-input-loader.server.ts`), so the
cron got that reduction without a second code path. `resolveAttributionTag` now
delegates to a new batched `resolveAttributionTags`, which moves
effective-interval selection from the WHERE clause into memory. The evidence
that the move preserved behavior is the unchanged single-tag database tests,
which now run through the batch, plus a new one asserting absolute resolutions
for a batch spanning an interval transition — not a batch-vs-single comparison,
which would only compare the batch with itself.

Measure round trips by counting fetches to the database host: the Neon driver
issues one HTTP request per query, but it posts to its region API host rather
than the endpoint host in `DATABASE_URL`, so match on the suffix the two share.
Seed a cohort whose tag actually resolves, or the reporting-identity read never
fires and the count silently omits it.

Two things the spec assumed did not hold, and both changed the shape of the
work:

- `filterComparison` ran in the **loader**, not the view, so `q`/`status` were
  not client-only as written. Making them client-only required moving the
  narrowing into the view
  (`app/routes/protected.intelligems-url-tests.filters.ts`), with the view
  reading both params from the live URL — during the server render too, so the
  loader payload carries no filter snapshot at all. The filter form stays
  unkeyed: its uncontrolled inputs track the URL until the operator types into
  one, and remounting them to resynchronize an edited input would steal focus
  on every submit.
- React Router reports `formMethod: "GET"` for a `<Form method="get">`, and the
  filter bar is exactly that, so G6's bail-on-any-submission rule would have
  made the new guard unreachable. The extracted helper
  (`app/lib/routing/client-only-params.ts`) therefore takes an opt-in
  `treatGetSubmissionsAsNavigation`; only this route sets it, so the
  attribution and url-mappings predicates keep their exact previous behavior
  (their existing tests pass unchanged).

Two consequences were reviewed and accepted rather than fixed. Filtering no
longer re-runs the loader, so it no longer doubles as the page's refresh; a
reload still works and the data moves only on the 6-hourly cron. And the
annotation-cache TTL bump stayed here rather than moving to MR 5, even though
its consumer is `attribution.tsx`, because MR 2's ground truth is what
justifies it.

The G6 consolidation MR 1 flagged is done: attribution, url-mappings, and
Intelligems all run on the shared helper, with the url-mappings landing-state
rule expressed as its `canSuppress` option. The optional
`AD_GROUP_ANNOTATION_INPUT_CACHE_TTL_MS` bump to 5 minutes shipped here rather
than in MR 5 — every writer to the cached dataset already invalidates
explicitly, so the TTL is only a backstop.

### MR 3 — Attribution Products: index, SQL aggregation, loader fan-out

Requirements:

- Add a date-leading index to `daily_attribution_product_performance`
  supporting the campaign-picker distinct scan (GT-6):
  `(date, campaign_id, advertiser_name)` in `schema.ts`, generated via
  `pnpm db:generate` (G3). Confirm with `EXPLAIN` on dev that the distinct
  query uses it.
- Replace the raw-grain fetch + JS fold (GT-7) with SQL `GROUP BY date` and
  `GROUP BY product_asin` aggregate queries per source, preserving the exact
  output row shapes of `attribution-products-report.ts` (its unit tests are
  the contract; extend them rather than weakening them).
- Parallelize the independent loader awaits (GT-8) in both
  `attribution.products.tsx` and `attribution.tsx`.
- Tests: existing report unit tests must pass unchanged or with
  shape-preserving updates; add a db test for the new aggregate queries if the
  suite covers this DAO.

Critical files: `app/lib/db/schema.ts`, generated migration,
`app/lib/attribution-products/attribution-products-report.server.ts`,
`app/lib/attribution-products/attribution-products-report.ts`,
`app/routes/attribution.products.tsx`, `app/routes/attribution.tsx:173`.

Verification: standard loop, `pnpm db:generate` diff review, dev `EXPLAIN`
before/after, dev-server TTFB on `/attribution/products` with a wide range.

Outcome (implemented 2026-08-10): all three parts shipped as specified. The
report issues two aggregate queries per source instead of one raw-grain fetch.
Measured on the dev database over the widest campaign
(`BELLYCREAM_META_USA_20260203`, 98 days, 39 ASINs): the raw fetch alone
returned **6,849 rows in 420ms**; the whole report now returns
**98 daily + 39 product rows in 142ms**. Both aggregates run in 4–5ms on the
existing `idx_attribution_products_campaign_date`, so what is left is
round-trip latency, not scan work. The new date-leading index turns the
campaign picker from a sequential scan into an index-only scan: cost 2783 →
1082, **buffers 2142 → 102** — the primary key already offered that column
order, so what the narrow copy buys is width. Wall time there is unchanged at
today's 32k rows
because the table fits in cache — the win is that the scan stops touching every
heap page as the table grows.

Two spec assumptions needed adjusting:

- **The pure builder could not keep taking fact rows.** `GROUP BY date` and
  `GROUP BY product_asin` are different grains, so
  `buildAttributionProductsReport` now takes both aggregate sets and merges the
  two source tables itself. Its unit tests were rewritten onto the new inputs
  rather than dropped; every behavior they pinned (exact cents, units-sold
  unavailability, latest-title selection, out-of-window fail-closed) survives,
  and two new cases pin the aggregate parsing and the grain cross-check.
- **The per-ASIN group carries `product_name` and `product_slug` in its
  `GROUP BY`.** Grouping on ASIN alone would have had to resolve the display
  title in SQL, whose collation is not JavaScript's `localeCompare`. Grouping by
  the three columns keeps the title and slug rules inside the tested pure
  function, at the cost of a handful of extra rows (40 instead of 39 on the
  widest campaign). `unitsSold` is the one rule that had to move into SQL —
  `case when bool_and(units_sold is not null) then sum(units_sold) end` — so a
  manual CSV import that omits units still reports unavailable, not zero.

The strongest evidence for the rewrite is an equivalence check rather than the
unit tests: a throwaway script fetched the raw fact rows for the widest
campaign, folded them with the pre-MR algorithm, and compared every daily
point, product row, title, slug set, and cent against the new report. All
matched. The grain cross-check now in the builder — daily totals must equal
per-product totals, since they are independent queries over the same rows — is
the permanent version of that guard.

Splitting one read into two made snapshot consistency load-bearing, which the
spec did not anticipate. The PRODUCTS ingest commits a window's
delete-and-reinsert atomically, so a commit landing between two independent
reads would make a correct pair of queries fail the cross-check. The report's
reads therefore moved from `Promise.all` to a single `db.batch` led by
`set transaction isolation level repeatable read, read only` — Neon runs a
batch as one transaction, and without that statement its default is read
committed, which takes a fresh snapshot per statement and would not have fixed
anything. Verified by reading `current_setting('transaction_isolation')` back
from inside a batch. The report's query count went 8 → 10, because the two raw
fact reads became four aggregates; collapsing all ten plus the isolation
statement into one round trip is the incidental benefit, and warm dev report
latency went 142ms → 86-123ms on top of the aggregation win.

`attribution.tsx`'s serial await was the one place the obvious fix was wrong.
Pairing the last-run stamp with `loadAmazonRevenueMonthDescriptors` in a
`Promise.all` looks symmetric, but the descriptors are served from an
in-process TTL cache — measured 0.0ms warm against 47-139ms for the last-run
query — so that pairing serializes a round trip in front of the view payload
and makes the common path slower. The stamp instead starts before the
descriptors and is awaited with the view payload, giving a critical path of
`max(lastRun, months + view)`. Because the redirect and 500 exits return
without awaiting it, it gets a `void promise.catch(...)` so a failure there is
not an unhandled rejection; the real await still sees the original outcome.
Those exits do now issue the read and discard it, which they did not before —
accepted, because the redirect is a rare normalization and the read is off the
critical path everywhere else.

### MR 4 — Range caps (needs a product/UX decision first)

Open question for the user before implementation: what is the maximum useful
custom span for the Attribution dashboard (proposal: 92 days, matching a
quarter), and should Unit Demand's `range=all` × `product=all` combination be
(a) capped, (b) switched to lazy per-row form rendering (static cells until a
row is focused), or (c) left as an accepted power-user cost?

Requirements once decided:

- Enforce the span cap in `isValidAttributionCustomRange`
  (`attribution.model.ts:407-413`) so an over-wide range falls back exactly the
  way an invalid range does today; surface the limit in the date-range UI
  (`DateRangeFields` consumers) rather than failing silently.
- Apply the chosen Unit Demand mitigation (GT-10). Virtualization stays
  rejected (July decision).
- Tests: range-validation unit tests; a render test asserting the row/form
  ceiling if (a) or (b) is chosen.

Critical files: `app/routes/attribution.model.ts`,
`protected.unit-demand.model.ts`, `UnitDemandTable.tsx`.

### MR 5 — Low-priority cleanups (single small MR)

- Wrap the three `validateSlugFilters` lookups (GT-11) in a single-flight TTL
  cache per G4; RR-03 (G5) applies — bounds and auth untouched, and the cache
  must key on the `Database` handle so tests don't cross-contaminate.
- Index coverage-review exceptions by their concrete match keys and
  linear-scan only the wildcard subset (GT-12).
- Tests: extend the existing suites next to each touched module; no behavior
  changes beyond call counts.

Critical files: `app/lib/agent-tools/slug-filters.server.ts`,
`app/lib/meta-url-coverage/coverage-review.ts`.

## Out of scope

- `root.tsx` `shouldRevalidate` (Clerk auth loader; low cost, and suppressing
  auth revalidation has correctness implications not worth the win).
- `campaign_name` index on `daily_attribution_performance` — measured
  unnecessary; revisit only if a campaign-name-filtered query ships.
- Anything in GT-13 (verified clean), and the unmerged influencer branch.
- Local build hygiene (`pnpm build` lint failures on `tmp/`/`scripts-local/`
  scratch files) — untracked local files, not repo work.
