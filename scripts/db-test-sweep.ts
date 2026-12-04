import { neon } from "@neondatabase/serverless";

/**
 * Database tests reserve sentinel dates `2100-01-01..2100-12-31` and the
 * `db_test` identifier prefix (e2e owns `2099-*` and `e2e_`; see
 * tests/e2e/fixtures/e2e-database.ts). Every suite cleans up after itself,
 * but an aborted run leaves its rows behind, so each run starts by sweeping
 * the reserved range. The sweep must never touch rows outside that range:
 * real data lives around the present and e2e leftovers live in `2099-*`.
 *
 * This module is side-effect free on import — it reads no environment and
 * opens no connection until `sweepDbTestLeftovers` is called — so
 * `scripts/check-db-test-entry-points.ts` can validate the target list below
 * against `app/lib/db/schema.ts` without a database.
 */
export const DB_TEST_RANGE_START = "2100-01-01";
export const DB_TEST_RANGE_END = "2101-01-01";

/** `db_test`, with `_` escaped so it is a literal underscore to LIKE. */
const DB_TEST_PREFIX_PATTERN = "db\\_test%";

export type DbTestSweepTarget = {
  readonly table: string;
  readonly column: string;
};

/**
 * Fact/diagnostic tables first, ingest_runs last, so no FK ordering issues.
 * A suite that writes a reserved-range table missing from this list
 * reintroduces the aborted-run problem for that table, so
 * `scripts/check-db-test-entry-points.ts` fails the build when it spots one.
 */
const DB_TEST_DATE_SWEEPS: ReadonlyArray<DbTestSweepTarget> = [
  { table: "meta_url_spend_coverage_diagnostics", column: "date" },
  { table: "daily_northbeam_ad_performance", column: "date" },
  { table: "daily_attribution_product_performance", column: "date" },
  { table: "daily_attribution_product_csv_performance", column: "date" },
  { table: "daily_attribution_performance", column: "date" },
  { table: "daily_ad_performance", column: "date" },
  { table: "daily_unit_sales", column: "date" },
  { table: "daily_product_revenue", column: "date" },
  { table: "daily_ad_group_performance", column: "date" },
  { table: "daily_spend_coverage", column: "date" },
  { table: "daily_summary", column: "date" },
  { table: "weekly_amc_purchase_facts", column: "week_start" },
  { table: "weekly_amc_shopping_insight_facts", column: "week_start" },
  { table: "weekly_tiktok_activity_facts", column: "week_start" },
  { table: "tiktok_halo_baselines", column: "period_starts_on" },
  { table: "reliability_windows", column: "starts_on" },
  { table: "meta_url_mapping_exceptions", column: "starts_on" },
  { table: "meta_ad_group_url_mappings", column: "effective_from" },
  { table: "intelligems_attribution_crosswalk", column: "effective_from" },
];

/**
 * Identifiers, not dates: these rows are found by the `db_test` prefix, and
 * the CSV campaign join table by its parent run. Declared as constants rather
 * than spelled inline in the SQL below so the same names the statements use
 * are the names the schema check validates.
 */
const URL_MAPPINGS = "destination_url_mappings";
const URL_MAPPINGS_LABEL = "label";
const INGEST_RUNS = "ingest_runs";
const INGEST_RUNS_ID = "id";
const INGEST_RUNS_WINDOW_START = "window_start";
const INGEST_RUNS_SOURCE = "source";
const CSV_CAMPAIGN_RUNS = "attribution_product_csv_campaign_ingest_runs";
const CSV_CAMPAIGN_RUNS_PARENT = "ingest_run_id";
/**
 * Swept by the `db_test` prefix on `source` rather than by its date columns: an
 * incident's `window_start` is the affected reporting window and is nullable, so
 * a token-health incident carries no date for a range sweep to find.
 */
const OPERATIONAL_INCIDENTS = "operational_incidents";
const OPERATIONAL_INCIDENTS_SOURCE = "source";

/** Every table/column pair the sweep names. Validated against the schema. */
export const DB_TEST_SWEEP_TARGETS: ReadonlyArray<DbTestSweepTarget> = [
  ...DB_TEST_DATE_SWEEPS,
  { table: URL_MAPPINGS, column: URL_MAPPINGS_LABEL },
  { table: INGEST_RUNS, column: INGEST_RUNS_ID },
  { table: INGEST_RUNS, column: INGEST_RUNS_WINDOW_START },
  { table: INGEST_RUNS, column: INGEST_RUNS_SOURCE },
  { table: CSV_CAMPAIGN_RUNS, column: CSV_CAMPAIGN_RUNS_PARENT },
  { table: OPERATIONAL_INCIDENTS, column: OPERATIONAL_INCIDENTS_SOURCE },
];

/** The tables the sweep clears, for the reserved-range coverage check. */
export const DB_TEST_SWEPT_TABLES: ReadonlySet<string> = new Set(
  DB_TEST_SWEEP_TARGETS.map((target) => target.table),
);

export async function sweepDbTestLeftovers(url: string): Promise<void> {
  const query = neon(url);
  const range = [DB_TEST_RANGE_START, DB_TEST_RANGE_END];
  for (const sweep of DB_TEST_DATE_SWEEPS) {
    await query.query(
      `DELETE FROM ${sweep.table} WHERE ${sweep.column} >= $1 AND ${sweep.column} < $2`,
      range,
    );
  }
  await query.query(
    `DELETE FROM ${URL_MAPPINGS} WHERE ${URL_MAPPINGS_LABEL} ILIKE '${DB_TEST_PREFIX_PATTERN}'`,
  );
  await query.query(
    `DELETE FROM ${OPERATIONAL_INCIDENTS} WHERE ${OPERATIONAL_INCIDENTS_SOURCE} LIKE '${DB_TEST_PREFIX_PATTERN}'`,
  );
  // No ON DELETE action on this FK, so clear it before its ingest runs or
  // the sweep itself fails and every later run stays red.
  await query.query(
    `DELETE FROM ${CSV_CAMPAIGN_RUNS}
     WHERE ${CSV_CAMPAIGN_RUNS_PARENT} IN (
       SELECT ${INGEST_RUNS_ID} FROM ${INGEST_RUNS}
       WHERE (${INGEST_RUNS_WINDOW_START} >= $1 AND ${INGEST_RUNS_WINDOW_START} < $2)
          OR ${INGEST_RUNS_SOURCE} LIKE '${DB_TEST_PREFIX_PATTERN}'
     )`,
    range,
  );
  await query.query(
    `DELETE FROM ${INGEST_RUNS}
     WHERE (${INGEST_RUNS_WINDOW_START} >= $1 AND ${INGEST_RUNS_WINDOW_START} < $2)
        OR ${INGEST_RUNS_SOURCE} LIKE '${DB_TEST_PREFIX_PATTERN}'`,
    range,
  );
}
