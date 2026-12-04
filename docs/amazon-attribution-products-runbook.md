# Amazon Attribution PRODUCTS operations

This runbook covers the `amazon_attribution_products` ingest after the
standalone fact pipeline is deployed. It applies to the configured US Amazon
Ads profile (`AMAZON.COM`, `USD`, `America/Los_Angeles`) and intentionally
requests every advertiser returned by that profile without a campaign, product,
mapped-ASIN, or naming allowlist.

Amazon currently limits PRODUCTS requests to the rolling 90-day history and
recommends retrieving the last 30 days daily because reports restate at 1, 7,
and 28 days. Every requested window is inclusive, finite, and transactionally
replaced, so an identical rerun is the normal retry path.

## Scheduled run

Vercel calls `/api/cron/attribution-products-ingest` daily at `12:00 UTC`
(`05:00 PDT` / `04:00 PST`). The job restates the latest 30 complete
profile-local days and has a five-minute function budget. It runs 90 minutes
before the existing Attribution PERFORMANCE job at `13:30 UTC`, avoiding a
shared Amazon Ads API burst; both paths reuse the same retry and cursor
pagination client.

The route requires the production-scoped `CRON_SECRET`, `INGEST_TARGET=prod`,
`DATABASE_URL`, `AMAZON_ADS_CLIENT_SECRET`, and
`AMAZON_ADS_REFRESH_TOKEN`. A missing or invalid bearer token fails before
ingest starts.

## Cron safety before manual requests

Before any development run, production backfill, rerun, or fresh upstream
reconciliation request:

1. Run `date -u`.
2. Read the current schedules in [`vercel.json`](../vercel.json).
3. Do not start within 30 minutes before or after any configured cron.

At the time this runbook shipped, the UTC slots are `00:00`, `00:30`, `06:30`,
`12:00`, `12:30`, `13:30`, `14:00`, and `18:30`. `vercel.json` is
authoritative when those values change. Also leave enough time for the bounded
run to finish before the next unsafe window.

## Development run and rerun

Load the local BWS machine environment once in the shell:

```bash
set -a
. ~/.config/bws/project.env
set +a
```

Run one bounded chunk against the disposable development database:

```bash
bws run --shell /bin/bash -- \
  'pnpm attribution:products:ingest --since 2026-07-01 --until 2026-07-29'
```

Rerun the identical command to prove idempotency. A successful rerun must keep
the fact row count and values stable and must not change facts outside the
requested window.

## Campaign product-report CSV import

Amazon Attribution **Daily Breakdown** exports are campaign-level totals, not
the API PRODUCTS grain. Import each report file separately; do not insert it
into `daily_attribution_product_performance` or try to invent a
promoted/Brand-Halo split. The CSV importer validates the exact header, ASINs,
dates, comma-formatted metrics, dollar sales, and its declared finite window.
It stores the result in the separate CSV fact table with its own audit run and
durable campaign-to-run coverage record. It rejects header-only exports because
an empty file cannot retain a report identity or coverage record.

The export omits units sold. Campaign product reports therefore show units sold
as a dash for these imports; they do not substitute zero. A plain advertiser
label is stored with an automatic `(CSV import)` suffix so the report cannot
accidentally share an exact identity with an API campaign.

For the disposable development database, load BWS and run one command per
file. Set `--since` and `--until` to the report's displayed inclusive window,
not just the first and last row that happens to be present:

```bash
set -a
. ~/.config/bws/project.env
set +a

bws run --shell /bin/bash -- \
  'pnpm attribution:products:import-csv --file "/absolute/path/beauty_co_ArmCream_Meta_Attribution_Daily_Apr1-Jul30_2026 - Daily Breakdown.csv" --advertiser-name "Beauty Co." --campaign-id "Arm Cream Meta" --since 2026-04-01 --until 2026-07-30'
```

Use `Neck Cream Meta`, `Bundles Meta`, and `Belly Cream Meta` as the other
campaign labels for the matching exports. The successful command reports its
dedicated `ingest_runs.id`, row count, duplicate-collapse count, and window.
Rerunning the same file and identity replaces only that campaign/window and is
idempotent.

### Production CSV import

Do not run the production import until this change has merged and the Vercel
production deployment has applied the generated database migrations. Then, from
a trusted interactive terminal with the CSV available locally, run one command
per report:

```bash
pnpm attribution:products:import-csv:prod \
  --file "/absolute/path/beauty_co_ArmCream_Meta_Attribution_Daily_Apr1-Jul30_2026 - Daily Breakdown.csv" \
  --advertiser-name "Beauty Co." \
  --campaign-id "Arm Cream Meta" \
  --since 2026-04-01 \
  --until 2026-07-30
```

The wrapper refuses a non-terminal stdin, rejects persisted production env
files, reads the production `DATABASE_URL` as hidden input, clears any
inherited `INGEST_PROD_UNATTENDED`, verifies the production host and
`INGEST_TARGET=prod`, then requires exact `WRITE PROD`. Unlike the API ingests,
this importer has no cron path, so it refuses unattended mode outright rather
than treating it as the non-interactive escape hatch: every production write
goes through a human typing the confirmation. Before typing it, compare the
printed `window=` against `observedDates=` on the same line: the declared window
is what gets recorded as coverage, so a window much wider than the dates the
export actually contains usually means a mistyped `--since` or `--until`. Verify
the reported run ID and row count after each file before proceeding to the next
one. Never point the development command at a production URL or reuse an API
campaign's exact advertiser/campaign identity.

### Correcting a mis-declared window

`attribution_product_csv_campaign_ingest_runs` is append-only: it records the
declared window of every successful import so a later narrow replacement cannot
erase earlier coverage. A rerun with a corrected window therefore adds a row
rather than replacing one, and an accidentally wide `--until` keeps overstating
that campaign's coverage until the stale row is removed. There is no command
for this. Delete the specific offending `ingest_runs` row and its campaign
record by run ID under the same production-write discipline used for any other
manual correction, and only after confirming no fact row still references it.

### How the report labels a manual campaign

A CSV-imported campaign is never judged against the 48-hour staleness horizon,
because that horizon measures a daily cron's lateness and this source has no
cron. A manual campaign is exactly as current as the last export someone chose
to import, so ageing it into a warning would leave a notice nobody can clear
and would teach readers to ignore the same notice on API campaigns, where it
does mean something.

Instead the report marks the origin. Its freshness status is `manual`, the
header carries a `Manual import` badge, and a neutral notice above the tables
names the campaign's most recent import and says the figures stay fixed until
someone imports a newer export. That timestamp is the newest import for the
campaign, not necessarily the one that produced the rows on screen: importing a
second window later moves it for every window. Coverage is unaffected: selecting days outside the imported
window still raises the ordinary incomplete-coverage warning, which is a real
gap regardless of how the rows arrived. Freshness itself is not scoped to the
selected dates, for either source — paging to a month a campaign was never
imported for reports a coverage gap, not a missing ingest.

The source is decided by campaign identity, not by a name pattern. The
importer namespaces its advertiser label, so a campaign belongs to exactly one
source and can never be marked both.

## Production backfill

Use only the interactive production wrapper:

```bash
bws run --shell /bin/bash -- \
  'pnpm attribution:products:ingest:prod --since YYYY-MM-DD --until YYYY-MM-DD'
```

The wrapper reads the production `DATABASE_URL` as hidden input, never writes
it to disk, sets `INGEST_TARGET=prod` for one process, and relies on
`assertProdSafety` for the production-host allowlist and exact `WRITE PROD`
TTY confirmation.

Recalculate the API-supported window immediately before the backfill:

- `until` is the latest complete `America/Los_Angeles` day.
- `since` is no earlier than 90 days before the current profile-local date.
- Split the inclusive range into chronological chunks of at most 30 days.

For example, on 2026-07-30 the supported 90 complete days split into:

| Chunk | Since      | Until      |
| ----- | ---------- | ---------- |
| 1     | 2026-05-01 | 2026-05-30 |
| 2     | 2026-05-31 | 2026-06-29 |
| 3     | 2026-06-30 | 2026-07-29 |

Run and verify one chunk before starting the next. The ingest requests all
source-returned advertisers and campaigns for each chunk; never add a sample
campaign filter. The rolling API limit means earlier unsupported dates are a
source limitation, not zero performance.

## Retry and resume

Each chunk creates its own `ingest_runs` row. A failure commits no PRODUCTS
facts for that attempt and records a bounded error. Fix the upstream,
credential, or database issue, then rerun the exact failed window. Do not
advance to the next chunk until the failed chunk succeeds.

Repeated pages and duplicate natural keys with identical values collapse
safely. Conflicting duplicate keys, malformed metrics, out-of-window rows,
mixed profile semantics, or a partial page failure fail closed before the
bounded replacement commits.

## Health

The authenticated read-only `/api/agent-tools/ingest-health` response includes
an `attributionProducts` block with:

- `status`: `current`, `stale`, `partial`, or `missing`;
- `latestRunStatus`, `lastSuccessAt`, and `sourceAsOf`;
- the last successful requested and observed ranges;
- recorded and currently observed row counts; and
- distinct advertiser and exact `(advertiser_name, campaign_id)` counts.

`partial` means the newest attempt did not succeed or the stored fact count no
longer agrees with its successful audit row. `stale` means the latest complete
source snapshot is older than 48 hours. A successful empty report remains
current with a null observed range and zero counts; it never invents dates or
zeros.

This block covers the `amazon_attribution_products` API source only. Manual CSV
imports run under their own source, so they never contribute to it and cannot
make `attributionProducts` look stale. A CSV run does show up in the endpoint's
generic per-source latest-run list while it falls inside the request's lookback
window, and disappears from the endpoint entirely once it is older than that.

## Coverage and reconciliation

For every backfill chunk, record only the following secret-free conclusions:

- requested window, run ID, finish/source-as-of time, and row count;
- distinct advertiser count and exact advertiser/campaign count;
- per-campaign first and last observed dates; and
- any dates unavailable because they preceded the rolling source history.

Use a read-only query in the Neon console to capture the exact inventory:

```sql
SELECT
  advertiser_name,
  campaign_id,
  min(date) AS first_observed_date,
  max(date) AS last_observed_date,
  count(*) AS fact_rows
FROM daily_attribution_product_performance
WHERE date BETWEEN DATE 'YYYY-MM-DD' AND DATE 'YYYY-MM-DD'
GROUP BY advertiser_name, campaign_id
ORDER BY advertiser_name, campaign_id;
```

Produce a fresh Amazon Ads Products export for the identical US profile,
inclusive dates, and source-as-of cutoff. Compare the complete exported set of
`(advertiser_name, campaign_id)` identities with the query result; do not
commit the export or any authenticated payload.

For `NECKCREAM_META_USA_20260203`, use its exact advertiser name and compare
detail-page views, add-to-carts, purchases, total product sales, and units sold
at total, daily, and product-ASIN grain. The protected Products report uses the
same canonical database aggregation. Any count, currency, precision, date,
profile, or identity mismatch is a failed reconciliation; do not normalize,
rename, or synthesize missing rows to force agreement.

## Disable and rollback

To stop new PRODUCTS runs without affecting the other ingest jobs, remove only
the `/api/cron/attribution-products-ingest` entry from `vercel.json` and deploy
that change. Do not remove the shared `CRON_SECRET` or `INGEST_TARGET`, because
the other scheduled ingests depend on them.

The fact replacement is window-scoped. For a recoverable bad or interrupted
window, correct the source/configuration issue and rerun the same window. Do
not issue an ad hoc delete or synthesize zero rows. If the source itself
restated incorrectly and no valid rerun is available, leave the cron disabled,
preserve the `ingest_runs` evidence, and escalate for a database restore or
source-side resolution.
