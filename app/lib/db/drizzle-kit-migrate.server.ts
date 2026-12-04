/**
 * Runs `drizzle-kit migrate` and asserts the driver it picked.
 *
 * drizzle-kit is a CLI binary that chooses its database driver from what
 * happens to be installed, preferring `pg` and otherwise falling back to
 * `@neondatabase/serverless`. Nothing in this repository imports `pg`, so a
 * dependency change that dropped it — or that added a driver drizzle-kit
 * prefers over it — would move every production migration onto a different
 * transport without touching a line of this code. Both entry points that carry
 * the production connection string spawn drizzle-kit through here so the
 * choice is asserted rather than inherited: the `pnpm db:deploy:prod` step
 * Vercel runs before a production build, and the interactive
 * `pnpm db:migrate:prod`. The database-test runner
 * (`scripts/run-db-tests.ts`) spawns through here too, against the development
 * database — a refusal there costs a db-test run rather than a deploy, and it
 * is the migration a developer runs most often after changing a dependency.
 *
 * drizzle-kit announces the driver on stdout before it opens a connection, so
 * a mismatch stops the run before any DDL is applied. Anything else — no
 * announcement at all on an otherwise successful run — fails closed too: an
 * unknown transport to production is not something to assume the best about.
 *
 * See docs/dependency-policy.md § "`pg` is load-bearing".
 */

import { spawn } from "node:child_process";

/**
 * The driver every migration in this repository is expected to run on. Changing
 * it is a deliberate transport change, not a rename: see the dependency-policy
 * section above for what `pg` currently gives us and what the fallback would
 * take away.
 */
export const EXPECTED_DRIZZLE_KIT_DRIVER = "pg";

/** drizzle-kit's own wording, e.g. `Using 'pg' driver for database querying`. */
const DRIVER_ANNOUNCEMENT = /Using '([^']+)' driver for database querying/;

export interface DrizzleKitMigration {
  /** Everything drizzle-kit writes to stdout, in order, decoded as UTF-8. */
  output: AsyncIterable<string>;
  /** Resolves with the exit code; rejects when the process could not run. */
  exitCode: Promise<number>;
  /** Stops the run. Only ever called before drizzle-kit has connected. */
  abort: () => void;
}

export interface DrizzleKitMigrateDependencies {
  start: () => DrizzleKitMigration;
  writeOutput: (chunk: string) => void;
}

/**
 * Reads the driver out of drizzle-kit's announcement, or `undefined` when the
 * output does not contain one.
 */
export function findAnnouncedDriver(output: string): string | undefined {
  const match = DRIVER_ANNOUNCEMENT.exec(output);
  return match?.[1];
}

export async function runDrizzleKitMigrate(
  dependencies: DrizzleKitMigrateDependencies,
  expectedDriver: string = EXPECTED_DRIZZLE_KIT_DRIVER,
): Promise<void> {
  const migration = dependencies.start();
  let announcement = "";
  let announcedDriver: string | undefined;

  async function readOutput(): Promise<void> {
    for await (const chunk of migration.output) {
      // Straight through first, so the deploy log reads exactly as it did when
      // drizzle-kit owned the terminal.
      dependencies.writeOutput(chunk);

      if (announcedDriver !== undefined) continue;

      // Accumulated rather than matched per chunk: the announcement can be
      // split across two reads.
      announcement += chunk;
      announcedDriver = findAnnouncedDriver(announcement);

      if (announcedDriver !== undefined && announcedDriver !== expectedDriver) {
        // drizzle-kit announces before it connects, so stopping here is the
        // difference between refusing the migration and reporting one that
        // already ran.
        migration.abort();
      }
    }
  }

  // Both settled together: `exitCode` can reject while stdout is still
  // draining, and an unhandled rejection would end the process before any of
  // the checks below could report why.
  const [, exitCode] = await Promise.all([readOutput(), migration.exitCode]);

  if (announcedDriver === undefined) {
    if (exitCode !== 0) {
      // Failed before it got as far as choosing a driver. Whatever drizzle-kit
      // printed is the real story; do not bury it under a driver complaint.
      throw new Error(`drizzle-kit migrate exited with status ${exitCode}.`);
    }
    throw new Error(
      `Refusing to trust the migration: drizzle-kit succeeded without announcing a database driver, so the transport it used is unknown. Expected "Using '${expectedDriver}' driver for database querying" on stdout.`,
    );
  }

  if (announcedDriver !== expectedDriver) {
    throw new Error(
      `Refusing to migrate: drizzle-kit selected the '${announcedDriver}' driver rather than '${expectedDriver}', so the run was stopped before it connected. drizzle-kit picks its driver from what is installed; check whether '${expectedDriver}' is still a dependency. See docs/dependency-policy.md.`,
    );
  }

  if (exitCode !== 0) {
    throw new Error(`drizzle-kit migrate exited with status ${exitCode}.`);
  }
}

export function spawnDrizzleKitMigrate(): DrizzleKitMigration {
  const child = spawn("pnpm", ["exec", "drizzle-kit", "migrate"], {
    // stdout is a pipe so the announcement can be read out of it; stderr and
    // stdin stay inherited, and every stdout chunk is written straight back to
    // this process, so nothing disappears from the deploy log.
    stdio: ["inherit", "pipe", "inherit"],
    env: process.env,
  });

  const output = child.stdout;
  if (output === null) {
    throw new Error("drizzle-kit migrate was spawned without a stdout pipe.");
  }
  output.setEncoding("utf8");

  return {
    output,
    exitCode: new Promise<number>(
      (resolve: (value: number) => void, reject: (reason: Error) => void) => {
        child.on("error", reject);
        child.on("exit", (code: number | null) => {
          resolve(code ?? 1);
        });
      },
    ),
    abort: (): void => {
      child.kill();
    },
  };
}

/** `runDrizzleKitMigrate` wired to a real drizzle-kit child process. */
export async function migrateDatabase(): Promise<void> {
  await runDrizzleKitMigrate({
    start: spawnDrizzleKitMigrate,
    writeOutput: (chunk: string): void => {
      process.stdout.write(chunk);
    },
  });
}
