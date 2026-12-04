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
- Rendered UI changes: run the relevant unit tests plus Playwright visual
  inspection when `rules/playwright-visual.md` applies.
- Docs-only agent guidance: read changed files back and run a lightweight
  Markdown/YAML sanity check.
