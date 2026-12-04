/**
 * Canonical description of a Postgres database's `public` schema, read from
 * `pg_catalog`. Two databases built from the same DDL produce byte-identical
 * catalogs here, which is the whole point: `scripts/check-migrated-schema.ts`
 * reads one from the database the committed migrations build and one from a
 * database built directly from `app/lib/db/schema.ts`, and any difference is
 * a real difference rather than formatting.
 *
 * Every definition string comes from a `pg_get_*def` function or
 * `format_type`, so Postgres itself does the normalising. That is what keeps
 * this comparison off the false-positive treadmill an introspection
 * round-trip lands on: `a IN ('x','y')` and `a = ANY (ARRAY['x','y'])` are
 * stored as one parse tree and render as one string, and so are `now()` and
 * `CURRENT_TIMESTAMP`. Nothing here re-renders SQL from a parsed
 * intermediate, and nothing compares the text of a migration file.
 *
 * ## What is compared, and what is not
 *
 * Compared: the relation inventory (tables, views, materialised views,
 * sequences), and for each — columns, constraints, non-constraint indexes,
 * view bodies, and enum types with their label order.
 *
 * Not compared, deliberately:
 *
 * - **Column order.** A migrated database appends columns as `ALTER TABLE ADD
 *   COLUMN` runs; a database built from the schema in one pass declares them
 *   in source order. The two disagree on almost every table that ever gained
 *   a column, and the disagreement means nothing. Columns are keyed by name
 *   and ordered by name below, so ordinal position never reaches the diff.
 * - **Functions, triggers, extensions, policies, grants, ownership,
 *   comments, storage parameters.** `app/lib/db/schema.ts` cannot express
 *   any of them and no committed migration creates one — every statement in
 *   `app/lib/db/migrations` is a `CREATE TABLE`, `CREATE INDEX`, `CREATE
 *   VIEW`, `ALTER TABLE`, or a data statement. Comparing them would compare
 *   two empty sets. A migration that starts creating one would still be
 *   noticed indirectly where it matters most: the relation inventory covers
 *   anything that occupies a relation name, including the sequence behind a
 *   hand-written `serial`.
 * - **Row data.** Some migrations backfill; the reference database has no
 *   rows at all. Only the shape is in scope.
 *
 * One difference is compared and *is* reported even though no hand-edit
 * caused it: after a generated `ALTER TABLE ... RENAME TO` or `RENAME COLUMN`,
 * the migrated database still calls that table's constraints and indexes by
 * their pre-rename names, because Postgres does not rename them and
 * drizzle-kit generates no statement that does. Names are load-bearing here —
 * a later migration drops a constraint by name, and this repository's
 * database tests assert on them — so they stay in the comparison, and
 * `findRenamedObjects` in `scripts/migrated-schema-comparison.ts` makes the
 * failure say which case it is and how to settle it.
 *
 * The `drizzle` schema, where `drizzle-kit migrate` records what it has
 * applied, is excluded by every query's `nspname = 'public'` filter — it
 * exists only on the migrated side and says nothing about schema agreement.
 */

/** One catalog fact: what it describes, and what it looks like. */
export type CatalogEntry = {
  /** Stable identity, unique within its dimension. Used as the diff key. */
  readonly subject: string;
  /** Postgres's own canonical rendering of the object. */
  readonly definition: string;
};

/**
 * The dimensions a catalog is split into. Kept separate rather than merged
 * into one list so a failure can say "index" or "column" without parsing the
 * subject back apart.
 */
export const CATALOG_DIMENSIONS = [
  "relations",
  "columns",
  "constraints",
  "indexes",
  "views",
  "enums",
] as const;

export type CatalogDimension = (typeof CATALOG_DIMENSIONS)[number];

export type SchemaCatalog = {
  readonly [K in CatalogDimension]: readonly CatalogEntry[];
};

/** Singular noun for each dimension, for failure messages. */
export const CATALOG_DIMENSION_LABELS: Readonly<
  Record<CatalogDimension, string>
> = {
  relations: "relation",
  columns: "column",
  constraints: "constraint",
  indexes: "index",
  views: "view",
  enums: "enum type",
};

/**
 * Runs one query and returns its rows. The caller owns the connection, so
 * this module needs no driver and stays unit-testable against a fake runner
 * (`scripts/migrated-schema-catalog.test.ts`).
 */
export type CatalogQueryRunner = (sql: string) => Promise<readonly unknown[]>;

/**
 * Every query returns exactly `subject` and `definition`, sorted by subject,
 * so the catalog is byte-stable for a given database and the diff never has
 * to sort anything itself.
 */
const CATALOG_QUERIES: Readonly<Record<CatalogDimension, string>> = {
  // Relation inventory. `relkind` is spelled out rather than passed through
  // so a table that became a view reads as one in the failure message.
  relations: `
    SELECT c.relname AS subject,
           CASE c.relkind
             WHEN 'r' THEN 'table'
             WHEN 'p' THEN 'partitioned table'
             WHEN 'v' THEN 'view'
             WHEN 'm' THEN 'materialized view'
             WHEN 'S' THEN 'sequence'
             WHEN 'f' THEN 'foreign table'
             ELSE 'relkind ' || c.relkind::text
           END AS definition
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
    ORDER BY subject
  `,

  // Dropped columns keep a `pg_attribute` row forever, and a migrated
  // database has one wherever a migration dropped a column. They are
  // invisible to SQL, so `attisdropped` filters them out rather than
  // reporting a difference nobody can act on.
  columns: `
    SELECT c.relname || '.' || a.attname AS subject,
           format_type(a.atttypid, a.atttypmod)
             || COALESCE(' COLLATE ' || quote_ident(col.collname), '')
             || CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END
             || COALESCE(' DEFAULT ' || pg_get_expr(d.adbin, d.adrelid), '')
             || CASE WHEN a.attidentity::text <> ''
                     THEN ' IDENTITY[' || a.attidentity::text || ']' ELSE '' END
             || CASE WHEN a.attgenerated::text <> ''
                     THEN ' GENERATED[' || a.attgenerated::text || ']' ELSE '' END
             AS definition
    FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    LEFT JOIN pg_collation col
      ON col.oid = a.attcollation AND col.collname <> 'default'
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
      AND a.attnum > 0
      AND NOT a.attisdropped
    ORDER BY subject
  `,

  // Covers primary keys, unique constraints, foreign keys, and checks in one
  // pass, because `pg_get_constraintdef` renders all four canonically.
  constraints: `
    SELECT c.relname || '.' || con.conname AS subject,
           pg_get_constraintdef(con.oid) AS definition
    FROM pg_constraint con
    JOIN pg_class c ON c.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
    ORDER BY subject
  `,

  // Constraint-backed indexes are excluded: they are the same object as the
  // primary-key or unique constraint above, and reporting both would print
  // every such difference twice.
  indexes: `
    SELECT c.relname || '.' || i.relname AS subject,
           pg_get_indexdef(x.indexrelid) AS definition
    FROM pg_index x
    JOIN pg_class i ON i.oid = x.indexrelid
    JOIN pg_class c ON c.oid = x.indrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND NOT EXISTS (
        SELECT 1 FROM pg_constraint con WHERE con.conindid = x.indexrelid
      )
    ORDER BY subject
  `,

  // `pg_get_viewdef(oid, true)` pretty-prints from the stored parse tree, so
  // the whitespace a view was defined with never reaches the comparison.
  views: `
    SELECT c.relname AS subject,
           pg_get_viewdef(c.oid, true) AS definition
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('v', 'm')
    ORDER BY subject
  `,

  // Label order is part of an enum type's identity — it decides how the type
  // sorts — so it is compared in `enumsortorder`, not alphabetically.
  enums: `
    SELECT t.typname AS subject,
           string_agg(quote_literal(e.enumlabel), ', '
                      ORDER BY e.enumsortorder) AS definition
    FROM pg_type t
    JOIN pg_enum e ON e.enumtypid = t.oid
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public'
    GROUP BY t.typname
    ORDER BY subject
  `,
};

function toCatalogEntry(
  row: unknown,
  dimension: CatalogDimension,
): CatalogEntry {
  if (typeof row !== "object" || row === null) {
    throw new Error(`Catalog query for ${dimension} returned a non-row.`);
  }
  if (!("subject" in row) || !("definition" in row)) {
    throw new Error(
      `Catalog query for ${dimension} returned a row without subject/definition.`,
    );
  }
  const { subject, definition } = row;
  if (typeof subject !== "string" || typeof definition !== "string") {
    throw new Error(
      `Catalog query for ${dimension} returned a non-text subject or definition.`,
    );
  }
  return { subject, definition };
}

/**
 * Reads the whole catalog. Fails rather than returning an empty dimension
 * for `relations`: an empty relation list means the connection reached a
 * database nobody migrated, and an empty catalog compares equal to another
 * empty catalog — the one way this check could report agreement without
 * having looked at anything.
 */
export async function readSchemaCatalog(
  runQuery: CatalogQueryRunner,
): Promise<SchemaCatalog> {
  // Sequential rather than `Promise.all`: a `pg` Client serialises queries
  // anyway and warns when a second one is issued mid-flight.
  const catalog: Record<CatalogDimension, CatalogEntry[]> = {
    relations: [],
    columns: [],
    constraints: [],
    indexes: [],
    views: [],
    enums: [],
  };
  for (const dimension of CATALOG_DIMENSIONS) {
    const rows = await runQuery(CATALOG_QUERIES[dimension]);
    catalog[dimension] = rows.map((row) => toCatalogEntry(row, dimension));
  }

  if (catalog.relations.length === 0) {
    throw new Error(
      "The public schema holds no tables, views, or sequences. Nothing was compared.",
    );
  }
  return catalog;
}
