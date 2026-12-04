import { and, asc, desc, eq, gte, isNotNull, lte, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

import { db } from "~/lib/db";
import {
  attributionProductCsvCampaignIngestRuns,
  dailyAttributionProductCsvPerformance,
  dailyAttributionProductPerformance,
  ingestRuns,
} from "~/lib/db/schema";
import { addDays, pacificDateString } from "~/lib/time/marketplace-date.server";
import {
  AttributionProductsQueryError,
  buildAttributionProductsCampaignOption,
  buildAttributionProductsReport,
  decodeAttributionProductsCampaignKey,
  validateAttributionProductsDateRange,
} from "./attribution-products-report";
import type {
  AttributionProductsCampaignIdentity,
  AttributionProductsCampaignOption,
  AttributionProductsDailyAggregateRow,
  AttributionProductsIngestWindow,
  AttributionProductsProductAggregateRow,
  AttributionProductsReport,
  AttributionProductsReportQuery,
  AttributionProductsSourceKind,
} from "./attribution-products.types";

const ATTRIBUTION_PRODUCTS_SOURCE = "amazon_attribution_products";
const ATTRIBUTION_PRODUCTS_CSV_SOURCE = "amazon_attribution_products_csv";
const CAMPAIGN_OPTION_LIMIT = 500;
const DEFAULT_REPORT_DAYS = 30;

export interface AttributionProductsRouteSelection {
  since: string;
  until: string;
  campaign: AttributionProductsCampaignIdentity | null;
}

export interface AttributionProductsCampaignOptionsResult {
  options: ReadonlyArray<AttributionProductsCampaignOption>;
  isTruncated: boolean;
}

export function resolveAttributionProductsRouteSelection(
  searchParams: URLSearchParams,
  now: Date,
): AttributionProductsRouteSelection {
  const defaultUntil: string = addDays(pacificDateString(now), -1);
  const defaultSince: string = addDays(
    defaultUntil,
    -(DEFAULT_REPORT_DAYS - 1),
  );
  const since: string = searchParams.get("from") ?? defaultSince;
  const until: string = searchParams.get("to") ?? defaultUntil;
  validateAttributionProductsDateRange(since, until);

  return {
    since,
    until,
    campaign: decodeAttributionProductsCampaignKey(
      searchParams.get("campaign"),
    ),
  };
}

export async function fetchAttributionProductsCampaignOptions(input: {
  since: string;
  until: string;
}): Promise<AttributionProductsCampaignOptionsResult> {
  validateAttributionProductsDateRange(input.since, input.until);
  const [apiRows, csvRows] = await Promise.all([
    db
      .selectDistinct({
        advertiserName: dailyAttributionProductPerformance.advertiserName,
        campaignId: dailyAttributionProductPerformance.campaignId,
      })
      .from(dailyAttributionProductPerformance)
      .where(
        and(
          gte(dailyAttributionProductPerformance.date, input.since),
          lte(dailyAttributionProductPerformance.date, input.until),
        ),
      )
      .orderBy(
        asc(dailyAttributionProductPerformance.campaignId),
        asc(dailyAttributionProductPerformance.advertiserName),
      )
      .limit(CAMPAIGN_OPTION_LIMIT + 1),
    db
      .selectDistinct({
        advertiserName: attributionProductCsvCampaignIngestRuns.advertiserName,
        campaignId: attributionProductCsvCampaignIngestRuns.campaignId,
      })
      .from(attributionProductCsvCampaignIngestRuns)
      .innerJoin(
        ingestRuns,
        eq(attributionProductCsvCampaignIngestRuns.ingestRunId, ingestRuns.id),
      )
      .where(
        and(
          eq(ingestRuns.source, ATTRIBUTION_PRODUCTS_CSV_SOURCE),
          eq(ingestRuns.status, "succeeded"),
          isNotNull(ingestRuns.finishedAt),
          gte(ingestRuns.windowEnd, input.since),
          lte(ingestRuns.windowStart, input.until),
        ),
      )
      .orderBy(
        asc(attributionProductCsvCampaignIngestRuns.campaignId),
        asc(attributionProductCsvCampaignIngestRuns.advertiserName),
      )
      .limit(CAMPAIGN_OPTION_LIMIT + 1),
  ]);
  const campaigns = uniqueCampaigns([...apiRows, ...csvRows]);

  return {
    options: campaigns
      .slice(0, CAMPAIGN_OPTION_LIMIT)
      .map(buildAttributionProductsCampaignOption),
    isTruncated: campaigns.length > CAMPAIGN_OPTION_LIMIT,
  };
}

export async function fetchAttributionProductsReport(input: {
  query: AttributionProductsReportQuery;
  now?: Date;
}): Promise<AttributionProductsReport> {
  validateAttributionProductsDateRange(input.query.since, input.query.until);
  const apiFactCampaignWhere = and(
    eq(
      dailyAttributionProductPerformance.advertiserName,
      input.query.campaign.advertiserName,
    ),
    eq(
      dailyAttributionProductPerformance.campaignId,
      input.query.campaign.campaignId,
    ),
  );
  const apiReportWhere = and(
    apiFactCampaignWhere,
    gte(dailyAttributionProductPerformance.date, input.query.since),
    lte(dailyAttributionProductPerformance.date, input.query.until),
  );
  const csvFactCampaignWhere = and(
    eq(
      dailyAttributionProductCsvPerformance.advertiserName,
      input.query.campaign.advertiserName,
    ),
    eq(
      dailyAttributionProductCsvPerformance.campaignId,
      input.query.campaign.campaignId,
    ),
  );
  const csvReportWhere = and(
    csvFactCampaignWhere,
    gte(dailyAttributionProductCsvPerformance.date, input.query.since),
    lte(dailyAttributionProductCsvPerformance.date, input.query.until),
  );
  const csvCampaignRunWhere = and(
    eq(
      attributionProductCsvCampaignIngestRuns.advertiserName,
      input.query.campaign.advertiserName,
    ),
    eq(
      attributionProductCsvCampaignIngestRuns.campaignId,
      input.query.campaign.campaignId,
    ),
  );

  // One batch rather than ten concurrent requests, for consistency before
  // speed. The daily and per-product grains are separate aggregates over the
  // same rows and the report refuses to render when they disagree, so they have
  // to observe the same snapshot: the PRODUCTS ingest commits a whole window's
  // delete-and-reinsert atomically, and one landing between two independent
  // reads would make a correct pair of queries look like a lost-rows bug. Neon
  // runs a batch as a single transaction, and the leading `set transaction`
  // raises it to repeatable read so every statement reads one snapshot instead
  // of taking a fresh one. Collapsing ten round trips into one is the
  // incidental benefit, not the reason.
  const [
    ,
    apiDailyRows,
    csvDailyRows,
    apiProductRows,
    csvProductRows,
    apiCampaignRows,
    csvCampaignRows,
    apiIngestWindowRows,
    csvIngestWindowRows,
    apiLastSuccessfulRows,
    csvLastSuccessfulRows,
  ] = await db.batch([
    db.execute(sql`set transaction isolation level repeatable read, read only`),
    db
      .select({
        date: dailyAttributionProductPerformance.date,
        ...aggregateMetricColumns(dailyAttributionProductPerformance),
      })
      .from(dailyAttributionProductPerformance)
      .where(apiReportWhere)
      .groupBy(dailyAttributionProductPerformance.date),
    db
      .select({
        date: dailyAttributionProductCsvPerformance.date,
        ...aggregateMetricColumns(dailyAttributionProductCsvPerformance),
      })
      .from(dailyAttributionProductCsvPerformance)
      .where(csvReportWhere)
      .groupBy(dailyAttributionProductCsvPerformance.date),
    db
      .select({
        productAsin: dailyAttributionProductPerformance.productAsin,
        productName: dailyAttributionProductPerformance.productName,
        productSlug: dailyAttributionProductPerformance.productSlug,
        latestDate: latestDateColumn(dailyAttributionProductPerformance.date),
        ...aggregateMetricColumns(dailyAttributionProductPerformance),
      })
      .from(dailyAttributionProductPerformance)
      .where(apiReportWhere)
      .groupBy(
        dailyAttributionProductPerformance.productAsin,
        dailyAttributionProductPerformance.productName,
        dailyAttributionProductPerformance.productSlug,
      ),
    db
      .select({
        productAsin: dailyAttributionProductCsvPerformance.productAsin,
        productName: dailyAttributionProductCsvPerformance.productName,
        productSlug: dailyAttributionProductCsvPerformance.productSlug,
        latestDate: latestDateColumn(
          dailyAttributionProductCsvPerformance.date,
        ),
        ...aggregateMetricColumns(dailyAttributionProductCsvPerformance),
      })
      .from(dailyAttributionProductCsvPerformance)
      .where(csvReportWhere)
      .groupBy(
        dailyAttributionProductCsvPerformance.productAsin,
        dailyAttributionProductCsvPerformance.productName,
        dailyAttributionProductCsvPerformance.productSlug,
      ),
    db
      .select({
        campaignId: dailyAttributionProductPerformance.campaignId,
      })
      .from(dailyAttributionProductPerformance)
      .where(apiFactCampaignWhere)
      .limit(1),
    db
      .select({
        campaignId: attributionProductCsvCampaignIngestRuns.campaignId,
      })
      .from(attributionProductCsvCampaignIngestRuns)
      .where(csvCampaignRunWhere)
      .limit(1),
    db
      .select({
        windowStart: ingestRuns.windowStart,
        windowEnd: ingestRuns.windowEnd,
      })
      .from(ingestRuns)
      .where(
        and(
          eq(ingestRuns.source, ATTRIBUTION_PRODUCTS_SOURCE),
          eq(ingestRuns.status, "succeeded"),
          isNotNull(ingestRuns.finishedAt),
          gte(ingestRuns.windowEnd, input.query.since),
          lte(ingestRuns.windowStart, input.query.until),
        ),
      )
      .orderBy(asc(ingestRuns.windowStart)),
    db
      .selectDistinct({
        windowStart: ingestRuns.windowStart,
        windowEnd: ingestRuns.windowEnd,
      })
      .from(attributionProductCsvCampaignIngestRuns)
      .innerJoin(
        ingestRuns,
        eq(attributionProductCsvCampaignIngestRuns.ingestRunId, ingestRuns.id),
      )
      .where(
        and(
          csvCampaignRunWhere,
          eq(ingestRuns.source, ATTRIBUTION_PRODUCTS_CSV_SOURCE),
          eq(ingestRuns.status, "succeeded"),
          isNotNull(ingestRuns.finishedAt),
          gte(ingestRuns.windowEnd, input.query.since),
          lte(ingestRuns.windowStart, input.query.until),
        ),
      )
      .orderBy(asc(ingestRuns.windowStart)),
    db
      .select({ finishedAt: ingestRuns.finishedAt })
      .from(ingestRuns)
      .where(
        and(
          eq(ingestRuns.source, ATTRIBUTION_PRODUCTS_SOURCE),
          eq(ingestRuns.status, "succeeded"),
          isNotNull(ingestRuns.finishedAt),
        ),
      )
      .orderBy(desc(ingestRuns.finishedAt))
      .limit(1),
    db
      .select({ finishedAt: ingestRuns.finishedAt })
      .from(attributionProductCsvCampaignIngestRuns)
      .innerJoin(
        ingestRuns,
        eq(attributionProductCsvCampaignIngestRuns.ingestRunId, ingestRuns.id),
      )
      // Deliberately not scoped to the selected range, matching the API side
      // above. Freshness answers "when did this campaign's source last run",
      // which does not change because someone paged to a different month. A
      // range-scoped answer would report a manual campaign as having no
      // successful ingest whenever the selected dates fall outside its import
      // window, which is both false and unfixable by the reader.
      .where(
        and(
          csvCampaignRunWhere,
          eq(ingestRuns.source, ATTRIBUTION_PRODUCTS_CSV_SOURCE),
          eq(ingestRuns.status, "succeeded"),
          isNotNull(ingestRuns.finishedAt),
        ),
      )
      .orderBy(desc(ingestRuns.finishedAt))
      .limit(1),
  ]);

  // Coverage and freshness answer "did the source that owns this campaign run
  // for these days", so each side contributes only when the campaign actually
  // belongs to it. Scoping the API side by campaign identity rather than by
  // rows inside the selected range keeps a campaign that simply has no data in
  // the range from reporting the daily API ingest as missing.
  const hasApiCampaign = apiCampaignRows.length > 0;
  const dailyRows: AttributionProductsDailyAggregateRow[] = [
    ...apiDailyRows,
    ...csvDailyRows,
  ];
  const productRows: AttributionProductsProductAggregateRow[] = [
    ...apiProductRows,
    ...csvProductRows,
  ];
  const ingestWindows: AttributionProductsIngestWindow[] = [
    ...(hasApiCampaign ? apiIngestWindowRows : []),
    ...csvIngestWindowRows,
  ];
  const lastSuccessfulAt = latestFinishedAt([
    hasApiCampaign ? (apiLastSuccessfulRows[0]?.finishedAt ?? null) : null,
    csvLastSuccessfulRows[0]?.finishedAt ?? null,
  ]);
  // The importer namespaces its advertiser label, so a campaign can never be
  // owned by both sources. An identity that matches neither is a stale
  // selection with nothing to report; call it `api` so an unknown campaign is
  // never advertised as a manual import.
  const sourceKind: AttributionProductsSourceKind =
    !hasApiCampaign && csvCampaignRows.length > 0 ? "manual-csv" : "api";

  return buildAttributionProductsReport({
    query: input.query,
    daily: dailyRows,
    products: productRows,
    ingestWindows,
    lastSuccessfulAt,
    sourceKind,
    now: input.now ?? new Date(),
  });
}

interface AttributionProductsMetricColumns {
  detailPageViews: PgColumn;
  addToCarts: PgColumn;
  purchases: PgColumn;
  totalProductSales: PgColumn;
  unitsSold: PgColumn;
}

/**
 * Sums the report metrics in the database instead of serializing fact rows at
 * their full grain (date × ad group × publisher × ASIN × conversion type).
 *
 * Every sum stays a string: Postgres returns `sum()` over `bigint` and over
 * `numeric` as an exact decimal, and the report builder validates and converts
 * it. None of these can be `NULL` — the columns are `NOT NULL` and an aggregate
 * group always has at least one row — except `units_sold`, which the manual CSV
 * source may omit. `bool_and` propagates that omission to the whole group so a
 * partial sum is never mistaken for a real units total.
 */
function aggregateMetricColumns(table: AttributionProductsMetricColumns): {
  detailPageViews: SQL<string>;
  addToCarts: SQL<string>;
  purchases: SQL<string>;
  totalProductSales: SQL<string>;
  unitsSold: SQL<string | null>;
} {
  return {
    detailPageViews: sql<string>`sum(${table.detailPageViews})`,
    addToCarts: sql<string>`sum(${table.addToCarts})`,
    purchases: sql<string>`sum(${table.purchases})`,
    totalProductSales: sql<string>`sum(${table.totalProductSales})`,
    unitsSold: sql<
      string | null
    >`case when bool_and(${table.unitsSold} is not null) then sum(${table.unitsSold}) end`,
  };
}

// Cast to text so the group's newest date arrives in the same `YYYY-MM-DD`
// form the mapped `date` columns use, whatever the driver would do with a raw
// aggregate of a `date`.
function latestDateColumn(column: PgColumn): SQL<string> {
  return sql<string>`max(${column})::text`;
}

function uniqueCampaigns(
  rows: ReadonlyArray<AttributionProductsCampaignIdentity>,
): AttributionProductsCampaignIdentity[] {
  const byKey = new Map<string, AttributionProductsCampaignIdentity>();
  for (const row of rows) {
    byKey.set(JSON.stringify([row.advertiserName, row.campaignId]), row);
  }
  return [...byKey.values()].sort((left, right) => {
    const byCampaign = left.campaignId.localeCompare(right.campaignId);
    return byCampaign === 0
      ? left.advertiserName.localeCompare(right.advertiserName)
      : byCampaign;
  });
}

function latestFinishedAt(values: ReadonlyArray<Date | null>): Date | null {
  return values.reduce<Date | null>((latest, value) => {
    if (value === null) return latest;
    if (latest === null || value.getTime() > latest.getTime()) return value;
    return latest;
  }, null);
}

export function resolveSelectedAttributionProductsCampaign(input: {
  requested: AttributionProductsCampaignIdentity | null;
  options: ReadonlyArray<AttributionProductsCampaignOption>;
}): AttributionProductsCampaignIdentity | null {
  if (input.requested !== null) return input.requested;
  const first: AttributionProductsCampaignOption | undefined = input.options[0];
  if (first === undefined) return null;
  return {
    advertiserName: first.advertiserName,
    campaignId: first.campaignId,
  };
}

export function asAttributionProductsBadRequest(
  error: unknown,
): Response | null {
  if (!(error instanceof AttributionProductsQueryError)) return null;
  return new Response(error.message, { status: 400 });
}
