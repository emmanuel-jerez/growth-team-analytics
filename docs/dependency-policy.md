# Dependency Management Policy

## 7-Day Update Delay

New dependency versions must wait **7 days** after publication before being
adopted in this project. This applies to all production and development
dependencies, and is enforced by `minimumReleaseAge` in `pnpm-workspace.yaml`.

### Rationale

Recent supply-chain attacks have shown that malicious releases are often
detected by the community within the first several days after publication. A
7-day buffer gives the ecosystem more time to identify, report, and remove
compromised versions before this repository adopts them.

### Process

1. **Do not** update dependencies on the day they are published.
2. Wait at least 7 days from the npm publish timestamp.
3. Check the package's GitHub issues, release notes, and npm advisories before
   updating.
4. Confirm `pnpm install --frozen-lockfile` succeeds without introducing an
   alternate lockfile.
5. For critical security patches to _our own_ dependencies, the 7-day delay may
   be shortened with explicit team approval if the patch addresses a
   vulnerability that actively affects this app.

## Release-Age Waivers

The security-patch exception in step 5 above is applied by listing the exact
version under `minimumReleaseAgeExclude` in `pnpm-workspace.yaml`. Every waiver
is temporary by construction: it exists only until that release clears the
7-day window, and it must be removed then. A waiver never removes the matching
`overrides` pin, which is what actually holds the patched version.

Each entry carries two halves of a record, and `pnpm check:dependency-waivers`
enforces both:

1. **A dated removal comment in the YAML.** A comment containing
   `Remove after YYYY-MM-DD` must precede the entry; one comment may cover
   several entries that follow it, and an inline comment on an entry's own line
   covers just that entry. The date is the day the release clears the 7-day
   window, so the removal is due the day after it. An entry with no parseable
   date fails the check — that is what forces new waivers into this format, and
   what catches a comment lost to a tool rewrite.
2. **An entry in the waiver ledger below.** Record the spec exactly as it
   appears in the YAML, the reason, who approved it, and the removal condition,
   to the same standard the audit exceptions below are held to. The YAML
   comment is deleted along with the waiver, so the ledger is the only durable
   record that the waiver was ever reviewed. When the waiver comes out, move
   its entry down to "Retired waivers" rather than deleting it. The check reads
   only the active list, which is what stops a retired entry from standing in
   for a fresh approval — re-adding `@esbuild/*` a year from now needs its own
   review, not last year's.

Removing a waiver early is safe to attempt: `pnpm install --frozen-lockfile`
re-verifies every lockfile entry against `minimumReleaseAge` and fails with
`ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION`, naming the package and its real npm
publish timestamp. Keeping one too long is the silent direction — nothing in
`pnpm` objects — which is why the expiry half of the check runs on the daily
scheduled pipeline instead of on merge requests. The shape half is asserted
against these files by `pnpm agent:check`, so a malformed or unrecorded waiver
fails on the commit that introduces it.

### Waiver ledger

- `nanoid@3.3.18` — approved by Emi on 2026-08-13 under the step 5
  security-patch exception, to patch the re-opened `GHSA-2v37-7h3g-55p8`
  described under Audit Exceptions below. Published 2026-08-07, so it clears
  the 7-day window on 2026-08-14 and the exclusion entry comes out after that
  date. The `overrides` pin stays.

### Retired waivers

Kept as precedent. An entry moved down from the active list keeps everything it
recorded there. The two below predate the ledger and were reconstructed from
the comments they carried, so they record what those comments claimed rather
than an independently checked publish date — one is known to have been off by
several weeks, which is part of why a comment is no longer the only place a
waiver is written down.

- `brace-expansion@5.0.9`, `esbuild@0.28.1`, and `@esbuild/*` — one approval
  covering all three, for `GHSA-rgw5-rvv9-x895` (high, denial of service).
  Comment recorded a 2026-07-30 release and a removal date of 2026-08-06.
  Removed 2026-08-13, a week late, which is what prompted this check.
- `fast-uri@3.1.5` — for `GHSA-9ffc-2m3j-qh27`. Comment recorded a 2026-07-31
  release and a removal date of 2026-08-07. Removed 2026-08-13.

## Audit Exceptions

`pnpm audit --audit-level=high` remains mandatory. A specific advisory may be
ignored in `pnpm-workspace.yaml` only after an applicability review and explicit
team approval, with the rationale and removal condition recorded here.

- `GHSA-qwww-vcr4-c8h2` is ignored as of 2026-07-24. The advisory affects only
  unstable React Router RSC APIs; this app uses React Router framework-mode SSR
  and does not use those APIs. Remove the exception before adopting RSC or after
  upgrading React Router to a patched version.
- `GHSA-mh99-v99m-4gvg` was ignored with explicit approval as of 2026-07-24,
  while `brace-expansion` 5.0.8 was inside the 7-day release-age gate. **This
  exception has since been retired:** the advisory is no longer in
  `auditConfig.ignoreGhsas`, and the override now pins `brace-expansion` 5.0.9,
  which is patched. Retained here only as the precedent for the entry below;
  nothing remains to remove.
- `GHSA-5p4m-2wfm-xmqj` (quadratic CPU consumption resolving `!!omap` in
  untrusted YAML, reached only via the development-time
  `shadcn>cosmiconfig>js-yaml` path) was ignored with explicit approval as of
  2026-08-06 while the patched `js-yaml` 4.3.1 sat inside the 7-day release-age
  gate. **This exception has since been retired** per its recorded removal
  condition: on 2026-08-07 the `js-yaml` override was raised to 4.3.1, which
  had cleared the release-age gate, and the `ignoreGhsas` entry was deleted.
  Nothing remains to remove.
- `GHSA-28wg-ghj8-5hjv` and `GHSA-2v37-7h3g-55p8` were ignored with explicit
  approval as of 2026-08-07. Both are the same class of `nanoid` defect: the
  generator loops indefinitely when called with a negative (`-5hjv`) or zero
  (`-55p8`) `size` — a denial of service reachable only by a caller that passes
  such a size. `nanoid` enters this repository only under `postcss`, via `vite`
  and `shadcn`. Note that `pnpm why nanoid --prod` does report a path, through
  `@vercel/react-router>@react-router/dev>vite-node>vite>postcss` — do not read
  that as runtime reachability. `@vercel/react-router` sits in `dependencies`
  because Vercel's preset is a build-config import (`react-router.config.ts` is
  its only importer), so the whole chain is build-time: no application code
  calls `nanoid`, no attacker-controlled value reaches it, and it is absent from
  the runtime bundle. **Both `ignoreGhsas` entries have since been deleted** per
  the recorded removal condition: the patched `nanoid` 3.3.17 was published
  2026-08-03 and cleared the 7-day release-age gate on 2026-08-10, so on that
  date the `overrides` pin `nanoid: 3.3.17` was added and neither advisory is
  ignored today. That pin retired `GHSA-28wg-ghj8-5hjv` for good.
  `GHSA-2v37-7h3g-55p8` later re-opened against it — see the next entry.
- `GHSA-2v37-7h3g-55p8` re-opened on 2026-08-13, when its patched range moved to
  `>= 3.3.18`. The `nanoid: 3.3.17` pin above no longer satisfied it, so
  `pnpm audit --audit-level=high` failed on `main` and the `pre-commit` hook
  blocked commits on every branch in the repository. The applicability review in
  the entry above still holds unchanged: `nanoid` is build-time only under
  `postcss`, no application code calls it, and it is absent from the runtime
  bundle. This advisory is **not** ignored — it is patched: the `overrides` pin
  is now `nanoid: 3.3.18`. That release was published 2026-08-07 and so was six
  days old, inside the 7-day release-age gate, so adopting it used the
  security-patch exception to the 7-day update delay with Emi's explicit
  approval on 2026-08-13, recorded as `nanoid@3.3.18` in
  `minimumReleaseAgeExclude` and in the waiver ledger above, which owns its
  removal date and is what `pnpm check:dependency-waivers` reads.

## 14-Day High-Risk Review Gate

Some direct dependencies carry higher blast radius because they touch auth,
secrets, database access, server runtime, deployment, builds, code generation,
package execution, or lifecycle scripts. Updates to these packages must wait
**14 days** from the npm publish timestamp unless the security-patch exception
above applies.

`pnpm` enforces the repository-wide 7-day default. The 14-day gate is a manual
review requirement until a custom checker is added.

High-risk direct dependencies include:

- Runtime and security-sensitive packages:
  `@anthropic-ai/sdk`, `@clerk/react-router`, `@neondatabase/serverless`,
  `@slack/web-api`, `drizzle-orm`, `zod`
- Framework, server, and deployment packages:
  `@react-router/node`, `@react-router/serve`, `@vercel/react-router`,
  `react-router`
- Build and developer-execution packages:
  `@react-router/dev`, `@tailwindcss/vite`, `drizzle-kit`, `dotenv`, `husky`,
  `lint-staged`, `pg`, `shadcn`, `tailwindcss`, `tsx`, `typescript`, `vite`,
  `vitest`
- Install-script and override review items:
  `esbuild`, `fast-uri`, `js-cookie`

If a high-risk update must land before 14 days for an approved security patch,
record the approval and reason in the merge request.

### `pg` is load-bearing

`pg` is a development dependency that no application code imports, which makes
it look removable. It is not, and removing it breaks four things at once.

drizzle-kit chooses its database driver by what is installed, checking `pg`
first, then `postgres`, then `@vercel/postgres`, then
`@neondatabase/serverless`. The middle two are not installed — the app's own
client imports the last one directly — so the fallback today is
`@neondatabase/serverless`, which speaks only Neon's WebSocket protocol. The
`migration-validation` pipeline job in `.gitlab-ci.yml` applies the committed
migrations to a plain Postgres service container, so as the dependencies stand,
dropping `pg` leaves that job unable to connect to it at all.

drizzle-kit prints the driver it chose on every run, so the choice is
observable: `Using '@neondatabase/serverless' driver for database querying`
before `pg` is installed, `Using 'pg' driver for database querying` after.

The same job then seeds that container, and `scripts/validate-seed.ts` needs
`pg` for the same reason by a different route: it builds a
`drizzle-orm/node-postgres` client, and that module imports `pg` at the top of
its own source. This heading used to say `pg` had no importer, and a grep would
still find no `from "pg"` in this repository — but one hop through drizzle it is
now a hard requirement of a script the merge gate runs, not only of the tool
drizzle-kit happens to be.

That choice is global, not scoped to the pipeline, which is why `pg` is on the
14-day list above rather than treated as test tooling. Every `drizzle-kit
migrate` now reaches Neon over ordinary TCP instead of the WebSocket driver,
including the two that carry the production connection string: `pnpm
db:migrate:prod` and the `pnpm db:deploy:prod` step Vercel runs before a
production build. Verified against a Neon branch — the transport works — but a
`pg` release that regressed TLS or connection handling would surface there,
which is a considerably worse place to find it than a merge request.

No path that reaches production or gates a merge takes the choice on trust any
more. Both production paths and `pnpm db:migrate` — which is what a developer
and the pipeline job both run — spawn drizzle-kit through
`app/lib/db/drizzle-kit-migrate.server.ts`, which reads the announcement back
off stdout and refuses to go on unless it names `pg`. The announcement comes
before the connection, so a mismatch stops the run before any DDL is applied; a
run that somehow finishes without announcing anything at all is refused too,
because an unknown transport to production is not something to assume the best
about. So a dependency change that moves drizzle-kit onto another driver now
fails with a message naming the driver it got, instead of quietly migrating on
it. Treat changing the expected driver as a transport decision, not a rename.

The routing is not a convention either. Nothing about a second
`spawn("pnpm", ["exec", "drizzle-kit", "migrate"])` added to a production path
later would look wrong in review — it is the same line the asserting module
runs — and it would migrate production on whatever transport happened to be
installed. `pnpm check:drizzle-kit-entry-point` fails the build when any module
or package script other than `app/lib/db/drizzle-kit-migrate.server.ts` starts
drizzle-kit, naming the file and line. It runs inside `pnpm build`, so
`.husky/pre-push` and every Vercel deploy reach it. The exceptions it allows —
the developer `db:generate`, `db:push` and `db:studio` scripts, and the check's
own test fixtures, where every command is a string handed to the checker rather
than run — are listed in the check itself with the reason each can never carry
production credentials. Adding to that list is a decision about production
safety, not a formality. Removing from it is one too: the check reports an
allowance with nothing left to exempt, which is how `db:migrate` came off the
list when it stopped naming drizzle-kit itself, and how the database-test
runner came off it when it started spawning through the entry point instead.

The pipeline job needed the assertion for a reason of its own. Nothing in it
ever checked the driver; two accidents stood in for one. The fallback cannot
reach the job's plain Postgres container, and the job's readiness probe imports
`pg` directly, so a missing `pg` fails `before_script` before the migrate step
runs at all. Both are side effects of choices made for other reasons, and
neither reports which driver drizzle-kit chose. Both also depend on what is
installed: drizzle-kit can only choose a driver it can import, so today a
reordering of its checks would still land on `@neondatabase/serverless` and
still fail to connect. Install `postgres` (postgres.js) for any reason — it is
next in drizzle-kit's order and speaks the ordinary wire protocol — and that
stops being true: a release that checked it before `pg`, or a probe rewritten
around a different client, would leave the job green while migrations ran on it.
Reading the announcement makes the guarantee the job's own, and takes the
expectation from the same module the production paths use rather than repeating
the driver name in `.gitlab-ci.yml`.

The fourth thing is not drizzle-kit at all, and it is the same one hop through
drizzle again: the same job's schema comparison,
`scripts/check-migrated-schema.ts`, builds a `drizzle-orm/node-postgres` client
of its own to read both databases through `pg_catalog`. It needs no driver
assertion: dropping `pg` breaks that import outright rather than swapping a
transport underneath it, so the failure is immediate and names the missing
module.

The database-test runner (`scripts/run-db-tests.ts`) spawns through the same
wrapper, though nothing it migrates is production. It applies the committed
migrations to the development database at the start of every `pnpm test:db`
run, which makes it the earliest place a dependency change is met by a person
rather than by a deploy — and, without the assertion, the quietest one. The
`migration-validation` job's plain Postgres container makes the fallback
visible by refusing it, but the development database is Neon, which is exactly
what the fallback is for. Hiding `pg` and running `drizzle-kit migrate`
directly against the dev database confirms it: drizzle-kit announces
`@neondatabase/serverless`, warns that it can only reach remote Neon over a
websocket, and applies the migrations successfully. Nothing about that green
run says the transport moved. Reading the announcement is what turns it into a
stopped run naming the driver.

`pnpm db:push` stays outside all of this, by nature rather than by omission: it
applies `app/lib/db/schema.ts` directly and never reads the committed
migrations, so there is no migration run for the assertion to stand in front
of. It remains a local prototyping tool.

Two things about the transport are worth knowing before anyone reasons about it
from the connection string alone. Our Neon strings, development and production
alike, end in `?sslmode=require&channel_binding=require`, and `pg` honours the
first of those and silently ignores the second.

`sslmode=require` is honoured more strictly than the name implies: `pg` 8.22
treats it as `verify-full`, so the certificate chain and the hostname are both
checked — confirmed against a Neon branch, which reported an authorised TLS 1.3
socket with the endpoint name sent as SNI. That is stronger than libpq, where
`require` verifies nothing. `pg` prints a warning on every run saying version 9
will adopt the libpq meaning. Re-read it before adopting `pg` 9 and make the
mode explicit in the connection string; do not carry the old default forward on
the assumption that the string still means what it means today.

`channel_binding=require` does nothing at all here. `pg` negotiates
SCRAM-SHA-256-PLUS only when a client is constructed with
`enableChannelBinding`, and drizzle-kit builds its pool with the connection
string alone, so the parameter is parsed and then dropped — verified by reading
it off a live client. This is not something installing `pg` broke:
`@neondatabase/serverless` contains no channel-binding code either, so the
parameter was equally inert before. Nothing to fix today, and no clean lever to
fix it with while drizzle-kit owns the pool, but do not count that parameter as
a protection that is in force.

The application's own database client is unaffected either way. It imports
`drizzle-orm/neon-http` directly in `app/lib/db/client.ts` and never consults
what else is installed.

## Pinned Dependencies

Direct `dependencies` and `devDependencies` should prefer exact versions with
no `^` or `~` range. Runtime packages with direct access to secrets or database
credentials must stay exact-pinned:

- `@neondatabase/serverless` — database connection
- `@clerk/react-router` — authentication tokens
- `drizzle-orm` / `drizzle-kit` — database schema and migrations
- `pg` — the driver drizzle-kit migrates through, production included

Update pinned packages only after verifying the changelog and waiting the
applicable 7-day or 14-day gate.

## Emergency Known-Good Rollback

If a newly adopted dependency version is later flagged as compromised or
regressed, roll back to the most recent known-good version in a reviewed merge
request. Keep `pnpm-lock.yaml` committed and verify with
`pnpm install --frozen-lockfile`.

## Install-Time Script Policy

- Lifecycle scripts are controlled by pnpm 11 build approvals, not by a global
  `ignore-scripts=true` setting.
- `pnpm config list` must show `strictDepBuilds: true`; packages that are not
  explicitly approved or denied in `pnpm-workspace.yaml` under `allowBuilds`
  fail install instead of running silently.
- Packages marked `true` under `allowBuilds` are approved to run build scripts.
  Packages marked `false` are intentionally denied. Adding or changing an entry
  requires a code review justification.
- Do not add `ignore-scripts=true` unless the team deliberately changes this
  enforcement model and verifies that approved build dependencies such as
  `esbuild`, `husky`, and `@sentry/cli` still work.
