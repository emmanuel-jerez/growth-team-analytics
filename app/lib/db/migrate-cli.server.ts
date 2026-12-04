/**
 * Entry point for `pnpm db:migrate`.
 *
 * That script called `drizzle-kit migrate` directly until the
 * `migration-validation` pipeline job needed to be able to say which driver it
 * had run on. drizzle-kit picks one from what is installed rather than from
 * anything this repository configures — `pg`, then `postgres`, then
 * `@vercel/postgres`, then `@neondatabase/serverless` — so the transport is a
 * property of the lockfile, and a lockfile change moves it silently.
 *
 * Nothing in that job asserted the driver; two accidents stood in for one. It
 * applies the migrations to a plain Postgres service container, which the
 * current fallback cannot reach, and its readiness probe imports `pg` itself,
 * so a missing `pg` fails the job before the migrate step runs. Neither
 * reports which driver drizzle-kit chose, and both hold only for the current
 * dependencies: drizzle-kit can only choose a driver it can import, so
 * reordering its checks lands on the WebSocket fallback today. Install
 * `postgres` (postgres.js) for any reason — next in drizzle-kit's order, and
 * it speaks the ordinary wire protocol — and a release that checked it before
 * `pg`, or a probe rewritten around another client, would leave the job green
 * while migrations ran on it, with Vercel's production build as the first
 * place it showed.
 *
 * `migrateDatabase` is the same wrapper the two production paths use: it reads
 * drizzle-kit's own announcement back off stdout and refuses to go on unless
 * it names the expected driver. Routing this script through it makes that
 * assertion the pipeline's own rather than inherited, covers every local
 * migration too, and keeps the expected driver in one place instead of a
 * second copy in `.gitlab-ci.yml`.
 *
 * The migration runs on import, as in `migrate-prod.server.ts`: this file is
 * the command rather than a module with a command attached, and nothing
 * imports either of them.
 *
 * See `drizzle-kit-migrate.server.ts` for how the announcement is read, and
 * docs/dependency-policy.md § "`pg` is load-bearing" for what the driver
 * choice costs.
 */

import { migrateDatabase } from "./drizzle-kit-migrate.server";

void migrateDatabase().catch((error: unknown) => {
  const message: string =
    error instanceof Error ? error.message : String(error);
  console.error(`[db-migrate] ${message}`);
  process.exit(1);
});
