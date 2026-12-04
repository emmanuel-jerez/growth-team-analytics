# Testing

## Test Integrity

- Do not modify tests solely to make them pass.
- Do not loosen matchers, skip tests, delete assertions, swallow failures,
  increase retries/timeouts, or update snapshots blindly to hide a regression.
- When a failing test appears faulty or misconfigured, report the file, test
  name, failure, reasoning, and proposed fix before changing the test.

## Allowed Test Changes

Test edits are allowed when:

- The user explicitly asks for the test change.
- You are adding tests.
- You are refactoring tests without changing assertion meaning.
- You are updating references after an intentional API/type/import rename.
- You are strengthening assertions.

## Snapshots

- Do not run snapshot updates blindly.
- If a snapshot diff is intended, report it and update only with approval.

## Database Test Determinism

`*.db.test.ts` suites run against the shared BWS dev database and must pass
on dirty shared state, twice in a row, with no manual cleanup:

- Never assume empty tables, exclusive "newest" rows, or global counts.
  Fence assertions to test-created rows, or seed sentinels that
  deterministically win the ordering the function under test uses.
- Database tests reserve dates/timestamps `2100-01-01..2100-12-31` and
  `db_test`-prefixed identifiers. E2E owns `2099-*` and `e2e_`; never seed
  `2099-*` from a db test. The db range is above e2e's so db "newest"
  sentinels out-rank leftover e2e rows.
- Suites normally share the range because their assertions are fenced by a
  test-owned column. When a table has no such column — `daily_summary` is
  keyed by date alone — the suite must reserve a month for itself and say so
  in a file-level comment. Taken: `2100-09` by
  `app/lib/ingest/amazon-ingest-dao.server.db.test.ts`; `2100-10` by
  `app/lib/agent-tools/daily-summary.server.db.test.ts`.
- Clean up in `beforeEach`/`afterEach`; `scripts/run-db-tests.ts` sweeps the
  reserved range at suite start for aborted-run leftovers. The sweep list
  lives in `scripts/db-test-sweep.ts`. Do not widen the sweep beyond the
  reserved range/prefix. When a new suite writes a reserved-range table the
  sweep does not list yet, add it there.
- Every db entry point goes through `scripts/run-db-tests.ts`, including the
  subset scripts (`test:db:agent-tools`,
  `test:db:attribution-products-csv-import`), which pass their file list to it
  as arguments. Never run `vitest --config vitest.db.config.ts` directly,
  by hand or from a new script — that skips the sweep.
- `pnpm check:db-test-entry-points` enforces the three rules above that a file
  can express, and runs inside `pnpm build`, so `.husky/pre-push` and every
  Vercel deploy execute it. It fails when a `test:db*` script bypasses the
  runner, when `package.json`, `.husky/*`, or `scripts/*` names the db vitest
  config, when a swept table or column is missing from
  `app/lib/db/schema.ts`, or when a suite writes reserved-range rows into an
  unswept table through a direct `.insert(table)` / `.update(table)` /
  `.delete(table)` call. A command typed into a terminal and writes routed
  through a DAO stay convention — the check is static and cannot see them.
- Db test files run serially (`fileParallelism: false` in
  `vitest.db.config.ts`) because some functions under test do global
  "latest" reads or full-sync deletes. Do not re-enable file parallelism.
- Run one database-touching suite at a time: never `pnpm test:db` together
  with `pnpm test:e2e`, and never two db entry points at once — every one of
  them sweeps at startup, so the second deletes the first's in-flight
  fixtures. That includes a subset script started alongside a full run.

## Verification Matrix

Choose the narrowest project-native check that covers the change:

- TypeScript or route-type changes: `pnpm typecheck`.
- General unit coverage: `pnpm test`.
- Protected route cache changes: run the protected route cache Vitest
  guardrail, or `pnpm test` when a narrower command is not obvious.
- Cron route registration or config changes: `pnpm vercel:check-cron-config`
  and the relevant cron route tests.
- Database-backed invariants: `pnpm test:db` when a suitable test database is
  available.
- Db test entry points, the sweep list, or the schema names it uses:
  `pnpm check:db-test-entry-points` (no database needed).
- Anything that adds, deletes, or materially reshapes app code:
  `pnpm test:coverage`. It is the first step of `.husky/pre-push`, so a
  coverage floor in `vite.config.ts` blocks the push, and `--no-verify` is
  not an option. See "Coverage Floors" below.
- Rendered UI changes: run the relevant unit tests plus Playwright visual
  inspection when `rules/playwright-visual.md` applies.
- Docs-only agent guidance: read changed files back and run a lightweight
  Markdown/YAML sanity check.

## Coverage Floors

`vite.config.ts` `test.coverage.thresholds` carries a global floor plus
per-glob floors, enforced on every push. Each floor is the measured actual
truncated to an integer minus 3, so the slack is about one item on the
smallest trees. Three globs are exceptions and sit far below their actuals:
`app/components/**`, `app/lib/attribution/**`, and `app/lib/ingest/**` keep
looser floors predating that rule. Never infer a tree's real coverage from
its floor — measure it.

Four failure modes are legitimate rather than a regression, and all are
resolved by lowering the floor in the same MR, never by bypassing the hook:

- The db suite is excluded from the coverage report, so a new DAO covered only
  by a `*.db.test.ts` still reads as uncovered and can push its glob below the
  floor. This is expected for `app/lib/agent-tools/**`, `app/lib/admin/**`,
  `app/lib/ingest/**`, and the other DAO-heavy trees.
- A new ops or bootstrap entry point that is untested by choice, the accepted
  category that already covers `app/lib/db/seed.ts` and
  `agent-definitions/deploy.ts`. Adding one to a small tree such as
  `agent-definitions/**` will drop that floor; lower it rather than writing a
  throwaway test.
- Code exercised only outside the in-process unit and render run. A subprocess
  or a Playwright page load leaves no attributable coverage, which is why
  `app/entry.server.tsx` reads 0% and `scripts/analytics-mcp/server.ts` reads
  5.4% despite `stdio.integration.test.ts` driving it end to end across six
  cases. For a framework-invoked entry point like `entry.server.tsx` no
  in-process test can move the number, so lower the floor. Where the module
  exposes a seam, prefer the test: `server.ts` exports
  `createAnalyticsMcpServer` and the MCP SDK ships `InMemoryTransport`, so
  that one is coverable in-process and worth covering rather than conceding.
- Deleting well-covered code lowers the surviving average.

Otherwise treat a floor failure as real decay and add the missing test. To
re-derive a floor, temporarily set that glob to `100`, run
`pnpm test:coverage`, and read the actual out of vitest's `ERROR: Coverage
for …` lines; measure on `origin/main` at the moment you set it. Say in the MR
which floors moved and why.
