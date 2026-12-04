import { describe, expect, it } from "vitest";

import * as schema from "../app/lib/db/schema";
import { DB_TEST_SWEEP_TARGETS, DB_TEST_SWEPT_TABLES } from "./db-test-sweep";
import {
  findDbConfigInvocationViolations,
  findDbScriptViolations,
  findEmptyInputViolations,
  findSweepCoverageViolations,
  findSweepSchemaViolations,
  indexSchemaTables,
  isScannedPath,
  type SchemaTable,
} from "./db-test-entry-point-checks";

const RUNNER = "tsx scripts/run-db-tests.ts";

describe("test:db script check", () => {
  it("accepts every db entry point that goes through the runner", () => {
    expect(
      findDbScriptViolations(
        new Map([
          ["test:db", RUNNER],
          ["test:db:agent-tools", `${RUNNER} app/lib/agent-tools/a.db.test.ts`],
          ["test", "vitest run"],
        ]),
      ),
    ).toEqual([]);
  });

  it("flags a db script that calls vitest directly, whatever the spelling", () => {
    const violations = findDbScriptViolations(
      new Map([
        ["test:db:drifted", "vitest run --config vitest.db.config.ts app/x.ts"],
      ]),
    );

    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain("test:db:drifted");
    expect(violations[0]).toContain("scripts/run-db-tests.ts");
    expect(violations[0]).toContain("sweep");
  });

  it("ignores scripts outside the test:db family", () => {
    expect(
      findDbScriptViolations(
        new Map([["check:db-test-entry-points", "tsx scripts/check.ts"]]),
      ),
    ).toEqual([]);
  });
});

describe("empty-input guard", () => {
  const populated = {
    scannedFiles: 36,
    dbTestFiles: 21,
    schemaTables: 40,
    sweepTargets: 23,
  };

  it("stays quiet when every input resolved", () => {
    expect(findEmptyInputViolations(populated)).toEqual([]);
  });

  it("fails rather than passing vacuously when a root finds nothing", () => {
    const violations = findEmptyInputViolations({
      ...populated,
      dbTestFiles: 0,
    });

    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain("dbTestFiles");
    expect(violations[0]).toContain("without checking anything");
  });
});

describe("db config invocation scan", () => {
  it("flags every command spelling that reaches the db config", () => {
    const files = [
      {
        path: "package.json",
        content: '  "test:db:x": "vitest --config vitest.db.config.ts",',
      },
      {
        path: ".husky/pre-push",
        content: "pnpm exec vitest run --config=vitest.db.config.ts",
      },
      {
        path: "scripts/other-runner.ts",
        content: [
          'spawn("pnpm", [',
          '  "exec",',
          '  "vitest",',
          '  "run",',
          '  "--config",',
          '  "vitest.db.config.ts",',
          "]);",
        ].join("\n"),
      },
    ];

    const violations = findDbConfigInvocationViolations(files);

    expect(violations).toHaveLength(3);
    expect(violations[0]).toContain("package.json:1");
    expect(violations[1]).toContain(".husky/pre-push:1");
    expect(violations[2]).toContain("scripts/other-runner.ts:6");
    for (const violation of violations) {
      expect(violation).toContain("scripts/run-db-tests.ts");
    }
  });

  it("exempts the runner, the guard's own sources, and test fixtures", () => {
    const content = "vitest.db.config.ts";

    expect(
      findDbConfigInvocationViolations([
        { path: "scripts/run-db-tests.ts", content },
        { path: "scripts/db-test-sweep.ts", content },
        { path: "scripts/check-db-test-entry-points.ts", content },
        { path: "scripts/db-test-entry-point-checks.ts", content },
        { path: "scripts/db-test-entry-point-checks.test.ts", content },
      ]),
    ).toEqual([]);
  });

  it("keeps this test file out of its own scan scope", () => {
    expect(isScannedPath("scripts/db-test-entry-point-checks.test.ts")).toBe(
      false,
    );
    expect(isScannedPath("scripts/analytics-mcp/server.ts")).toBe(true);
  });
});

describe("sweep schema validity", () => {
  const schemaTables = new Map<string, SchemaTable>([
    ["daily_summary", { name: "daily_summary", columns: new Set(["date"]) }],
  ]);

  it("accepts targets the schema defines", () => {
    expect(
      findSweepSchemaViolations(
        [{ table: "daily_summary", column: "date" }],
        schemaTables,
      ),
    ).toEqual([]);
  });

  it("flags a renamed table", () => {
    const violations = findSweepSchemaViolations(
      [{ table: "daily_summaries", column: "date" }],
      schemaTables,
    );

    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain("daily_summaries");
    expect(violations[0]).toContain("app/lib/db/schema.ts");
  });

  it("flags a renamed column on a table that still exists", () => {
    const violations = findSweepSchemaViolations(
      [{ table: "daily_summary", column: "day" }],
      schemaTables,
    );

    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain('"daily_summary"."day"');
  });

  it("resolves the live sweep list against the live schema", () => {
    const { byTableName } = indexSchemaTables(schema);

    expect(
      findSweepSchemaViolations(DB_TEST_SWEEP_TARGETS, byTableName),
    ).toEqual([]);
  });

  it("indexes real tables and skips the schema's pgView export", () => {
    const { byTableName, tableNamesByExport } = indexSchemaTables(schema);

    expect(tableNamesByExport.get("dailySummary")).toBe("daily_summary");
    expect(byTableName.get("daily_summary")?.columns.has("date")).toBe(true);
    expect(tableNamesByExport.has("dailyAttributionRevenue")).toBe(false);
  });
});

describe("sweep coverage of reserved-range writers", () => {
  const tableNamesByExport = new Map([
    ["dailySummary", "daily_summary"],
    ["products", "products"],
    ["someNewFacts", "some_new_facts"],
  ]);
  const sweptTables = new Set(["daily_summary"]);

  function check(content: string): string[] {
    return findSweepCoverageViolations(
      [{ path: "app/lib/x.server.db.test.ts", content }],
      tableNamesByExport,
      sweptTables,
    );
  }

  it("accepts a reserved-range suite that only writes swept tables", () => {
    expect(
      check('db.insert(dailySummary).values({ date: "2100-03-01" });'),
    ).toEqual([]);
  });

  it("flags a reserved-range suite writing an unswept table", () => {
    const violations = check(
      'await db.insert(someNewFacts).values({ date: "2100-03-01" });',
    );

    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain("some_new_facts");
    expect(violations[0]).toContain("someNewFacts");
    expect(violations[0]).toContain("UNSWEPT_TABLE_REASONS");
  });

  it("finds writes split across lines and reports each table once", () => {
    const violations = check(
      [
        'const date = "2100-03-01";',
        "await db",
        "  .delete(someNewFacts)",
        "  .where(eq(someNewFacts.date, date));",
        "await tx.insert(someNewFacts).values({ date });",
      ].join("\n"),
    );

    expect(violations).toHaveLength(1);
  });

  it("ignores suites that stay outside the reserved range", () => {
    expect(
      check('db.insert(someNewFacts).values({ date: "2026-07-06" });'),
    ).toEqual([]);
  });

  it("ignores tables with a recorded reason for staying unswept", () => {
    expect(check('db.insert(products).values({ slug: "db_test_x" });')).toEqual(
      [],
    );
  });

  it("treats every table the live sweep clears as covered", () => {
    expect(DB_TEST_SWEPT_TABLES).toEqual(
      new Set(DB_TEST_SWEEP_TARGETS.map((target) => target.table)),
    );
  });
});
