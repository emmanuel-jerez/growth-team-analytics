import { neon } from "@neondatabase/serverless";
import { config as loadDotenv } from "dotenv";
import process, { stderr, stdout } from "node:process";

loadDotenv({ path: [".env.local"], quiet: true });

const DEFAULT_MONTH = "2026-05";
const META_PRODUCT_SLUGS = [
  "neck_cream",
  "belly_cream",
  "arm_cream",
  "eye_gel",
  "neck_2_pack",
  "sculpting_duo",
];

const TIKTOK_PRODUCT_SLUGS = ["neck_cream", "eye_gel"];

function usage() {
  return "Usage: pnpm db:explain:attribution [YYYY-MM]";
}

function parseMonth(value) {
  if (!/^\d{4}-\d{2}$/.test(value)) {
    throw new Error(`Month must use YYYY-MM format. ${usage()}`);
  }

  const [yearPart, monthPart] = value.split("-");
  const year = Number.parseInt(yearPart, 10);
  const month = Number.parseInt(monthPart, 10);
  if (month < 1 || month > 12) {
    throw new Error(`Month must be between 01 and 12. ${usage()}`);
  }

  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    label: value,
    since: `${value}-01`,
    until: `${value}-${String(lastDay).padStart(2, "0")}`,
  };
}

function sqlText(value) {
  return `$q$${value}$q$`;
}

function sqlTextList(values) {
  return values.map((value) => sqlText(value)).join(", ");
}

function buildQueries(month) {
  const since = sqlText(month.since);
  const until = sqlText(month.until);
  const metaProductSlugs = sqlTextList(META_PRODUCT_SLUGS);
  const allProductSlugs = sqlTextList([
    ...new Set([...META_PRODUCT_SLUGS, ...TIKTOK_PRODUCT_SLUGS]),
  ]);

  return [
    [
      "row-counts",
      `select
        (select count(*) from daily_summary) as daily_summary,
        (select count(*) from daily_product_revenue) as daily_product_revenue,
        (select count(*) from daily_ad_performance) as daily_ad_performance,
        (select count(*) from daily_attribution_performance) as daily_attribution_performance,
        (select count(*) from daily_ad_group_performance) as daily_ad_group_performance,
        (select count(*) from ingest_runs) as ingest_runs`,
    ],
    [
      "summary-month",
      `explain (analyze, buffers, format text)
        select date, day_of_week, total_ad_spend, total_amazon_revenue, asin_diff_vs_overall, mer, contribution_margin, notes
        from daily_summary
        where date between DATE ${since} and DATE ${until}
        order by date asc`,
    ],
    [
      "product-revenue-month",
      `explain (analyze, buffers, format text)
        select date, product_slug, revenue
        from daily_product_revenue
        where date between DATE ${since} and DATE ${until}
        order by date asc`,
    ],
    [
      "meta-product-spend",
      `explain (analyze, buffers, format text)
        select date, product_slug, ad_spend, impressions, clicks
        from daily_ad_performance
        where date between DATE ${since} and DATE ${until}
          and channel_slug = ${sqlText("meta")}
          and country_code = ${sqlText("USA")}
          and product_slug in (${metaProductSlugs})`,
    ],
    [
      "attribution-revenue-month",
      `explain (analyze, buffers, format text)
        select date, campaign_name, product_slug, click_throughs, revenue_with_brb
        from daily_attribution_revenue
        where date between DATE ${since} and DATE ${until}
          and channel_slug = ${sqlText("meta")}
          and country_code = ${sqlText("USA")}
          and product_slug in (${metaProductSlugs})`,
    ],
    [
      "adgroup-attribution-month",
      `explain (analyze, buffers, format text)
        select date, campaign_name, ad_group_name, channel_slug, product_slug, canonical_ad_group_key, click_throughs, detail_page_views, add_to_carts, purchases, units_sold, revenue_with_brb
        from daily_attribution_revenue
        where date between DATE ${since} and DATE ${until}
          and channel_slug in (${sqlText("meta")}, ${sqlText("tiktok")})
          and country_code = ${sqlText("USA")}
          and product_slug in (${allProductSlugs})`,
    ],
    [
      "adgroup-spend-month",
      `explain (analyze, buffers, format text)
        select date, canonical_ad_group_key, ad_spend, impressions, clicks
        from daily_ad_group_performance
        where date between DATE ${since} and DATE ${until}
          and channel_slug = ${sqlText("meta")}`,
    ],
    [
      "last-attribution-run",
      `explain (analyze, buffers, format text)
        select finished_at, source_as_of
        from ingest_runs
        where source = ${sqlText("amazon_attribution")} and status = ${sqlText("succeeded")}
        order by finished_at desc
        limit 1`,
    ],
  ];
}

function printRows(rows) {
  for (const row of rows) {
    const entries = Object.entries(row);
    if (entries.length === 1) {
      stdout.write(`${entries[0][1]}\n`);
      continue;
    }

    for (const [key, value] of entries) {
      stdout.write(`${key}: ${value}\n`);
    }
  }
}

async function main() {
  const month = parseMonth(process.argv[2] ?? DEFAULT_MONTH);
  const databaseUrl = process.env["DATABASE_URL"];
  if (databaseUrl === undefined || databaseUrl.length === 0) {
    throw new Error(
      "DATABASE_URL is required. Use BWS or .env.local to provide a dev database URL.",
    );
  }

  const sql = neon(databaseUrl);
  stdout.write(`Attribution dashboard query plans for ${month.label}\n`);
  for (const [name, query] of buildQueries(month)) {
    stdout.write(`\n--- ${name} ---\n`);
    const rows = await sql.query(query);
    printRows(rows);
  }
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  stderr.write(`${message}\n`);
  process.exitCode = 1;
});
