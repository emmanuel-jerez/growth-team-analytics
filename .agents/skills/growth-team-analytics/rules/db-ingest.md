# Database And Ingest

Use `docs/AGENTS.md`, `docs/data-model.md`, and
`docs/campaign-naming-grammar.md` as the source of truth for analytics domain
behavior.

## Invariants

- ROAS is computed in queries, never stored in fact tables.
- Lookup primary keys are slugs/codes, not surrogate IDs.
- New products, channels, countries, and ingest sources are seed/data changes,
  not schema migrations, unless a task explicitly changes the model.
- `channel_targets` uses `NULLS NOT DISTINCT`; do not rewrite this to surrogate
  keys or generic nullable matching.
- Live `db` imports are server-only: loaders, actions, route handlers, server
  modules, and explicit operational entrypoints such as `app/lib/db/seed.ts`.
  Never import the live client from client components or `.client.tsx`.
- Daily totals and MER are stored intentionally to preserve recorded historical
  figures.
- Attribution-backed revenue reads must use
  `daily_attribution_revenue.revenue_with_brb`.
- Protected routes must not be edge-cacheable. Routes mounted under
  `app/routes/protected.tsx` must export a `headers` function returning
  `Cache-Control: private, no-store`; omitting `headers` is not acceptable.
- Before Codex runs any manual ingest or upstream report-generating command,
  check the current time against the UTC cron definitions in `vercel.json` and
  the corresponding `app/routes/api.cron.*.ts` route modules. If the command
  would start within 30 minutes before or after a scheduled cron, stop and ask
  the user whether to continue so scheduled jobs are not rate limited.

## Dev Database Usage

- The BWS-injected `DATABASE_URL` is the project dev database, not production.
- Use the dev database freely for local reads, writes, migrations, seeds,
  route-loader checks, Playwright verification, database-backed tests, and
  exploratory debugging when it improves confidence.
- Treat dev database state as disposable. It can be reset from production, so
  prefer useful real-database verification over dummy connection strings or
  skipping database-backed checks.
- Keep the production boundary strict: manual production writes must use the
  explicit interactive `*:prod` wrappers. Automatic migrations and seeds may
  run only through the checked-in Vercel production deploy gate.

## Naming Gotchas

- Campaign country token `CANADA` normalizes to DB country code `CAN`.
- `TIKTOK_INSTANT_EXPERIENCE` is one logical platform token and normalizes to
  channel slug `tiktok`.
- Underscore Amazon Attribution names and dash-separated Meta UI names must
  round-trip into the same product/channel/country tuple.
- Unknown product tokens should fail loudly during parsing.
