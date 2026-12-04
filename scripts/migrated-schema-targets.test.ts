import { describe, expect, it } from "vitest";

import {
  resolveComparisonTargets,
  REFERENCE_SUFFIX,
} from "./migrated-schema-targets";

const CI_URL = "postgresql://postgres@postgres:5432/migration_validation";
const PROD_HOSTS = [
  "ep-example-bbbb2222-pooler.c-3.us-west-2.aws.neon.tech",
];

describe("resolveComparisonTargets", () => {
  it("derives the reference and maintenance databases from the migrated one", () => {
    const targets = resolveComparisonTargets(CI_URL, PROD_HOSTS);

    expect(targets.migratedUrl).toContain("/migration_validation");
    expect(targets.referenceName).toBe(
      `migration_validation${REFERENCE_SUFFIX}`,
    );
    expect(targets.referenceUrl).toContain(
      `/migration_validation${REFERENCE_SUFFIX}`,
    );
    expect(targets.maintenanceUrl).toContain("/postgres");
  });

  it("keeps credentials and query parameters on every derived URL", () => {
    const targets = resolveComparisonTargets(
      "postgresql://user:secret@db.example:5432/app?sslmode=require",
      PROD_HOSTS,
    );

    for (const url of [
      targets.migratedUrl,
      targets.maintenanceUrl,
      targets.referenceUrl,
    ]) {
      expect(url).toContain("user:secret@db.example:5432");
      expect(url).toContain("sslmode=require");
    }
  });

  it("refuses a production host, because this check drops a database", () => {
    const prodUrl = `postgresql://user:secret@${PROD_HOSTS[0]}/neondb`;

    expect(() => resolveComparisonTargets(prodUrl, PROD_HOSTS)).toThrow(
      /production allowlist/,
    );
  });

  it("refuses a name so long the reference suffix would be truncated away", () => {
    const longName = "d".repeat(60);

    expect(() =>
      resolveComparisonTargets(
        `postgresql://postgres@localhost:5432/${longName}`,
        PROD_HOSTS,
      ),
    ).toThrow(/too long to derive a reference database/);
  });

  it("refuses a URL that already names a reference database", () => {
    expect(() =>
      resolveComparisonTargets(
        `postgresql://postgres@localhost:5432/app${REFERENCE_SUFFIX}`,
        PROD_HOSTS,
      ),
    ).toThrow(/already names a reference database/);
  });

  it("refuses a URL that names no database at all", () => {
    expect(() =>
      resolveComparisonTargets("postgresql://postgres@localhost:5432", [
        ...PROD_HOSTS,
      ]),
    ).toThrow(/names no database/);
  });

  it("only ever derives a reference name ending in the suffix", () => {
    const targets = resolveComparisonTargets(CI_URL, PROD_HOSTS);

    expect(targets.referenceName.endsWith(REFERENCE_SUFFIX)).toBe(true);
    expect(targets.referenceName).not.toBe("migration_validation");
  });
});
