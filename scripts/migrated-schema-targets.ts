/**
 * Works out which databases `scripts/check-migrated-schema.ts` connects to,
 * and refuses the ones it must not. Pure — a connection string in, three
 * connection strings out — so the guards standing between this check and a
 * `DROP DATABASE` on the wrong server are unit-testable
 * (`scripts/migrated-schema-targets.test.ts`) rather than only reachable by
 * running the script.
 */

import { PROD_DB_HOSTS } from "../app/lib/ingest/prod-safety.server";

/**
 * Suffix for the database built from the schema. Long enough that dropping
 * something that matters would take a database deliberately named to collide
 * with it, and `DROP DATABASE` only ever names a string ending in it.
 */
export const REFERENCE_SUFFIX = "_schema_reference";

/** Postgres truncates identifiers at 63 bytes; do it here so the name we drop is the name we created. */
const MAX_IDENTIFIER_LENGTH = 63;

/**
 * The database `CREATE DATABASE` is issued from. `postgres` exists in every
 * cluster `initdb` builds, including the `postgres:17-alpine` service
 * container, and holds nothing this check touches.
 */
const MAINTENANCE_DATABASE = "postgres";

export type ComparisonTargets = {
  /** The database the committed migrations built. Only ever read. */
  readonly migratedUrl: string;
  /** Where `CREATE DATABASE` and `DROP DATABASE` are issued. */
  readonly maintenanceUrl: string;
  readonly referenceUrl: string;
  readonly referenceName: string;
};

function withDatabase(url: URL, name: string): string {
  const next = new URL(url.toString());
  next.pathname = `/${encodeURIComponent(name)}`;
  return next.toString();
}

/**
 * Derives the three connection strings and applies both guards.
 *
 * The production refusal is the narrow one on purpose: it names the hosts
 * that hold real data. It is not a claim that every other host is a good
 * target — pointing this at the shared development branch would create and
 * drop a real database there, which is untidy rather than dangerous, and the
 * check is meant for a throwaway server it can own outright.
 */
export function resolveComparisonTargets(
  databaseUrl: string,
  prodHosts: readonly string[] = PROD_DB_HOSTS,
): ComparisonTargets {
  const migratedUrl = new URL(databaseUrl);

  if (prodHosts.includes(migratedUrl.hostname)) {
    throw new Error(
      `Refusing to run: DATABASE_URL host (${migratedUrl.hostname}) is in the production allowlist. This check creates and drops a database and belongs on a throwaway server only.`,
    );
  }

  const migratedName = decodeURIComponent(
    migratedUrl.pathname.replace(/^\//, ""),
  );
  if (migratedName === "") {
    throw new Error("DATABASE_URL names no database.");
  }
  if (migratedName.endsWith(REFERENCE_SUFFIX)) {
    throw new Error(
      `Refusing to run: DATABASE_URL already names a reference database ("${migratedName}"). Point this at the migrated database, not at the one this check builds.`,
    );
  }

  const referenceName = `${migratedName}${REFERENCE_SUFFIX}`.slice(
    0,
    MAX_IDENTIFIER_LENGTH,
  );
  if (!referenceName.endsWith(REFERENCE_SUFFIX)) {
    throw new Error(
      `Database name "${migratedName}" is too long to derive a reference database from: the "${REFERENCE_SUFFIX}" suffix would be truncated away, and this check only ever drops a database whose name ends in it.`,
    );
  }

  return {
    migratedUrl: migratedUrl.toString(),
    maintenanceUrl: withDatabase(migratedUrl, MAINTENANCE_DATABASE),
    referenceUrl: withDatabase(migratedUrl, referenceName),
    referenceName,
  };
}
