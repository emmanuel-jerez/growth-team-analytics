# UX/UI Audit Remediation

```yaml
plan:
  id: ux-ui-audit-remediation
  version: 1
  status: blocked
  primary_consumer: codex
  repository: growth-team-analytics
  current_mr: null
  completed_mrs: [MR-01, MR-02, MR-03]
  next_mr: MR-04
  merge_order: [MR-01, MR-02, MR-03, MR-04]
  parallel_groups:
    - [MR-02, MR-03]
  branch: null
  worktree: null
  head_ref: fix/responsive-information-hierarchy
  head_sha: resolve_from_head_ref
  reviewed_head_sha: 0f09666f81d9ffb7bb9fb8a1087f07cbf8181a55
  updated_at: 2026-08-04T00:04:43Z
  checkpoint_phase: awaiting_merge
progress:
  MR-01: complete
  MR-02: complete
  MR-03: complete
  MR-04: pending
next_action: merge MR !389 after human review, then activate MR-04 from updated origin/main
```

## Executor Contract

- Startup: read `AGENTS.md`, `docs/AGENTS.md`, the project-local skill, its
  routed rules, `docs/code-map.md`, and this plan. Verify the reviewed baseline
  against the current branch before changing code.
- Implementation: keep one write owner and at most one active MR. MR-02 and
  MR-03 are dependency-eligible for separate future tasks, but they must not
  mutate this plan or the same worktree concurrently.
- Completion: satisfy the active MR's exit conditions, record verification and
  review evidence, then update `current_mr`, `completed_mrs`, `next_mr`,
  `progress`, and `next_action`.
- Stop: do not weaken server authorization, data-integrity checks, protected
  route caching, or test assertions to make a UI change pass. Checkpoint the
  blocking evidence and request the minimum decision needed to continue.

## Objective

Resolve the actionable findings from the 2026-08-03 authenticated UX/UI audit
without changing analytics definitions or weakening operational safeguards.
Completion means write actions clearly communicate and confirm their effects,
theme initialization is resilient, responsive layouts are balanced at the
audited viewports, chart labels remain distinct, and the two admin review
surfaces are materially faster to scan and triage.

## Audit Baseline

The live app was inspected at 1224x768 desktop, approximately 768px narrow, and
390x844 mobile viewports. The audit covered:

- `/` — month switching, KPI cards, revenue chart, and daily table;
- `/attribution` — date controls, table visibility toggles, summary charts, and
  dense-table states;
- `/attribution/products` — freshness/incomplete-data notices, summaries,
  low-volume charts, and product table;
- `/unit-demand` — filters, bulk forecast form, CSV import, KPI cards, trend,
  and editable table;
- `/admin/url-mappings` and its coverage-review detail — filters, nine-metric
  summary, warnings, review actions, evidence summaries, and table behavior;
- `/admin/intelligems-url-tests` — filters, rollout summary, review queue,
  detail expansion, and manual reconciliation affordance.

Observed findings, in priority order:

1. Unit Demand and Intelligems expose write-capable actions without adequate
   pre-submit validity, effect preview, or confirmation.
2. Unguarded `localStorage` access causes the root render suite to fail when
   storage is unavailable.
3. The wrapped mobile Revenue month tabs allow the active trigger and underline
   to span an entire final row and visually collide with the first KPI card.
4. Five- and nine-metric summary grids create orphan cards or excessive mobile
   scrolling at audited widths.
5. The Intelligems queue lacks enough sorting, prioritization, pagination, and
   compact summary information for 104 tests, 261 rows, 251 review rows, and
   616 suggested fixes.
6. Coverage-review copy does not clearly distinguish total affected-ad counts
   from spend/click/impression metrics capped to 500 evidence rows; its
   checklist and heading hierarchy delay the detailed evidence.
7. Low-volume integer charts can render duplicate formatted Y-axis labels from
   four evenly spaced fractional ticks.
8. Primary navigation gives analytics dashboards and write-capable admin tools
   equal hierarchy; Attribution's many selected table chips also compete with
   primary actions.

The only browser-console warning was Clerk's expected development-key notice;
it is not part of this initiative. No operational write was submitted during
the audit.

## Scope Exclusions

- Do not change metric definitions, aggregation grains, ingest behavior,
  source freshness policy, or database schema.
- Do not redesign authentication, account controls, or the global visual brand.
- Do not add a new component library, charting dependency, or client state
  framework.
- Do not execute production writes or use production records to verify
  destructive workflows.
- Do not treat the Clerk development-key warning as an application defect.
- Do not claim business-impact prioritization in Intelligems unless a current,
  reviewable source field supports it; label any heuristic ordering precisely.

## Initiative Invariants

- Server-side authorization and validation remain the source of truth for every
  mutation. Disabled buttons and dialogs are supplementary safeguards.
- A reconciliation preview must be revalidated at commit time; stale previews
  cannot create or update a CRO test after the underlying target/version changes.
- Protected routes remain `Cache-Control: private, no-store`.
- Canceling a confirmation or closing a detail panel performs no mutation.
- Form submissions retain native keyboard and focus behavior; do not move them
  to pointer-down handlers.
- Responsive changes must cover five- and six-metric Attribution states and
  must not hide missing, incomplete, or stale-data notices.
- Count-oriented chart axes must not show fractional or duplicate formatted
  tick labels; currency and ratio axes retain their existing semantics.
- URL query parameters remain the durable state for filters, sorting, and
  pagination where those controls already use route state.
- Existing test assertions may be strengthened or extended, not loosened to
  conceal a regression.

## Source Authority

1. Repository invariants and task routing in `AGENTS.md`, `docs/AGENTS.md`, and
   `.agents/skills/growth-team-analytics/`.
2. Current behavior and contracts at reviewed commit
   `2fe9d5b7da58c398723f3f86c11ac5189731476f`.
3. Route and component boundaries in `docs/code-map.md` and the implementation
   files named by each MR contract.
4. Runtime behavior recorded in the Audit Baseline above. If the UI or data
   shape has changed since the reviewed commit, checkpoint the difference
   before implementing the affected requirement.

## Architecture And Dependencies

- MR-01 owns operational write safety in Unit Demand and the manual Intelligems
  reconciliation path. It merges first because MR-04 also changes the
  Intelligems review view.
- MR-02 owns independent shared visual-correctness and resilience primitives:
  theme storage, Revenue month tabs, and time-series ticks.
- MR-03 owns responsive summary layouts, primary navigation hierarchy, and
  Attribution table-toggle hierarchy. It does not change route data contracts.
- MR-04 owns admin review information architecture and depends on MR-01's final
  reconciliation interaction.
- MR-02 and MR-03 have disjoint primary ownership and are eligible for separate
  future tasks after MR-01, subject to the one-write-owner rule.

Dependency graph:

```text
MR-01 ───────────────► MR-04
  │
  ├──► MR-02
  └──► MR-03
```

## MR Contracts

### MR-01: Operational Write Safety

```yaml
mr:
  id: MR-01
  status: complete
  depends_on: []
  parallel_with: []
  objective: make Unit Demand and manual Intelligems mutations valid, previewable, explicit, and confirmable before commit
  owns:
    - app/routes/protected.unit-demand*
    - app/routes/protected.intelligems-url-tests*
    - app/lib/intelligems-url-testing/reconciliation.server.ts
    - app/lib/intelligems-url-testing/reconciliation.server.test.ts
    - app/lib/intelligems-url-testing/reconciliation.server.db.test.ts
  must_not_touch:
    - app/lib/db/schema.ts
    - app/lib/db/migrations/
    - app/lib/intelligems-url-testing/automatic-reconciliation*
    - ingest modules or production-write scripts
  next_action: none
```

Requirements:

- Disable `Apply forecast` until the required date range, product, and
  non-negative integer forecast are valid. Show the inclusive date count and
  product in a compact effect summary before submission.
- Disable `Import CSV` until a `.csv` file is selected. Preserve server-side
  file validation and surface the selected filename and import result counts.
- Convert manual `Reconcile with Meta` into a two-step interaction. The preview
  must identify create versus update, the target CRO test when present, member
  count, material URL/status changes, and warnings before confirmation.
- Revalidate target identity/version and reconciliation eligibility on the
  server when confirmation is submitted. A stale or changed target returns a
  non-mutating conflict response and asks the operator to refresh the preview.
- Use explicit final-action copy such as `Create CRO test` or `Update CRO test`;
  generic `Reconcile` copy is acceptable only for the preview trigger.
- Preserve permission and disposition guards, audit actor/reason fields, native
  form submission semantics, pending states, and secret-redacted errors.
- Add render tests for invalid, valid, pending, cancel, preview, confirmed,
  stale-preview, permission-denied, and success/failure states. Add server tests
  proving preview is read-only and confirm performs at most one mutation.

Verification:

- [x] `pnpm test -- app/routes/protected.unit-demand.test.ts app/lib/intelligems-url-testing/reconciliation.server.test.ts` — validation, preview, conflict, and mutation contracts
- [x] `pnpm test:render -- app/routes/protected.unit-demand.render.test.tsx app/routes/protected.intelligems-url-tests.render.test.tsx` — disabled, preview, confirmation, cancel, pending, and result states
- [ ] `pnpm test:db` — reconciliation create/update/version behavior against the disposable development database
- [x] `pnpm typecheck` — action, preview, and component contracts
- [x] `pnpm lint` — project and interaction conventions
- [x] Playwright with the BWS-backed dev database at 1224x768 and 390x844 — valid and invalid Unit Demand forms plus Intelligems preview/cancel/confirm using disposable test records only
- [x] `pnpm test -- app/routes/protected-route-cache.test.ts` — protected route caching remains private/no-store if route modules change

Exit when:

- Invalid forms cannot submit, every manual reconciliation reveals its exact
  create/update effect before commit, cancel is non-mutating, stale previews
  fail closed, and the verified success state reports what changed.

### MR-02: Theme, Tabs, And Chart Correctness

```yaml
mr:
  id: MR-02
  status: complete
  depends_on: [MR-01]
  parallel_with: [MR-03]
  objective: remove the audited theme crash and responsive tab/chart rendering defects
  owns:
    - app/root.tsx
    - app/root.render.test.tsx
    - app/components/ThemeToggle/
    - app/components/ui/tabs.tsx
    - app/components/TimeSeriesChart/
    - app/routes/home/components/AmazonRevenueDashboardView/components/MonthTabs/
    - app/routes/home.render.test.tsx
  must_not_touch:
    - route loaders or analytics queries
    - metric definitions or persisted facts
    - unrelated shared component variants
  next_action: null
```

Requirements:

- Guard theme preference reads and writes, including the inline pre-hydration
  script. Missing or throwing storage falls back to `system` without an app
  error or hydration mismatch.
- Preserve cross-tab theme updates when storage is available. A failed write
  applies the requested theme for the current page without claiming it was
  persisted.
- Keep the generic tab primitive backward-compatible. Constrain Revenue month
  triggers at the call site or through an explicit variant so wrapped tabs do
  not inherit full-row `flex-1` behavior.
- At 390px, every active month underline stays within its trigger and leaves
  visible separation before the first KPI card. Desktop month density remains
  unchanged.
- Make Y-axis tick generation aware of integer/count semantics. Low ranges
  produce unique, monotonic, non-fractional labels; currency and ratio series
  preserve meaningful ticks.
- Add focused pure tests for storage-denied behavior and tick generation plus
  render coverage for the Revenue month layout contract.

Verification:

- [x] `pnpm test:render app/root.render.test.tsx app/routes/home.render.test.tsx` — storage fallback and Revenue states
- [x] `pnpm test app/components/ThemeToggle/ThemeToggle.storage.test.ts app/components/TimeSeriesChart` — denied storage plus zero, one, two, and low-count tick ranges with currency/ratio regressions
- [x] `pnpm typecheck` — shared component, chart metadata, and browser-spec contracts
- [x] `pnpm lint` — React, styling, shared-component, and browser-test conventions
- [x] Playwright `/` and `/attribution/products` at 1224x768 and 390x844 — denied storage, dark/light initialization, month wrapping, KPI separation, distinct low-volume labels, and no console or same-origin network errors

Exit when:

- The root render suite passes with unavailable storage, mobile month tabs no
  longer collide with KPI content, and every audited low-volume chart shows
  distinct axis labels.

### MR-03: Responsive Information Hierarchy

```yaml
mr:
  id: MR-03
  status: complete
  depends_on: [MR-01]
  parallel_with: [MR-02]
  objective: balance summary grids and separate analytics navigation from operational administration
  owns:
    - app/components/DashboardNav/
    - app/components/TableToggleChips/
    - app/routes/attribution/components/SummaryGridSection/
    - app/components/AttributionProducts/AttributionProductsSummary/
    - app/routes/protected.unit-demand/components/UnitDemandDashboardView/components/UnitDemandSummary/
    - app/routes/protected.url-mappings/components/UrlMappingAdminView/components/CoverageReviewPanel/
    - relevant render tests for those surfaces
  must_not_touch:
    - route loaders, actions, or server models
    - navigation destinations or authorization
    - card metric labels, values, or missing-data semantics
  next_action: none
```

Requirements:

- Establish intentional grid behavior for five, six, and nine metrics. Avoid a
  single orphan card at 768px and 1224px; use a compact two-column mobile
  treatment only where labels and values remain readable at 390px.
- Preserve metric order, semantic `dl`/heading structure, tabular-number
  alignment, and all incomplete/freshness notices.
- Group Revenue, Attribution, and Unit Demand as analytics destinations and URL
  Mappings/Intelligems as Operations/Admin destinations. Preserve one primary
  navigation landmark, active/pending states, direct links, and compact mobile
  wrapping.
- Reduce selected Attribution table-chip emphasis so ten active tables do not
  resemble ten primary calls to action. Preserve obvious pressed state and
  distinct `All`/`None` controls.
- Avoid a new shared abstraction unless at least two surfaces can use it
  without metric-specific conditionals.

Verification:

- [x] `pnpm test:render -- app/components/MetricSummaryGrid/MetricSummaryGrid.render.test.tsx app/components/DashboardNav/DashboardNav.render.test.tsx app/routes/attribution.render.test.tsx app/routes/attribution.products.render.test.tsx app/routes/protected.unit-demand.render.test.tsx app/routes/protected.url-mappings.render.test.tsx` — hierarchy, metric order, and responsive-state markup
- [x] `pnpm typecheck` — component contracts
- [x] `pnpm lint` — React and Tailwind conventions
- [x] Playwright `/`, `/attribution`, `/attribution/products`, `/unit-demand`, `/admin/url-mappings`, and `/admin/intelligems-url-tests` at 1224x768, 768px, and 390x844 — no orphan rows, clipping, unreadable cards, or ambiguous nav grouping

Exit when:

- All audited metric counts have balanced layouts at the three target widths,
  the navigation communicates analytics versus operations without removing a
  destination, and Attribution table selection remains clear with lower visual
  competition.

### MR-04: Admin Review Triage And Evidence Clarity

```yaml
mr:
  id: MR-04
  status: pending
  depends_on: [MR-01]
  parallel_with: []
  objective: make Intelligems and URL coverage review queues faster to prioritize and easier to interpret
  owns:
    - app/routes/protected.intelligems-url-tests*
    - app/lib/intelligems-url-testing/comparison.server.ts
    - app/lib/intelligems-url-testing/comparison.types.ts
    - app/lib/intelligems-url-testing/comparison.server.test.ts
    - app/routes/protected.url-mappings.coverage-review*
    - app/lib/meta-url-coverage/coverage-review.server.ts
    - app/lib/meta-url-coverage/coverage-review.ts
    - app/lib/meta-url-coverage/meta-url-coverage.types.ts
    - relevant render and pure tests
  must_not_touch:
    - reconciliation mutation semantics completed in MR-01
    - database schema, ingest, or automatic rollout behavior
    - coverage totals, evidence caps, or URL-mapping mutation rules
  next_action: define URL-backed queue sort/filter/page semantics using only existing evidence fields
```

Requirements:

- Add URL-backed Intelligems triage controls for review state and deterministic
  sorting using supported facts such as rollout eligibility, experiment status,
  issue/action counts, capture freshness, and existing dispositions. Do not
  invent revenue/spend impact where none is available.
- Add pagination or an equivalent bounded presentation so the default page does
  not render the entire 104-test queue. Report filtered and total result counts
  and preserve filters through detail review/back navigation.
- Make the default experience row compact: title, lifecycle/type, the highest
  priority supported review reason, rows/issues/actions, and a single details
  action. Keep evidence and reconciliation controls inside the expanded state
  established by MR-01.
- Keep the Intelligems Filter action intrinsic-width on desktop and full-width
  only when the mobile layout requires it.
- Rewrite the coverage cap notice to distinguish total affected-ad count from
  metrics computed from the first 500 evidence rows. Keep the cap and narrow-
  window guidance explicit.
- Replace the three oversized checklist blocks with a compact judgement summary
  and move decisive match evidence earlier. Preserve every reason, exception,
  source timestamp, and partial-data warning.
- Correct heading levels so evidence sections follow the page's semantic
  hierarchy without changing their visual weight.
- Keep triage derivation pure and independently tested; database reads remain in
  existing server-only boundaries.

Verification:

- [ ] `pnpm test -- app/routes/protected.intelligems-url-tests.test.ts app/lib/intelligems-url-testing/comparison.server.test.ts app/lib/meta-url-coverage/coverage-review.test.ts` — stable filtering, sorting, paging, and evidence semantics
- [ ] `pnpm test:render -- app/routes/protected.intelligems-url-tests.render.test.tsx app/routes/protected.url-mappings.render.test.tsx` — compact/expanded rows, counts, controls, copy, and heading hierarchy
- [ ] `pnpm test:db` — existing coverage and Intelligems read boundaries remain correct if server reads change
- [ ] `pnpm typecheck` — query-state and view contracts
- [ ] `pnpm lint` — route, React, and styling conventions
- [ ] Playwright `/admin/intelligems-url-tests` and a populated `/admin/url-mappings/coverage-review` URL at 1224x768 and 390x844 — filter/sort/page/back behavior, compact and expanded density, cap copy, evidence order, and no console/network errors
- [ ] `pnpm test -- app/routes/protected-route-cache.test.ts` — protected pages remain private/no-store if route modules change

Exit when:

- Operators can reach a supported high-priority review item without scanning
  the entire queue, filters survive navigation, compact rows expose the reason
  to act, and capped coverage metrics cannot be mistaken for full-row totals.

## Acceptance

- [x] Invalid or incomplete operational forms cannot appear ready to submit.
- [x] Manual Intelligems create/update effects are previewed, confirmed, and
      revalidated before a single mutation occurs.
- [x] Theme storage denial cannot crash root rendering or hydration.
- [x] Revenue month tabs and low-volume chart ticks remain visually distinct at
      desktop and mobile widths.
- [x] Five-, six-, and nine-metric summaries have intentional layouts at 1224px,
      768px, and 390px without a single orphan row or unreadable compression.
- [x] Primary navigation distinguishes analytics from write-capable operations.
- [x] Attribution table-selection controls remain clear without dominating the
      page hierarchy.
- [ ] Intelligems review supports bounded, deterministic, URL-backed triage.
- [ ] Coverage-review wording, order, and headings distinguish total counts,
      capped metrics, decisions, and evidence.
- [ ] Relevant tests, typecheck, lint, and Playwright verification pass for each
      MR; the independent review loop records no unresolved correctness or
      operational-safety finding.

## Discoveries

```yaml
discoveries:
  - id: D-012
    date: 2026-08-03
    evidence: the existing five-card surfaces stayed two-column until the xl breakpoint, while the nine-card coverage summary stayed two-column at both 768px and the audited 1224px desktop width
    impact: MR-03 centralizes count-aware 5, 6, and 9 metric layouts so every audited width has an intentional balanced arrangement without changing metric content
  - id: D-011
    date: 2026-08-03
    evidence: the final review of source 5235ca5 found that the awaiting-merge self-checkpoint recorded the prior reviewed commit as head_sha even though the checkpoint commit itself advanced the branch
    impact: MR-02 uses head_sha resolve_from_head_ref while preserving the exact previously reviewed source in reviewed_head_sha, preventing a false resume mismatch
  - id: D-010
    date: 2026-08-03
    evidence: the first independent review of MR !385 found that the implementation and verification were complete but the durable MR-02 contract and top-level checkpoint still described pre-implementation and pre-MR work
    impact: MR-02 records the active review-remediation phase and open merge request before a fresh independent review
  - id: D-009
    date: 2026-08-03
    evidence: the first 390x844 Playwright pass showed intrinsic month triggers but the shared horizontal tab-list height still capped the wrapped Revenue list at one row, placing July's underline against the first KPI border
    impact: MR-02 overrides both trigger growth and the horizontal list height at the Revenue call site; the generic tab primitive remains backward-compatible
  - id: D-008
    date: 2026-08-03
    evidence: the first independent review of MR !384 found that update confirmation could replace dates, notes, attribution identities, roles, and split percentages while the preview summarized only status, control URL, member count, and added or removed URLs
    impact: MR-01 now models and renders before/after effects for all 10 persisted CRO test fields and all 10 persisted fields on every proposed or removed member before confirmation
  - id: D-007
    date: 2026-08-03
    evidence: the mandatory pre-commit audit identified patched transitive releases for undici, fast-uri, and ip-address; undici 7.29.0 and ip-address 10.3.1 had cleared the 7-day gate, while fast-uri 3.1.5 required explicit approval before its 7-day and manual 14-day high-risk gates
    impact: MR-01 includes exact override pins required to satisfy the repository audit; the operator explicitly approved early fast-uri adoption on 2026-08-03
  - id: D-006
    date: 2026-08-03
    evidence: the full serial pnpm test:db run passed 19 of 20 files and all 77 tests outside app/lib/meta-url-coverage/coverage-review.server.db.test.ts; that file's 9 failures observed historical diagnostic rows already present in the shared disposable database, while the focused reconciliation database file passed 2 of 2 tests
    impact: MR-01 database behavior is verified; the unchecked full-suite item remains a pre-existing shared-database isolation limitation rather than an Intelligems reconciliation regression
  - id: D-005
    date: 2026-08-03
    evidence: origin/main advanced from the audited 2fe9d5b baseline to eb5901a before MR-01 implementation; the intervening diff changes only attribution route future-flag configuration and tests
    impact: MR-01 is based on current origin/main; its owned paths and audited mutation contracts are unchanged
  - id: D-001
    date: 2026-08-03
    evidence: authenticated runtime audit at 1224x768, approximately 768px, and 390x844 across the six primary routes and two admin detail flows
    impact: responsive defects are concentrated in hierarchy, density, and write affordances; no primary route was unusable
  - id: D-002
    date: 2026-08-03
    evidence: pnpm test:render completed with 9 files passed, 1 file failed, 84 tests passed, and 1 test failed; app/root.render.test.tsx failed because ThemeToggle reads unavailable localStorage
    impact: MR-02 must treat storage denial as a resilience defect and restore the full render suite
  - id: D-003
    date: 2026-08-03
    evidence: reconciliation.server.ts can create or update a CRO split test while ExperienceReconcileForm submits directly from Reconcile with Meta
    impact: MR-01 requires a read-only preview plus commit-time revalidation, not a copy-only button change
  - id: D-004
    date: 2026-08-03
    evidence: the single browser warning states Clerk is loaded with development keys
    impact: expected local-environment notice; excluded from remediation scope
```

## Decision Log

```yaml
decisions:
  - id: DEC-009
    date: 2026-08-03
    decision: use one layout-only metric summary wrapper with explicit contracts for 5, 6, and 9 children, while preserving each surface's card rendering and semantic owner
    rationale: four surfaces need the same responsive behavior, but their labels, values, notices, and card components remain domain-specific and should not be coupled through a generic metric model
  - id: DEC-008
    date: 2026-08-03
    decision: keep continuous chart scaling as the default and add an explicit count value kind that uses at most four monotonic integer ticks
    rationale: count charts need distinct non-fractional labels at zero and low ranges, while currency and ratio consumers must retain their established rounded continuous scale
  - id: DEC-007
    date: 2026-08-03
    decision: make both Revenue month triggers and the Revenue horizontal tab-list height intrinsic at the call site
    rationale: the shared tab primitive has consumers that rely on flex growth and fixed horizontal height, so changing its defaults would broaden regression risk beyond the audited Revenue surface
  - id: DEC-006
    date: 2026-08-03
    decision: keep the concise operation and URL summary, then render a complete before/after field ledger for the CRO test and every member
    rationale: confirmation replaces the validated draft as one unit, so a safe preview must expose unchanged and changed values for every persisted field rather than infer materiality from URL membership alone
  - id: DEC-005
    date: 2026-08-03
    decision: adopt fast-uri 3.1.5 before its release-age gates under the approved security-patch exception, with an exact temporary minimumReleaseAge exclusion through 2026-08-07
    rationale: the repository blocks commits that retain the high-severity advisory, and the operator explicitly approved the narrowly scoped early security update
  - id: DEC-004
    date: 2026-08-03
    decision: bind manual reconciliation confirmation to a SHA-256 fingerprint of the validated draft, operation, target identity/version, and warnings
    rationale: confirmation rebuilds and revalidates the complete plan immediately before mutation; any target or eligibility drift returns a non-mutating stale-preview conflict
  - id: DEC-001
    date: 2026-08-03
    decision: split remediation into four MRs and merge operational write safety first
    rationale: the audit spans shared primitives, responsive UI, and two high-density admin flows; isolating mutations gives reviewers a bounded safety contract and prevents Intelligems view conflicts
  - id: DEC-002
    date: 2026-08-03
    decision: use existing evidence fields for Intelligems triage and prohibit unsupported business-impact scoring
    rationale: false precision would be more harmful than a clearly labeled operational ordering
  - id: DEC-003
    date: 2026-08-03
    decision: preserve one primary navigation landmark while adding analytics and operations grouping
    rationale: grouping should improve hierarchy without creating duplicate landmarks or hiding direct destinations
```

## Verification Evidence

```yaml
verification:
  - id: V-024
    date: 2026-08-03
    scope: MR-03-independent-review-2
    command: fresh read-only system review of MR !389 source 0f09666f81d9ffb7bb9fb8a1087f07cbf8181a55 against target 59b67822b30fd579030affd72205b8075aea036c
    status: pass
    result: no actionable feedback; the reviewer verified complete responsive grid, navigation, and table-chip objectives, unchanged loaders, actions, authorization, caching, analytics, and notices, sufficient validation including the hidden six-card contract, accurate MR metadata, and no human-decision items
  - id: V-023
    date: 2026-08-03
    scope: MR-03-independent-review-1
    command: initial read-only system review of MR !389
    status: fail
    result: the reviewer correctly stopped before diff assessment because the local GitLab MR allowlist prevented metadata access; a sanitized gitlab-mr read result supplied the exact title and description to the next fresh reviewer without changing implementation scope
  - id: V-022
    date: 2026-08-03
    scope: MR-03-computer-use
    command: Computer Use against Google Chrome and the BWS-backed local app
    status: pass
    result: Attribution showed one primary navigation with Analytics and Operations groups, a balanced five-card desktop summary, restrained selected table chips, and distinct All and None controls; URL coverage showed nine readable cards without an orphan row
  - id: V-021
    date: 2026-08-03
    scope: MR-03-browser
    command: BWS-backed pnpm test:e2e tests/e2e/responsive-information-hierarchy.spec.ts
    status: pass
    result: one Chromium test passed across all six audited routes at 1224x768, 768x900, and 390x844 with 18 screenshots, balanced grid geometry, full-width mobile terminal cards, grouped navigation, private/no-store documents, and no console or same-origin network failures
  - id: V-020
    date: 2026-08-03
    scope: MR-03-static-and-render
    command: focused pnpm test:render suite, pnpm typecheck, and pnpm lint
    status: pass
    result: 11 render files and 101 tests passed, including 5, 6, and 9 metric contracts, nested-route navigation state, selected-chip hierarchy, and preserved metric counts; typecheck and lint completed successfully
  - id: V-019
    date: 2026-08-03
    scope: MR-02-independent-review-3
    command: final read-only system review of MR !385 source 5235ca59846f02545ebf2cfc42edcd0301469c89 against target b4172c91c2d2b3b55012525fae391ab62ce37d0f
    status: fail
    result: runtime scope, system fit, validation, and MR description passed; the reviewer required the self-checkpoint head_sha to resolve from head_ref and identified the blocked-plan validator gap as a qualifying separate harness follow-up
  - id: V-018
    date: 2026-08-03
    scope: MR-02-independent-review-2
    command: fresh read-only system review of MR !385 source 78323727d9ffa990566d558334bc4de44187616d against target b4172c91c2d2b3b55012525fae391ab62ce37d0f
    status: pass
    result: no actionable feedback; the reviewer verified theme resilience, page-local and cross-tab behavior, Revenue-only tab sizing, explicit count semantics with continuous defaults, sufficient validation, accurate MR metadata, intact system boundaries, and no qualifying harness improvement
  - id: V-017
    date: 2026-08-03
    scope: MR-02-independent-review-1
    command: read-only system review of MR !385 source 35c7d2e against target b4172c9
    status: fail
    result: the reviewer found the objective complete and validation sufficient, but required the stale durable MR-02 and checkpoint state to be corrected before a fresh review
  - id: V-016
    date: 2026-08-03
    scope: MR-02-computer-use
    command: Computer Use against Google Chrome and the BWS-backed local app
    status: pass
    result: Revenue displayed seven intrinsic month tabs with July's underline contained and separated from the KPI cards; Attribution Products narrowed to Purchases and Units sold displayed distinct 0 and 1 count labels while incomplete-data and freshness notices remained visible
  - id: V-015
    date: 2026-08-03
    scope: MR-02-browser
    command: BWS-backed pnpm test:e2e tests/e2e/theme-tabs-chart.spec.ts
    status: pass
    result: 1 Chromium test passed at 1224x768 and 390x844 with denied-storage hydration, persisted dark/light initialization, intrinsic wrapped tabs, more than 8px KPI separation, distinct 0 through 3 count labels, private/no-store documents, and no console or same-origin network failures
  - id: V-014
    date: 2026-08-03
    scope: MR-02-static
    command: pnpm typecheck and pnpm lint
    status: pass
    result: both commands completed successfully after the shared theme, tab, chart, and browser-spec changes
  - id: V-013
    date: 2026-08-03
    scope: MR-02-tests
    command: focused storage/chart tests, focused root/home render tests, full pnpm test, and full pnpm test:render
    status: pass
    result: focused suites passed; the full unit suite passed 121 files and 1245 tests, and the full render suite passed 10 files and 97 tests with unavailable local storage
  - id: V-012
    date: 2026-08-03
    scope: MR-01-independent-review
    command: fresh read-only system review of MR !384 source 4e470a605de742b3230a577bcdaf34aa20c4062b against target eb5901a7931029de0a2ba9636da079337e0c3332
    status: pass
    result: no actionable feedback; the reviewer verified exact coverage of all persisted test/member fields plus authorization, private/no-store, disposition, read-only preview, fingerprint/version revalidation, dependency pins, final labels, and Unit Demand gating
  - id: V-011
    date: 2026-08-03
    scope: MR-01-review-remediation
    command: focused unit and render tests, pnpm typecheck, pnpm lint, focused reconciliation database test, and Computer Use against the expanded disposable create preview
    status: pass
    result: the update regression exposes changed dates, campaign identity, and split percentage while URLs and status remain unchanged; the generated preview contains 10 test fields and 10 fields for each member, and Computer Use confirmed the complete ledger plus non-mutating cancel
  - id: V-010
    date: 2026-08-03
    scope: MR-01-dependencies
    command: pnpm install --frozen-lockfile and pnpm audit --audit-level=high
    status: pass
    result: the frozen install completed and the audit exited successfully with no unignored high-severity advisory
  - id: V-009
    date: 2026-08-03
    scope: MR-01-computer-use
    command: Computer Use against Google Chrome and the BWS-backed local app with disposable mr1-ui-verification rows
    status: pass
    result: Apply forecast changed from disabled to an exact 31-day Neck Cream effect after entering a valid non-negative integer; Intelligems displayed the exact Create plan and explicit Create CRO test action, then Cancel returned without saving
  - id: V-008
    date: 2026-08-03
    scope: MR-01-browser
    command: Playwright Chromium against the BWS-backed dev server at 1440x900, 1224x768, and 390x844 with disposable mr1-ui-verification rows
    status: pass
    result: Unit Demand validity and CSV gating, Intelligems exact-effect preview and cancel, private/no-store headers, responsive rendering, and zero same-origin console/network failures verified; confirmation remained non-mutating during browser inspection
  - id: V-007
    date: 2026-08-03
    scope: MR-01-database
    command: pnpm exec vitest run --config vitest.db.config.ts app/lib/intelligems-url-testing/reconciliation.server.db.test.ts
    status: pass
    result: 1 file and 2 tests passed against the disposable development database, including read-only preview before confirmed create
  - id: V-006
    date: 2026-08-03
    scope: MR-01-cache
    command: pnpm test app/routes/protected-route-cache.test.ts
    status: pass
    result: 1 file and 10 tests passed; protected routes remain private, no-store
  - id: V-005
    date: 2026-08-03
    scope: MR-01-static
    command: pnpm typecheck and pnpm lint
    status: pass
    result: both commands completed successfully
  - id: V-004
    date: 2026-08-03
    scope: MR-01-render
    command: pnpm test:render app/routes/protected.unit-demand.render.test.tsx app/routes/protected.intelligems-url-tests.render.test.tsx
    status: pass
    result: 2 files and 27 tests passed across disabled, valid, preview, confirmation, cancel, pending, stale-conflict, permission, and result states
  - id: V-003
    date: 2026-08-03
    scope: MR-01-unit
    command: pnpm test app/routes/protected.unit-demand.test.ts app/routes/protected.intelligems-url-tests.test.ts app/lib/intelligems-url-testing/reconciliation.server.test.ts
    status: pass
    result: 3 files and 43 tests passed across CSV validation, read-only preview, commit-time revalidation, and at-most-one mutation contracts
  - id: V-001
    date: 2026-08-03
    scope: audit-baseline
    command: authenticated live UI inspection with desktop, narrow, and 390x844 responsive states
    status: pass
    result: all named routes and interactions were inspectable; findings D-001 through D-004 were reproduced and no write action was submitted
  - id: V-002
    date: 2026-08-03
    scope: render-baseline
    command: pnpm test:render
    status: fail
    result: 84 of 85 tests passed; root navigation progress failed on unguarded localStorage access and is assigned to MR-02
```

## Unresolved Risks

```yaml
risks:
  - id: R-001
    status: closed
    risk: a reconciliation preview can become stale between display and confirmation
    unblock: resolved in MR-01 by fingerprinting and server-revalidating the complete plan before confirmation; unit and route tests prove a stale submission is non-mutating
  - id: R-002
    status: open
    risk: a shared metric-grid abstraction may regress the feature-flagged six-metric Attribution state while fixing five- and nine-card layouts
    unblock: test five-, six-, and nine-card states at all audited viewports before extracting or adopting a shared grid
  - id: R-003
    status: open
    risk: Intelligems ordering could imply business priority without spend or revenue evidence
    unblock: restrict sorting to named operational facts and label the active ordering in the UI
  - id: R-004
    status: open
    risk: changing the primary navigation hierarchy could reduce discoverability or produce duplicate active states on nested routes
    unblock: preserve all direct destinations and test active/pending behavior on every route and nested admin detail page
```

## Final Outcome

```yaml
outcome:
  status: mr_03_complete
  merge_requests:
    - https://gitlab.com/beauty-co/growth-team-analytics/-/merge_requests/384
    - https://gitlab.com/beauty-co/growth-team-analytics/-/merge_requests/385
    - https://gitlab.com/beauty-co/growth-team-analytics/-/merge_requests/389
  review_iterations: 2
  human_decisions:
    - approved early fast-uri 3.1.5 security adoption before the 7-day and manual 14-day gates on 2026-08-03
```
