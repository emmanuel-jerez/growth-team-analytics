/**
 * Applies the committed seed to the database named by `DATABASE_URL`, twice,
 * and fails if the schema will not take it or if the second run is not a
 * no-op. The `migration-validation` CI job runs this against its throwaway
 * Postgres container, between applying the migrations and the drift check.
 *
 * `pnpm db:seed` cannot do this job. It goes through the application's Neon
 * client (`app/lib/db/client.ts`), which speaks Neon's SQL-over-HTTP protocol
 * and rewrites any host it is given into a Neon API address, so it cannot
 * reach a plain Postgres server at all. This connects with `pg` instead — the
 * driver drizzle-kit already migrates through — and hands that client to
 * `seedDatabase`, so the statements under test are the committed ones and only
 * the transport differs. Nothing here names `pg` in an import, but
 * `drizzle-orm/node-postgres` does, which makes this the first file in the
 * repository that cannot run without it; see docs/dependency-policy.md before
 * changing either.
 *
 * Seeding twice is not a duplicate of seeding once. The first run answers
 * whether a freshly migrated schema accepts the seed data. The second answers
 * the question production actually asks: `runProductionDatabaseDeploy` seeds
 * on every build, and every build after the first seeds a database that is
 * already seeded. An insert added without `onConflictDoNothing` is the mistake
 * that shape invites, and it is invisible to a first run into empty tables and
 * a duplicate-key error on the second — verified by removing that clause and
 * watching this go red only on the second pass.
 *
 * The row counts either side of that second run are the weaker half, and are
 * deliberately kept anyway. Every table the seed writes today has a natural
 * primary key or a unique constraint covering the values it supplies, so a
 * re-seed can only conflict or throw, never duplicate — that comparison cannot
 * fail as the schema stands. It starts earning its place the day a seeded
 * table arrives with a generated key and no unique index behind it, where the
 * duplicate is silent and production grows a copy of the seed on every deploy.
 */

import { count, is } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { PgTable } from "drizzle-orm/pg-core";
import { stderr, stdout } from "node:process";

import type { AnyDriverDatabase } from "../app/lib/db/client";
import * as schema from "../app/lib/db/schema";
import { seedDatabase } from "../app/lib/db/seed";
import { assertProdSafety } from "../app/lib/ingest/prod-safety.server";

type TableCounts = ReadonlyMap<string, number>;

function readDatabaseUrl(): string {
  const databaseUrl = process.env["DATABASE_URL"];
  if (databaseUrl === undefined || databaseUrl.trim() === "") {
    throw new Error(
      "DATABASE_URL is required. Point it at a disposable database that has just been migrated from empty; this script writes to it.",
    );
  }
  return databaseUrl;
}

/**
 * Every table in the schema, not the eight the seed writes today. A list of
 * seeded tables would have to be maintained alongside the seed and would go
 * quietly stale the first time someone added a lookup table, which is the
 * change this check exists to cover.
 */
function schemaTables(): ReadonlyMap<string, PgTable> {
  const tables = new Map<string, PgTable>();
  for (const [exportName, value] of Object.entries(schema)) {
    if (is(value, PgTable)) {
      tables.set(exportName, value);
    }
  }
  if (tables.size === 0) {
    throw new Error(
      "Found no tables in app/lib/db/schema.ts, so every count below would agree for the wrong reason.",
    );
  }
  return tables;
}

/** Postgres's SQLSTATE for "relation does not exist". */
const UNDEFINED_TABLE = "42P01";

function readStringProperty(value: unknown, key: string): string | undefined {
  if (typeof value !== "object" || value === null || !(key in value)) {
    return undefined;
  }
  const property: unknown = Reflect.get(value, key);
  return typeof property === "string" ? property : undefined;
}

/**
 * Drizzle reports a rejected statement as `Failed query: <sql>` and nothing
 * else; the database's own explanation — the constraint that rejected it, the
 * failing row, the SQLSTATE — hangs off `cause`. In CI that explanation is the
 * only part worth reading, and a job that prints the statement without it
 * leaves the engineer to reproduce the failure locally to learn what Postgres
 * actually objected to. Walk the chain and print all of it.
 */
function describeError(error: unknown): string {
  const parts: string[] = [];
  // Two sets, two different repetitions. `visited` stops a cause chain that
  // loops back on itself; `described` drops the duplicate drizzle leaves
  // behind, which wraps the driver error and then appears again *underneath*
  // it, so a naive walk prints the same `Failed query:` line twice and buries
  // the one line that explains anything between two copies of the one that
  // does not.
  const visited = new Set<unknown>();
  const described = new Set<string>();
  let current: unknown = error;
  while (current !== undefined && current !== null && !visited.has(current)) {
    visited.add(current);
    if (!(current instanceof Error)) {
      parts.push(String(current));
      break;
    }
    const code = readStringProperty(current, "code");
    const detail = readStringProperty(current, "detail");
    const line = [
      current.message,
      code === undefined ? "" : ` [${code}]`,
      detail === undefined ? "" : `\n  ${detail}`,
    ].join("");
    if (!described.has(line)) {
      described.add(line);
      parts.push(line);
    }
    current = current.cause;
  }
  return parts.join("\n  caused by: ");
}

function hasSqlState(error: unknown, sqlState: string): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current !== undefined && current !== null && !seen.has(current)) {
    seen.add(current);
    if (readStringProperty(current, "code") === sqlState) {
      return true;
    }
    current = current instanceof Error ? current.cause : undefined;
  }
  return false;
}

/**
 * Names the pass in the failure. Drizzle reports a rejected insert as the SQL
 * it sent, which reads identically whichever run produced it, and the two mean
 * different things: the first says the seed and the schema disagree, the
 * second says re-seeding is not the no-op every production build after the
 * first one performs.
 *
 * This only interprets; it does not format. The driver's own explanation stays
 * on `cause` for `describeError` to unwrap once, at the point of reporting.
 * Doing both here printed the whole chain inside this message and then again
 * beneath it.
 */
async function runSeedPass(
  database: AnyDriverDatabase,
  pass: "first" | "second",
): Promise<void> {
  try {
    await seedDatabase(database);
  } catch (error: unknown) {
    const consequence =
      pass === "first"
        ? "the committed seed does not apply to a database the committed migrations just built"
        : "the seed is not idempotent, so every production deploy after the next one would fail here";
    throw new Error(`The ${pass} seed run failed: ${consequence}.`, {
      cause: error,
    });
  }
}

/**
 * Counting every table also answers a question the drift check at the end of
 * the job used to answer first: a table added to `app/lib/db/schema.ts` whose
 * migration was never generated does not exist in the database the migrations
 * just built. Now that this step runs before that check, the same mistake
 * arrives here as `relation "x" does not exist`, so name it for what it is and
 * give the same instruction the drift check would have — otherwise moving the
 * seed earlier in the job would have made the commonest schema mistake harder
 * to read, not easier.
 */
async function countRows(
  database: AnyDriverDatabase,
  tables: ReadonlyMap<string, PgTable>,
): Promise<TableCounts> {
  const counts = new Map<string, number>();
  const missing: string[] = [];
  for (const [exportName, table] of tables) {
    try {
      const rows = await database.select({ value: count() }).from(table);
      counts.set(exportName, rows[0]?.value ?? 0);
    } catch (error: unknown) {
      if (!hasSqlState(error, UNDEFINED_TABLE)) {
        throw error;
      }
      missing.push(exportName);
    }
  }
  if (missing.length > 0) {
    throw new Error(
      `The committed migrations did not create every table app/lib/db/schema.ts declares, so a schema edit is missing its migration: ${missing.join(", ")}. Run 'pnpm db:generate' locally and commit the result.`,
    );
  }
  return counts;
}

function totalRows(counts: TableCounts): number {
  return [...counts.values()].reduce((sum, value) => sum + value, 0);
}

function describeNonEmpty(counts: TableCounts): string {
  return [...counts]
    .filter(([, value]) => value > 0)
    .map(([name, value]) => `${name}=${value}`)
    .join(", ");
}

function findDifferences(before: TableCounts, after: TableCounts): string[] {
  const differences: string[] = [];
  for (const [name, first] of before) {
    const second = after.get(name) ?? 0;
    if (first !== second) {
      differences.push(
        `${name}: ${first} row(s) after one seed, ${second} after two`,
      );
    }
  }
  return differences;
}

async function main(): Promise<void> {
  const databaseUrl = readDatabaseUrl();

  // The target is fixed rather than read from `INGEST_TARGET`, because there is
  // no answer this script would accept other than a database it may write to
  // freely. Paired with a production host, `assertProdSafety` refuses on the
  // host/target mismatch, which is the outcome wanted here: the seed a
  // production deploy runs is gated by `pnpm db:seed:prod` and its typed
  // confirmation, never by a validation script.
  const today: string = new Date().toISOString().slice(0, 10);
  await assertProdSafety({
    databaseUrl,
    target: "dev",
    unattended: false,
    window: { since: today, until: today },
    isTty: false,
    prompt: () =>
      Promise.reject(
        new Error("validate-seed never prompts; it does not write production."),
      ),
    prodCommand: null,
    logPrefix: "validate-seed",
  });

  const tables = schemaTables();
  const database: AnyDriverDatabase & {
    $client: { end: () => Promise<void> };
  } = drizzle(databaseUrl, { schema });

  try {
    const initial = await countRows(database, tables);
    if (totalRows(initial) > 0) {
      throw new Error(
        `Expected an empty database that had just been migrated, but found rows already present (${describeNonEmpty(initial)}). Run this against a database created for it, not one carrying data.`,
      );
    }

    await runSeedPass(database, "first");
    const afterFirst = await countRows(database, tables);
    if (totalRows(afterFirst) === 0) {
      throw new Error(
        "The seed inserted no rows at all, so a second run agreeing with the first would prove nothing.",
      );
    }

    await runSeedPass(database, "second");
    const afterSecond = await countRows(database, tables);
    const differences = findDifferences(afterFirst, afterSecond);
    if (differences.length > 0) {
      throw new Error(
        `Seeding twice did not leave the database as seeding once did, so the seed is not idempotent and the production deploy would grow rows on every build:\n  ${differences.join("\n  ")}`,
      );
    }

    stdout.write(
      `The committed seed applies to a freshly migrated schema and re-applies as a no-op: ${totalRows(afterFirst)} rows across ${tables.size} tables checked (${describeNonEmpty(afterFirst)}).\n`,
    );
  } finally {
    await database.$client.end();
  }
}

main().catch((error: unknown) => {
  stderr.write(`validate-seed: ${describeError(error)}\n`);
  process.exitCode = 1;
});
