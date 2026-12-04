import { spawn } from "node:child_process";

import { migrateDatabase } from "../app/lib/db/drizzle-kit-migrate.server";
import { sweepDbTestLeftovers } from "./db-test-sweep";

const databaseUrl = process.env["DATABASE_URL"];

if (databaseUrl === undefined || databaseUrl.trim() === "") {
  console.error(
    "DATABASE_URL is required for pnpm test:db. Use a disposable Neon test database; migrations and database tests may mutate it.",
  );
  process.exit(1);
}

/**
 * Extra arguments are forwarded verbatim to vitest, so subset entry points
 * (`test:db:agent-tools`, `test:db:attribution-products-csv-import`) select
 * their files through this script instead of calling vitest directly. Every
 * db entry point must go through here: skipping the sweep leaves an aborted
 * run's reserved-range rows in place for the next run to trip over.
 * `scripts/check-db-test-entry-points.ts` fails `pnpm build` when another
 * script or hook points vitest at the db config instead.
 */
const vitestArgs = process.argv.slice(2);

async function run(command: string, args: string[]): Promise<void> {
  const exitCode = await new Promise<number | null>((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: "inherit",
    });

    child.on("error", reject);
    child.on("close", resolve);
  });

  if (exitCode !== 0) {
    console.error(`${command} ${args.join(" ")} failed`);
    process.exit(exitCode ?? 1);
  }
}

/**
 * The migrate step goes through `migrateDatabase` rather than spawning
 * `drizzle-kit migrate` itself, for the same reason the production paths do:
 * drizzle-kit picks its database driver from what is installed rather than from
 * anything this repository configures, so the transport is a property of the
 * lockfile and a lockfile change moves it silently. `migrateDatabase` reads the
 * driver back off drizzle-kit's own announcement and refuses to go on unless it
 * is the expected one. See `app/lib/db/drizzle-kit-migrate.server.ts` and
 * docs/dependency-policy.md § "`pg` is load-bearing and has no importer".
 *
 * This runner migrates the development database, so the refusal costs a db-test
 * run rather than a production deploy — but it is also the run a developer
 * makes most often, and the development database is Neon, which the fallback
 * driver reaches perfectly well. Without the assertion a swapped transport
 * migrates here and the suite goes green, saying nothing at all.
 */
try {
  await migrateDatabase();
} catch (error: unknown) {
  const message: string =
    error instanceof Error ? error.message : String(error);
  console.error(`[test:db] ${message}`);
  process.exit(1);
}

await sweepDbTestLeftovers(databaseUrl);
await run("pnpm", [
  "exec",
  "vitest",
  "run",
  "--config",
  "vitest.db.config.ts",
  ...vitestArgs,
]);
