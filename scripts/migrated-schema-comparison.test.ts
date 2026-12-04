import { describe, expect, it } from "vitest";

import type { SchemaCatalog } from "./migrated-schema-catalog";
import {
  compareSchemaCatalogs,
  findRenamedObjects,
  formatCatalogDifferenceReport,
  REPORTED_DIFFERENCE_LIMIT,
} from "./migrated-schema-comparison";

const EMPTY: SchemaCatalog = {
  relations: [],
  columns: [],
  constraints: [],
  indexes: [],
  views: [],
  enums: [],
};

function catalog(overrides: Partial<SchemaCatalog>): SchemaCatalog {
  return { ...EMPTY, ...overrides };
}

describe("compareSchemaCatalogs", () => {
  it("reports nothing when both databases describe the same objects", () => {
    const both = catalog({
      relations: [{ subject: "products", definition: "table" }],
      columns: [{ subject: "products.slug", definition: "text NOT NULL" }],
    });

    expect(compareSchemaCatalogs(both, both)).toEqual([]);
  });

  it("reports a definition the two databases disagree about", () => {
    const differences = compareSchemaCatalogs(
      catalog({
        columns: [
          {
            subject: "daily_ad_performance.ad_spend",
            definition: "numeric(14,2)",
          },
        ],
      }),
      catalog({
        columns: [
          {
            subject: "daily_ad_performance.ad_spend",
            definition: "numeric(12,2)",
          },
        ],
      }),
    );

    expect(differences).toEqual([
      {
        dimension: "columns",
        subject: "daily_ad_performance.ad_spend",
        migrated: "numeric(14,2)",
        reference: "numeric(12,2)",
      },
    ]);
  });

  it("reports an object the migrations build that the schema does not describe", () => {
    const differences = compareSchemaCatalogs(
      catalog({
        indexes: [
          {
            subject: "products.idx_hand_written",
            definition: "CREATE INDEX ...",
          },
        ],
      }),
      EMPTY,
    );

    expect(differences).toEqual([
      {
        dimension: "indexes",
        subject: "products.idx_hand_written",
        migrated: "CREATE INDEX ...",
        reference: null,
      },
    ]);
  });

  it("reports an object the schema describes that the migrations never build", () => {
    const differences = compareSchemaCatalogs(
      EMPTY,
      catalog({
        constraints: [
          {
            subject: "products.products_pkey",
            definition: "PRIMARY KEY (slug)",
          },
        ],
      }),
    );

    expect(differences).toEqual([
      {
        dimension: "constraints",
        subject: "products.products_pkey",
        migrated: null,
        reference: "PRIMARY KEY (slug)",
      },
    ]);
  });

  it("keeps differences from every dimension rather than stopping at the first", () => {
    const differences = compareSchemaCatalogs(
      catalog({
        relations: [{ subject: "products", definition: "view" }],
        enums: [{ subject: "status", definition: "'a', 'b'" }],
      }),
      catalog({
        relations: [{ subject: "products", definition: "table" }],
        enums: [{ subject: "status", definition: "'b', 'a'" }],
      }),
    );

    expect(differences.map((difference) => difference.dimension)).toEqual([
      "relations",
      "enums",
    ]);
  });

  it("refuses a catalog that lists one subject twice rather than letting a row win silently", () => {
    const duplicated = catalog({
      columns: [
        { subject: "products.slug", definition: "text" },
        { subject: "products.slug", definition: "text NOT NULL" },
      ],
    });

    expect(() => compareSchemaCatalogs(duplicated, EMPTY)).toThrow(
      /listed "products.slug" twice/,
    );
  });
});

describe("formatCatalogDifferenceReport", () => {
  it("names the object, both definitions, and why regeneration stayed silent", () => {
    const report = formatCatalogDifferenceReport([
      {
        dimension: "columns",
        subject: "daily_ad_performance.notes",
        migrated: "text NOT NULL",
        reference: "text",
      },
    ]);

    expect(report).toContain("column daily_ad_performance.notes");
    expect(report).toContain("migrations build:  text NOT NULL");
    expect(report).toContain("schema.ts implies: text");
    expect(report).toContain("1 difference.");
    expect(report).toContain("pnpm db:generate");
  });

  it("spells out an absent object instead of printing an empty definition", () => {
    const report = formatCatalogDifferenceReport([
      {
        dimension: "indexes",
        subject: "products.idx_hand_written",
        migrated:
          "CREATE INDEX idx_hand_written ON public.products USING btree (display_name)",
        reference: null,
      },
    ]);

    expect(report).toContain("schema.ts implies: (not present)");
  });

  it("indents a multi-line definition so one difference stays one block", () => {
    const report = formatCatalogDifferenceReport([
      {
        dimension: "views",
        subject: "daily_attribution_revenue",
        migrated:
          "SELECT date,\n  campaign_id\n FROM daily_attribution_performance",
        reference: "SELECT date\n FROM daily_attribution_performance",
      },
    ]);

    expect(report).toContain(
      "    migrations build:  SELECT date,\n        campaign_id",
    );
  });

  it("summarises the tail rather than printing an unbounded list", () => {
    const differences = Array.from(
      { length: REPORTED_DIFFERENCE_LIMIT + 3 },
      (_, index) => ({
        dimension: "columns" as const,
        subject: `products.column_${index}`,
        migrated: "text",
        reference: "integer",
      }),
    );

    const report = formatCatalogDifferenceReport(differences);

    expect(report).toContain(
      `${REPORTED_DIFFERENCE_LIMIT + 3} differences, 3 not shown.`,
    );
    expect(report).toContain(
      `products.column_${REPORTED_DIFFERENCE_LIMIT - 1}`,
    );
    expect(report).not.toContain(
      `products.column_${REPORTED_DIFFERENCE_LIMIT}`,
    );
  });
});

describe("findRenamedObjects", () => {
  it("pairs a constraint the migrations still call by its pre-rename name", () => {
    // What a generated `ALTER TABLE old_name RENAME TO new_name` leaves
    // behind: Postgres retargets the constraint but keeps its name.
    const renamed = findRenamedObjects([
      {
        dimension: "constraints",
        subject: "new_name.old_name_pk",
        migrated: "PRIMARY KEY (id)",
        reference: null,
      },
      {
        dimension: "constraints",
        subject: "new_name.new_name_pk",
        migrated: null,
        reference: "PRIMARY KEY (id)",
      },
    ]);

    expect(renamed).toEqual([
      {
        dimension: "constraints",
        migratedSubject: "new_name.old_name_pk",
        referenceSubject: "new_name.new_name_pk",
      },
    ]);
  });

  it("pairs an index even though its own name is inside its definition", () => {
    const renamed = findRenamedObjects([
      {
        dimension: "indexes",
        subject: "new_name.idx_old_name_val",
        migrated:
          "CREATE INDEX idx_old_name_val ON public.new_name USING btree (amount)",
        reference: null,
      },
      {
        dimension: "indexes",
        subject: "new_name.idx_new_name_val",
        migrated: null,
        reference:
          "CREATE INDEX idx_new_name_val ON public.new_name USING btree (amount)",
      },
    ]);

    expect(renamed).toHaveLength(1);
    expect(renamed[0]?.migratedSubject).toBe("new_name.idx_old_name_val");
  });

  it("does not pair two objects that genuinely differ", () => {
    expect(
      findRenamedObjects([
        {
          dimension: "indexes",
          subject: "t.idx_a",
          migrated: "CREATE INDEX idx_a ON public.t USING btree (one)",
          reference: null,
        },
        {
          dimension: "indexes",
          subject: "t.idx_b",
          migrated: null,
          reference: "CREATE INDEX idx_b ON public.t USING btree (two)",
        },
      ]),
    ).toEqual([]);
  });

  it("does not pair columns on different tables that share a type", () => {
    // The archetypal hand-edit this job exists to catch: a migration adds a
    // column to the wrong table. Both sides are bare type strings, so a
    // dimension-only match would call it a rename and name a remedy that
    // cannot apply to a column at all.
    expect(
      findRenamedObjects([
        {
          dimension: "columns",
          subject: "channels.display_name2",
          migrated: "text NOT NULL",
          reference: null,
        },
        {
          dimension: "columns",
          subject: "countries.display_name3",
          migrated: null,
          reference: "text NOT NULL",
        },
      ]),
    ).toEqual([]);
  });

  it("does not pair two unrelated tables, whose definitions are both just 'table'", () => {
    expect(
      findRenamedObjects([
        {
          dimension: "relations",
          subject: "channelz",
          migrated: "table",
          reference: null,
        },
        {
          dimension: "relations",
          subject: "countries_v2",
          migrated: null,
          reference: "table",
        },
      ]),
    ).toEqual([]);
  });

  it("does not pair constraints belonging to different tables", () => {
    expect(
      findRenamedObjects([
        {
          dimension: "constraints",
          subject: "orders.orders_pkey",
          migrated: "PRIMARY KEY (id)",
          reference: null,
        },
        {
          dimension: "constraints",
          subject: "invoices.invoices_pkey",
          migrated: null,
          reference: "PRIMARY KEY (id)",
        },
      ]),
    ).toEqual([]);
  });

  it("does not pair across dimensions or claim one object twice", () => {
    const renamed = findRenamedObjects([
      {
        dimension: "constraints",
        subject: "t.old_pk",
        migrated: "PRIMARY KEY (id)",
        reference: null,
      },
      {
        dimension: "constraints",
        subject: "t.new_pk",
        migrated: null,
        reference: "PRIMARY KEY (id)",
      },
      {
        dimension: "constraints",
        subject: "t.other_pk",
        migrated: null,
        reference: "PRIMARY KEY (id)",
      },
      {
        dimension: "indexes",
        subject: "t.idx_pk",
        migrated: null,
        reference: "PRIMARY KEY (id)",
      },
    ]);

    expect(renamed).toHaveLength(1);
    expect(renamed[0]?.referenceSubject).toBe("t.new_pk");
  });

  it("tells the reader a rename is not a hand-edit, and names the remedy", () => {
    const report = formatCatalogDifferenceReport([
      {
        dimension: "constraints",
        subject: "new_name.old_name_pk",
        migrated: "PRIMARY KEY (id)",
        reference: null,
      },
      {
        dimension: "constraints",
        subject: "new_name.new_name_pk",
        migrated: null,
        reference: "PRIMARY KEY (id)",
      },
    ]);

    expect(report).toContain(
      "constraint new_name.old_name_pk -> new_name.new_name_pk",
    );
    expect(report).toContain("correctly generated rename");
    expect(report).toContain("RENAME CONSTRAINT");
  });

  it("says nothing about renames when there are none", () => {
    const report = formatCatalogDifferenceReport([
      {
        dimension: "columns",
        subject: "t.c",
        migrated: "text",
        reference: "integer",
      },
    ]);

    expect(report).not.toContain("RENAME CONSTRAINT");
  });
});
