# Amazon ASIN Backfill Runbook

Use this runbook for controlled Amazon ASIN backfills that populate
`daily_product_revenue`, `daily_unit_sales`, and the ASIN Performance block in
`attribution`.

## January 2026 trial window

Run the first trial for `2026-01-01` through `2026-01-31`.

Dev:

```bash
pnpm amazon:ingest --since 2026-01-01 --until 2026-01-31
```

Production:

```bash
pnpm amazon:ingest:prod --since 2026-01-01 --until 2026-01-31
```

The production wrapper prompts for the production `DATABASE_URL` with hidden
input, sets `INGEST_TARGET=prod`, and then requires the typed `WRITE PROD`
confirmation inside the ingest process. Do not persist production database URLs
in `.env` files.

Before starting any manual ingest run, compare the current time with the Vercel
cron schedule in `vercel.json`. Do not start a manual run within 30 minutes
before or after a scheduled cron unless the operator explicitly accepts the rate
limit risk. The Amazon ingest cron currently runs at `00:00` UTC.

## What the run writes

The Amazon ingest uses Data Kiosk `salesAndTrafficTrends` for
`daily_summary.total_amazon_revenue`, `daily_product_revenue`, and
`daily_unit_sales`, scoped to the mapped child ASIN catalog in
`product_external_ids`. The job maps child ASIN revenue and ordered units to
internal products and upserts one `daily_product_revenue` row per
`(date, product_slug)` plus one Amazon `daily_unit_sales` row per
`(date, product_slug, sales_channel_slug)`.

If Data Kiosk daily-summary fetching fails, or if no mapped child ASINs exist,
the job records a failed ingest run instead of switching to the Reports API.

Re-running the same window is idempotent for the transformed totals produced by
that run.

## Compare Data Kiosk daily summary totals

Use comparison mode to fetch the Reports API daily summary rows and the Data
Kiosk `salesAndTrafficTrends` rows for the mapped child ASIN catalog over the
same window without writing `ingest_runs`, `daily_summary`,
`daily_product_revenue`, or `daily_unit_sales` rows:

```bash
pnpm amazon:ingest --since 2026-01-01 --until 2026-01-31 --compare-data-kiosk-summary
```

The command performs one Reports API request and one ASIN-filtered Data Kiosk
query for the full window, then logs any date-level mismatches with the Reports
API amount, mapped-ASIN Data Kiosk amount, and difference. Data Kiosk requires
`salesAndTrafficTrends` queries to include `asinAggregation` plus an `asins`
filter, so mismatches can reflect unmapped ASIN coverage as well as true source
differences. Apply the same cron-window safety check as a manual ingest run
because both upstream report/query requests still consume Amazon API capacity.

## Verify the backfill

Confirm the daily product rows cover the full January trial window:

```sql
select
  min(date) as first_date,
  max(date) as last_date,
  count(distinct date) as covered_days,
  count(*) as product_rows,
  sum(revenue) as total_revenue
from daily_product_revenue
where date between date '2026-01-01' and date '2026-01-31';
```

Confirm ordered-unit rows cover the same window:

```sql
select
  min(date) as first_date,
  max(date) as last_date,
  count(distinct date) as covered_days,
  count(*) as product_rows,
  sum(units_sold) as total_units
from daily_unit_sales
where sales_channel_slug = 'amazon'
  and date between date '2026-01-01' and date '2026-01-31';
```

List any missing dates before widening or resuming the backfill:

```sql
with expected_dates as (
  select generate_series(
    date '2026-01-01',
    date '2026-01-31',
    interval '1 day'
  )::date as date
)
select expected_dates.date
from expected_dates
left join daily_product_revenue
  on daily_product_revenue.date = expected_dates.date
where daily_product_revenue.date is null
order by expected_dates.date;
```

Then open `attribution` for the same date range and confirm the ASIN
Performance block shows product revenue instead of an empty block.

## Throttling and chunking

Long backfills can hit Amazon SP-API throttling. Treat repeated `429` responses
or long `Retry-After` waits as a signal to pause and retry later instead of
repeatedly starting new report creation attempts.

For production, prefer a month-sized run for the January trial. If Amazon starts
returning repeated throttles, split later backfills into week-sized chunks, for
example:

```bash
pnpm amazon:ingest:prod --since 2026-01-01 --until 2026-01-07
pnpm amazon:ingest:prod --since 2026-01-08 --until 2026-01-14
pnpm amazon:ingest:prod --since 2026-01-15 --until 2026-01-21
pnpm amazon:ingest:prod --since 2026-01-22 --until 2026-01-31
```

Record elapsed time, throttle behavior, and row coverage after the January
trial before scheduling a wider historical backfill.

## Resume after a partial run

If a run stops partway through, verify coverage first. Use the missing-date
query above, then choose the earliest uncovered date as the next `--since`
value. Keep the same `--until` date unless the operator intentionally narrows
the retry window.

Example: if coverage is complete through `2026-01-17`, resume with:

```bash
pnpm amazon:ingest:prod --since 2026-01-18 --until 2026-01-31
```

Do not infer completion from process exit alone. Confirm written
`daily_product_revenue` and `daily_unit_sales` coverage before widening the
window or marking the backfill complete.

## Reuse a completed Data Kiosk query

If an ingest process times out after logging a Data Kiosk query id, and Amazon
later finishes that same query, reuse the completed query instead of creating a
fresh upstream query:

```bash
pnpm amazon:ingest:prod --since 2026-01-01 --until 2026-01-31 --from-data-kiosk-query amzn1.datakiosk.query.example
```

Use the `dataKioskQueryId=...` line from the normal write path logs. Do not use
legacy Reports API `reportId=...` values with this flag. The command still
writes through the normal production wrapper, prompts for the production
`DATABASE_URL`, requires `WRITE PROD`, and upserts the same
`daily_summary.total_amazon_revenue`, `daily_product_revenue`, and
`daily_unit_sales` rows as a fresh ingest.

Keep the original `--since` / `--until` window that produced the query. The
reused document is transformed as-is, while the window is still used for the
`ingest_runs` audit row and missing-date diagnostics. Apply the same cron-window
safety check before running this recovery command.

The scheduled Amazon cron applies the same idea automatically for its trailing
window. When the latest `amazon_spapi` run for that exact window failed with
`Data Kiosk query ... did not finish within ...s`, the next invocation resumes
that query id before creating a fresh Data Kiosk query. A later terminal Amazon
failure stops the automatic resume chain so the following run can start fresh.
