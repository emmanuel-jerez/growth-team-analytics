/**
 * Pure comparison behind `scripts/check-migrated-schema.ts`. Both catalogs
 * arrive as arguments — nothing here connects to a database — so the diff and
 * the failure message it produces are unit-testable
 * (`scripts/migrated-schema-comparison.test.ts`).
 *
 * See `scripts/migrated-schema-catalog.ts` for what a catalog contains and
 * what it deliberately leaves out.
 */

import {
  CATALOG_DIMENSIONS,
  CATALOG_DIMENSION_LABELS,
  type CatalogDimension,
  type SchemaCatalog,
} from "./migrated-schema-catalog";

/**
 * One object that the two databases disagree about. `null` means the object
 * is not there at all on that side, which reads better in the report than an
 * empty definition would.
 */
export type CatalogDifference = {
  readonly dimension: CatalogDimension;
  readonly subject: string;
  readonly migrated: string | null;
  readonly reference: string | null;
};

/** How many differences the report prints before summarising the rest. */
export const REPORTED_DIFFERENCE_LIMIT = 25;

const ABSENT = "(not present)";

function indexBySubject(
  entries: readonly { subject: string; definition: string }[],
  dimension: CatalogDimension,
): ReadonlyMap<string, string> {
  const bySubject = new Map<string, string>();
  for (const entry of entries) {
    if (bySubject.has(entry.subject)) {
      // Every query groups or keys by something Postgres enforces unique
      // within a schema, so a repeat means the query changed shape rather
      // than the database being interesting. Fail loudly instead of letting
      // one row quietly win.
      throw new Error(
        `Catalog dimension ${dimension} listed "${entry.subject}" twice.`,
      );
    }
    bySubject.set(entry.subject, entry.definition);
  }
  return bySubject;
}

/**
 * Every object present on either side, in catalog order within each
 * dimension, that the two databases describe differently.
 */
export function compareSchemaCatalogs(
  migrated: SchemaCatalog,
  reference: SchemaCatalog,
): CatalogDifference[] {
  const differences: CatalogDifference[] = [];

  for (const dimension of CATALOG_DIMENSIONS) {
    const migratedEntries = indexBySubject(migrated[dimension], dimension);
    const referenceEntries = indexBySubject(reference[dimension], dimension);
    const subjects = [
      ...new Set([...migratedEntries.keys(), ...referenceEntries.keys()]),
    ].sort();

    for (const subject of subjects) {
      const migratedDefinition = migratedEntries.get(subject) ?? null;
      const referenceDefinition = referenceEntries.get(subject) ?? null;
      if (migratedDefinition !== referenceDefinition) {
        differences.push({
          dimension,
          subject,
          migrated: migratedDefinition,
          reference: referenceDefinition,
        });
      }
    }
  }

  return differences;
}

function formatDifference(difference: CatalogDifference): string {
  const label = CATALOG_DIMENSION_LABELS[difference.dimension];
  const migrated = difference.migrated ?? ABSENT;
  const reference = difference.reference ?? ABSENT;
  return [
    `  ${label} ${difference.subject}`,
    `    migrations build:  ${indentContinuation(migrated)}`,
    `    schema.ts implies: ${indentContinuation(reference)}`,
  ].join("\n");
}

/**
 * View bodies and long check expressions are multi-line. Continuation lines
 * are indented to the value column so a difference stays one visual block in
 * a CI log.
 */
function indentContinuation(definition: string): string {
  return definition.split("\n").join("\n      ");
}

/** An object present on both sides under two different names. */
export type RenamedObject = {
  readonly dimension: CatalogDimension;
  readonly migratedSubject: string;
  readonly referenceSubject: string;
};

/**
 * The dimensions a stranded name can appear in, and the only ones this
 * heuristic may pair.
 *
 * `ALTER TABLE ... RENAME TO` and `RENAME COLUMN` rename the relation and the
 * column themselves, so a rename never leaves a `relations`, `columns`,
 * `views`, or `enums` entry behind under an old name — a difference in one of
 * those is a real difference. Those definitions are also the least
 * distinguishing (`table`; `text NOT NULL`), so pairing on them would match
 * unrelated objects almost unconditionally and attach a rename explanation to
 * an ordinary hand-edit, which is the exact scenario this job exists to
 * report. Constraints and indexes are the whole of the true positive.
 *
 * The one thing this gives up: a rename also strands the sequence behind a
 * `serial` column, which lives in `relations`. Nothing in this repository uses
 * `serial`, and the guidance below names no sequence remedy, so that case is
 * conceded deliberately rather than by omission.
 */
const RENAMEABLE_DIMENSIONS: ReadonlySet<CatalogDimension> = new Set([
  "constraints",
  "indexes",
]);

/**
 * Separator for the masked-out name. Any character does; it is written as an
 * escape because a literal NUL here once turned this file binary to git and
 * cost it its diff.
 */
const MASK = "\u0000";

/** The table an entry belongs to: `products.products_pkey` -> `products`. */
function ownerOf(subject: string): string {
  return subject.slice(0, subject.lastIndexOf("."));
}

/**
 * An object's own name as it appears inside its definition, masked out.
 * `pg_get_indexdef` embeds the index name; `pg_get_constraintdef` does not.
 * Masking makes the two comparable without special-casing either.
 */
function definitionWithoutOwnName(entry: CatalogDifference): string {
  const definition = entry.migrated ?? entry.reference ?? "";
  const ownName = entry.subject.slice(entry.subject.lastIndexOf(".") + 1);
  return ownName === "" ? definition : definition.split(ownName).join(MASK);
}

/**
 * Differences that are one object under two names rather than two objects.
 *
 * This is the one false positive the comparison cannot design away, and it
 * lands on a correctly generated migration: Postgres leaves a table's
 * constraint and index names alone when `ALTER TABLE ... RENAME TO` or
 * `RENAME COLUMN` runs, and drizzle-kit emits no statement that renames them
 * either — it has `RENAME TO` and `RENAME COLUMN` and nothing else. So a
 * generated rename leaves the migrated database calling a constraint
 * `old_table_pkey` while a build from the schema calls it `new_table_pkey`,
 * with byte-identical definitions underneath.
 *
 * That is still a real difference worth failing on — a later migration that
 * drops the constraint by name, and this repository's own habit of asserting
 * on constraint names in database tests, both depend on the name. But the
 * remedy is a rename statement, not a hunt for a hand-edit, so the report has
 * to say which one it is looking at.
 *
 * It is a heuristic, and deliberately a conservative one: it pairs only within
 * a dimension where a stranded name is possible at all, and only when both
 * entries belong to the same table. Missing a rename costs the reader one
 * confusing paragraph; claiming a rename that did not happen sends them
 * hunting for a migration that does not exist, which is worse.
 */
export function findRenamedObjects(
  differences: readonly CatalogDifference[],
): RenamedObject[] {
  const renamed: RenamedObject[] = [];
  const claimed = new Set<CatalogDifference>();

  for (const migratedOnly of differences) {
    if (
      migratedOnly.reference !== null ||
      claimed.has(migratedOnly) ||
      !RENAMEABLE_DIMENSIONS.has(migratedOnly.dimension)
    ) {
      continue;
    }
    const signature = definitionWithoutOwnName(migratedOnly);
    const owner = ownerOf(migratedOnly.subject);
    const match = differences.find(
      (candidate) =>
        candidate.migrated === null &&
        !claimed.has(candidate) &&
        candidate.dimension === migratedOnly.dimension &&
        ownerOf(candidate.subject) === owner &&
        definitionWithoutOwnName(candidate) === signature,
    );
    if (match !== undefined) {
      claimed.add(migratedOnly);
      claimed.add(match);
      renamed.push({
        dimension: migratedOnly.dimension,
        migratedSubject: migratedOnly.subject,
        referenceSubject: match.subject,
      });
    }
  }

  return renamed;
}

function formatRenameGuidance(renamed: readonly RenamedObject[]): string[] {
  if (renamed.length === 0) {
    return [];
  }
  return [
    "",
    `${renamed.length === 1 ? "One of these is" : `${renamed.length} of these are`} the same object under two names:`,
    "",
    ...renamed.map(
      (rename) =>
        `  ${CATALOG_DIMENSION_LABELS[rename.dimension]} ${rename.migratedSubject} -> ${rename.referenceSubject}`,
    ),
    "",
    "That is what a correctly generated rename looks like, not a hand-edit.",
    "Postgres keeps a table's constraint and index names when `ALTER TABLE ...",
    "RENAME TO` or `RENAME COLUMN` runs, and drizzle-kit generates no statement",
    "that renames them. Add an explicit `ALTER TABLE ... RENAME CONSTRAINT` or",
    "`ALTER INDEX ... RENAME TO` to the migration that did the rename, so the",
    "database it builds carries the names the schema implies.",
  ];
}

/**
 * The failure message. It names every object that differs and both
 * definitions, separates the renames from the rest because their remedy is
 * different, then says why the check that runs just before it stayed silent —
 * without that sentence the two checks look redundant and this one looks like
 * a flake.
 */
export function formatCatalogDifferenceReport(
  differences: readonly CatalogDifference[],
): string {
  const shown = differences.slice(0, REPORTED_DIFFERENCE_LIMIT);
  const remaining = differences.length - shown.length;

  const lines = [
    "The database the committed migrations build does not match app/lib/db/schema.ts.",
    "",
    shown.map(formatDifference).join("\n\n"),
    "",
    `${differences.length} ${differences.length === 1 ? "difference" : "differences"}${
      remaining > 0 ? `, ${remaining} not shown` : ""
    }.`,
    ...formatRenameGuidance(findRenamedObjects(differences)),
    "",
    "Regenerating did not catch this: `pnpm db:generate` diffs schema.ts against",
    "the snapshots in app/lib/db/migrations/meta, and a migration SQL file edited",
    "by hand after it was generated leaves its snapshot agreeing with schema.ts",
    "while the database it builds does not.",
    "",
    "Find the migration in app/lib/db/migrations that owns each object above and",
    "check its SQL against what generation would have written. If schema.ts is the",
    "side that is wrong, change it and run `pnpm db:generate`.",
  ];

  return lines.join("\n");
}
