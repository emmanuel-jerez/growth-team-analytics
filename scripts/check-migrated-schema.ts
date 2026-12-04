/**
 * Asserts that the database the committed migrations build is the database
 * `app/lib/db/schema.ts` describes. Runs in the `migration-validation` CI job
 * against the throwaway Postgres container, after `pnpm db:migrate` has
 * applied every migration to it.
 *
 * ## Why this is not what `pnpm db:generate` already checks
 *
 * The regeneration step before this one diffs `app/lib/db/schema.ts` against
 * the snapshots in `app/lib/db/migrations/meta`. It catches a schema edit
 * whose migration was never generated. It cannot catch the opposite: a
 * migration SQL file edited by hand after generation. That edit changes what
 * the migrations build without touching the snapshot, so the snapshot and the
 * schema go on agreeing while the database drifts away from both. At least
 * one migration here carries a hand-written name
 * (`0026_meta_url_exception_override_product.sql`), so the file being edited
 * by hand is not a hypothetical.
 *
 * ## How the comparison avoids formatting noise
 *
 * Not by introspecting the migrated database and comparing that to the
 * schema: `drizzle-kit pull` round-trips lossily, and diffing its output
 * against `app/lib/db/schema.ts` reports ~350 statements on a repository
 * where nothing is wrong — every check constraint re-added, every index
 * recreated, every index operator class mislabelled. A check that red is a
 * check that gets switched off.
 *
 * Instead this builds a second database from `app/lib/db/schema.ts` directly
 * and compares the two *databases*, reading both through the same
 * `pg_catalog` queries (`scripts/migrated-schema-catalog.ts`). Every
 * definition is rendered by Postgres, so the lossiness that would otherwise
 * be noise is applied identically to both sides and cancels. On this
 * repository the comparison finds nothing, which is what makes it worth
 * failing on.
 *
 * ## What it does to the server it connects to
 *
 * It creates, populates and drops one database beside the one named in
 * `DATABASE_URL`, suffixed `_schema_reference`. That is destructive enough to
 * refuse a production host outright; `scripts/migrated-schema-targets.ts` owns
 * that refusal and the rest of the connection-string arithmetic.
 */

import { generateDrizzleJson, generateMigration } from "drizzle-kit/api";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";

import * as schema from "../app/lib/db/schema";
import { getServerEnv } from "../app/lib/env/env.server";
import {
  readSchemaCatalog,
  type CatalogQueryRunner,
} from "./migrated-schema-catalog";
import {
  compareSchemaCatalogs,
  formatCatalogDifferenceReport,
} from "./migrated-schema-comparison";
import {
  resolveComparisonTargets,
  type ComparisonTargets,
} from "./migrated-schema-targets";

function quoteIdentifier(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

type Database = ReturnType<typeof drizzle>;

/**
 * `drizzle-orm/node-postgres` rather than `pg` directly: it reaches the same
 * driver — see docs/dependency-policy.md — without this repository growing a
 * second way to describe a Postgres connection. The pool is always closed,
 * because a connection left open to the reference database would block the
 * `DROP DATABASE` that follows.
 */
async function withClient<T>(
  url: string,
  run: (db: Database) => Promise<T>,
): Promise<T> {
  const db = drizzle(url);
  try {
    return await run(db);
  } finally {
    await db.$client.end();
  }
}

/**
 * The driver's result type reaches us through a `pg` type this repository
 * cannot see, so the shape is checked rather than asserted.
 */
function readRows(result: unknown): readonly unknown[] {
  if (typeof result !== "object" || result === null || !("rows" in result)) {
    throw new Error("A catalog query returned no result rows.");
  }
  const { rows } = result;
  if (!Array.isArray(rows)) {
    throw new Error("A catalog query returned a non-array result.");
  }
  return rows;
}

function queryRunner(db: Database): CatalogQueryRunner {
  return async (statement: string) =>
    readRows(await db.execute(sql.raw(statement)));
}

/**
 * Rebuilds the reference database from scratch. `generateMigration` against
 * an empty snapshot is the same generator that writes the committed
 * migrations, so this is the DDL `pnpm db:generate` would produce for
 * `app/lib/db/schema.ts` if no migration existed yet — "what the schema
 * implies", in executable form rather than in prose.
 */
async function buildReferenceDatabase(
  targets: ComparisonTargets,
): Promise<void> {
  const schemaExports: Record<string, unknown> = { ...schema };
  const statements = await generateMigration(
    generateDrizzleJson({}),
    generateDrizzleJson(schemaExports),
  );
  if (statements.length === 0) {
    throw new Error(
      "app/lib/db/schema.ts generated no DDL, so there is nothing to compare against.",
    );
  }

  await withClient(targets.maintenanceUrl, async (db) => {
    const quoted = quoteIdentifier(targets.referenceName);
    await db.execute(sql.raw(`DROP DATABASE IF EXISTS ${quoted}`));
    await db.execute(sql.raw(`CREATE DATABASE ${quoted}`));
  });

  await withClient(targets.referenceUrl, async (db) => {
    for (const statement of statements) {
      try {
        await db.execute(sql.raw(statement));
      } catch (error: unknown) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new Error(
          `app/lib/db/schema.ts does not build: ${detail}\nStatement: ${statement}`,
          { cause: error },
        );
      }
    }
  });
}

async function dropReferenceDatabase(
  targets: ComparisonTargets,
): Promise<void> {
  await withClient(targets.maintenanceUrl, async (db) => {
    await db.execute(
      sql.raw(
        `DROP DATABASE IF EXISTS ${quoteIdentifier(targets.referenceName)}`,
      ),
    );
  });
}

async function main(): Promise<void> {
  const targets = resolveComparisonTargets(getServerEnv().DATABASE_URL);

  try {
    await buildReferenceDatabase(targets);

    const migratedCatalog = await withClient(targets.migratedUrl, (db) =>
      readSchemaCatalog(queryRunner(db)),
    );
    const referenceCatalog = await withClient(targets.referenceUrl, (db) =>
      readSchemaCatalog(queryRunner(db)),
    );

    const differences = compareSchemaCatalogs(
      migratedCatalog,
      referenceCatalog,
    );
    if (differences.length > 0) {
      process.stderr.write(`${formatCatalogDifferenceReport(differences)}\n`);
      process.exitCode = 1;
      return;
    }

    process.stdout.write(
      `The committed migrations build the schema in app/lib/db/schema.ts: ${migratedCatalog.relations.length} relations, ${migratedCatalog.columns.length} columns, ${migratedCatalog.constraints.length} constraints, ${migratedCatalog.indexes.length} indexes compared.\n`,
    );
  } finally {
    // Always, including after a difference: the next run rebuilds it in
    // seconds, and a half-built database left behind would be the first
    // thing to confuse the next one.
    await dropReferenceDatabase(targets);
  }
}

main().catch((error: unknown) => {
  process.stderr.write(
    `migrated-schema: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
});
