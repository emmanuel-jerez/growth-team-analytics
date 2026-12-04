import { describe, expect, it } from "vitest";

import {
  CATALOG_DIMENSIONS,
  readSchemaCatalog,
  type CatalogQueryRunner,
} from "./migrated-schema-catalog";

/**
 * Answers every query with the same rows and records the SQL it was asked to
 * run, so the assertions below can check both what the module does with rows
 * and what it asks the database for.
 */
function fakeRunner(rowsByCall: readonly (readonly unknown[])[]): {
  run: CatalogQueryRunner;
  statements: string[];
} {
  const statements: string[] = [];
  const run: CatalogQueryRunner = (sql) => {
    statements.push(sql);
    return Promise.resolve(rowsByCall[statements.length - 1] ?? []);
  };
  return { run, statements };
}

const ONE_RELATION = [{ subject: "products", definition: "table" }];

describe("readSchemaCatalog", () => {
  it("reads every dimension and keeps the rows as entries", async () => {
    const { run } = fakeRunner([
      ONE_RELATION,
      [{ subject: "products.slug", definition: "text NOT NULL" }],
    ]);

    const catalog = await readSchemaCatalog(run);

    expect(catalog.relations).toEqual(ONE_RELATION);
    expect(catalog.columns).toEqual([
      { subject: "products.slug", definition: "text NOT NULL" },
    ]);
    expect(Object.keys(catalog).sort()).toEqual([...CATALOG_DIMENSIONS].sort());
  });

  it("refuses a database with an empty public schema instead of comparing nothing to nothing", async () => {
    const { run } = fakeRunner([]);

    await expect(readSchemaCatalog(run)).rejects.toThrow(
      /holds no tables, views, or sequences/,
    );
  });

  it.each([
    ["a non-row", ["products"]],
    ["a row missing definition", [{ subject: "products" }]],
    ["a non-text definition", [{ subject: "products", definition: 7 }]],
  ])("refuses %s rather than comparing it", async (_label, rows) => {
    const { run } = fakeRunner([rows]);

    await expect(readSchemaCatalog(run)).rejects.toThrow(/relations/);
  });

  it("scopes every query to the public schema, which is what excludes drizzle's migration log", async () => {
    const { run, statements } = fakeRunner([ONE_RELATION]);

    await readSchemaCatalog(run);

    expect(statements).toHaveLength(CATALOG_DIMENSIONS.length);
    for (const statement of statements) {
      expect(statement).toContain("nspname = 'public'");
    }
  });

  it("orders every query by subject, which is what makes a catalog byte-stable", async () => {
    const { run, statements } = fakeRunner([ONE_RELATION]);

    await readSchemaCatalog(run);

    for (const statement of statements) {
      expect(statement).toContain("ORDER BY subject");
    }
  });

  it("keys columns by name and skips dropped ones, so column order never reaches the diff", async () => {
    const { run, statements } = fakeRunner([ONE_RELATION]);

    await readSchemaCatalog(run);

    const columnsQuery = statements[1];
    expect(columnsQuery).toBeDefined();
    expect(columnsQuery).toContain("NOT a.attisdropped");
    expect(columnsQuery).not.toContain("a.attnum ASC");
  });
});
