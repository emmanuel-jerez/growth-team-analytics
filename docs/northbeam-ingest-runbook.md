# Northbeam ingest runbook

Northbeam is the growth team's cross-channel attribution view. It sits on
Shopify order data with multi-touch attribution, and is the number the team
trusts for scale/kill decisions on creatives — Meta's self-reported ROAS
over-attributes. This ingest lands Northbeam's own ad-level export in
`daily_northbeam_ad_performance`, joinable to Meta by platform ad ID.

## Credentials

`NORTHBEAM_API_KEY` and `NORTHBEAM_DATA_CLIENT_ID` live in Bitwarden Secrets
Manager, never in repo files. Both are required — Northbeam authenticates on
two headers (`Authorization` and `Data-Client-ID`), so the client ID is half
of a credential pair rather than public config. Create a key in Northbeam at
Settings → API Keys.

## Scheduled operation

`/api/cron/northbeam-ingest` runs daily at **14:30 UTC** (see `vercel.json`)
and re-fetches a trailing 14-day window ending yesterday in
America/Los_Angeles.

The slot is chosen from two constraints and one unknown. The day it asks for
closed about seven hours earlier in Pacific time, so Northbeam has had the
morning to settle it; and the data-health watchdog posts its verdict at 15:00
UTC, so a daily job scheduled after that would go a full day unwatched — a
guardrail test fails for an ingest cron that never fires before the watchdog.
The unknown is
how long Northbeam actually takes to finalise a day, which their documentation
does not state. It matters less than it looks: the window is replaced wholesale
on every run, so a day that is still moving at 14:30 is corrected by each of
the next thirteen runs rather than frozen half-formed.

The route needs `NORTHBEAM_API_KEY` and `NORTHBEAM_DATA_CLIENT_ID` in the
Vercel project environment, not only in Bitwarden — see
[`secrets.md`](./secrets.md). Without them every scheduled run fails at
`resolveNorthbeamEnv` before it reaches the API.

A failed run raises an operational alert and closes it when a later run covers
the dates it missed, like every other scheduled ingest — see
[`operational-alerts.md`](./operational-alerts.md). Northbeam's entry there
claims the narrowest blast radius of any source, because no page or tool reads
this table yet.

### What the schedule assumes about failure

Retries absorb what a second attempt can fix — HTTP 429, a 5xx from Northbeam,
and a network-level failure, up to three retries each, so four requests at
worst — and nothing else. A 401,
403, 404, or the 422 that says the request itself was malformed fails
immediately, because retrying a deterministic rejection only delays the alert.
The whole invocation is bounded by a 13-minute deadline inside the route's
15-minute function budget, leaving time to record the failure and post the
alert; a run that hits it fails as `run_deadline_exceeded` rather than as an
upstream error, which is a different thing to go and look at.

That budget is deliberately loose because export latency is not predictable
from the request. Measured on 2026-08-14, the same 14-day window took **4m09s**
on one run and **12s** on the next, and MR 1's three-month backfill took 44s —
almost all of it Northbeam building the export rather than anything this end
does. A first attempt at a five-minute budget failed a run whose data was
perfectly fine, which is how the current numbers were arrived at. Do not tighten
them from an average; there isn't one.

A single failed night is not a data gap. The next run asks for the same
fourteen days, so the missing day comes back on its own; the alert exists so
somebody knows the source stopped, not because that day is lost.

### Freshness

Read freshness from `ingest_runs`, never from
`daily_northbeam_ad_performance`'s `fetched_at`, which says when a row was
written rather than how far the data reaches. The `ingest-health` agent tool
lists Northbeam's latest run automatically, like every other source, but its
per-run summary carries the window rather than `source_as_of` — judge staleness
there from `windowEnd`. Only a last-successful-run query returns the column
itself.

`source_as_of` holds the end of the last day the run requested, in UTC, not the
moment the run started. `docs/data-model.md` defines the column as the upstream
system's "fresh up to here" horizon, and a run that finishes at 14:31 UTC holds
data ending the previous day — stamping the clock would have read a day
fresher than the truth. Northbeam's own day boundary for this account is not
established, so the UTC end-of-day is used as the earlier, safer of the two
candidates.

## Running it by hand

```bash
project-devctl pnpm northbeam:ingest
```

With no arguments it re-fetches a trailing window ending yesterday. Give it an
explicit range to backfill:

```bash
project-devctl pnpm northbeam:ingest --since 2026-05-01 --until 2026-07-31
```

Both ends are inclusive. Northbeam caps a single export at a two-year span,
but the practical limit here is lower: the client abandons an export after
`DEFAULT_MAX_POLLS` × `DEFAULT_POLL_INTERVAL_MS` — 1,200 polls a second apart,
so twenty minutes at least, and longer if any poll spends its retry sleeps —
and marks the run failed even though the export may have finished upstream. A
three-month window generated in well under a minute;
backfill in chunks of roughly a quarter to a year rather than asking for two
years at once, or raise the ceiling first.

Before any manual run, check the UTC cron table in `vercel.json` per
invariant 10. Northbeam's own slot is 14:30 UTC, so 14:00–15:00 is the window
to stay out of; the rule also protects every other job running that hour.

`northbeam:ingest` is not in the `project-devctl` allowlist on operator
machines (`~/.local/bin/project-devctl`, outside this repo), so until someone
adds it the command has to go through a `bws run --` wrapper script instead.

Each run opens an `ingest_runs` row with source `northbeam`, replaces the
requested window, and closes with a row count. Re-running the same window is
idempotent.

### Against production

The command above writes to the dev database. A manual run against production
goes through the wrapper, never through an exported `DATABASE_URL`:

```bash
bws run --shell /bin/bash -- 'pnpm northbeam:ingest:prod --since 2026-05-01 --until 2026-07-31'
```

BWS supplies `NORTHBEAM_API_KEY` and `NORTHBEAM_DATA_CLIENT_ID`; the wrapper
prompts for the production `DATABASE_URL` on hidden input and holds it in that
one process only. The run then passes the same three gates as every other
production write — `INGEST_TARGET=prod`, a host allowlist match, and a typed
`WRITE PROD` confirmation on a TTY — which is why it needs a real terminal and
`--shell /bin/bash`. See
[`prod-write-scripts.md`](./prod-write-scripts.md). Arguments after the script
name reach the ingest unchanged, so the windowing rules above apply here too.

Reach for this only for something the schedule cannot fix itself: a backfill
older than the trailing 14 days, or a correction after a change to how rows are
built. A single failed night is not one of those — the next scheduled run
re-requests the same fourteen days and repairs it.

## Recorded discovery output

Captured 2026-08-13 against Beauty Co.'s live account, so later work does not need
credentials to know what exists. Re-run any of these to refresh:

```
GET /v1/exports/metrics
GET /v1/exports/breakdowns
GET /v1/exports/attribution-models
```

### Attribution models (7)

| id                      | name                         |
| ----------------------- | ---------------------------- |
| `northbeam_custom`      | Clicks only                  |
| `northbeam_custom__enh` | Clicks + Deterministic Views |
| `northbeam_custom__va`  | Clicks + Modeled Views       |
| `last_touch`            | Last touch                   |
| `last_touch_non_direct` | Last non-direct touch        |
| `first_touch`           | First touch                  |
| `linear`                | Linear                       |

`northbeam_custom` is Northbeam's id for **Clicks only** — the "custom" in the
id is historical naming, not a model of ours.

Windows are `1/3/7/14/30/60/90` days; accounting modes are `cash` and
`accrual`.

### Metrics

The account exposes **573** metrics. This ingest requests five, and the CSV
names each column after the metric's _default label_ rather than its id:

| requested metric id | CSV column       | stored as            |
| ------------------- | ---------------- | -------------------- |
| `spend`             | `spend`          | `spend`              |
| `revAttributed`     | `attributed_rev` | `attributed_revenue` |
| `txns`              | `transactions`   | `transactions`       |
| `visits`            | `visits`         | `visits`             |
| `impressions`       | `imprs`          | `impressions`        |

That id/column split is why the transform pins both sides and fails loudly on
a missing column instead of silently nulling it.

`roas` and `cac` exist upstream and are deliberately **not** requested:
invariant 1 keeps ratios out of fact tables, and both derive from the stored
components. Northbeam also carries Meta creative-engagement metrics
(`metaThumbstopRate7DClick`, `metaHoldRate7DClick1DView`, thruplay rates),
which may be useful to the creative-analysis work later.

### Breakdowns (18 keys)

`Platform (Northbeam)`, `Revenue Source (Northbeam)`, `Targeting (Northbeam)`,
`Category (Northbeam)`, plus account-defined ones including `FB: Campaign
Type`, `Lifecycle`, `Products`, `FB Amazon`, `WL v. INF`, `Funnel Stage`, and
`ADVT Traffic`. Several are experiments or leftovers (`Test Breakdown`, `My
new breakdown`, `Pull Me Out`) — treat the list as operator-maintained, not
canonical.

Two are worth knowing about for this repo specifically: `Revenue Source
(Northbeam)` separates `Online Store Revenue` from `Amazon - Ads and Organic`,
and `ADVT Traffic` splits Amazon Attribution traffic from the rest. Neither is
used by this ingest yet.

## Facts confirmed against real exports

Verified 2026-08-13 by running exports and querying the results, not read from
vendor docs:

- **`include_ids` returns real platform ad IDs.** For `platform = 'fb'`, the
  `ad_id` column is Meta's own 18-digit ad ID. Of 723 Facebook ad IDs in one
  day's export, 361 matched rows already in `meta_ad_creative_url_cache`;
  across the ingested data (three-month backfill plus four August days), 3,797
  of 9,635 distinct Facebook ad IDs join it. Internal Northbeam IDs would have
  matched none. This is what makes the table joinable to the Meta
  side.
- **`export_aggregation: DATE` is required for a `date` column.** Without it a
  multi-day export collapses to one undated row per ad, which silently
  destroys the daily grain.
- **The fixed period is inclusive of both days, but the end must be strictly
  after the start.** A single-day window sent as midnight-to-midnight is
  rejected with HTTP 422, so requests end at `23:59:59Z` on the final day.
- **Count-shaped metrics are fractional too, not just money.** Multi-touch
  attribution splits an event across touchpoints, so `transactions` reads
  `0.111…` and `imprs` reads values like `156922.70833333337` — both seen in
  live exports. Every metric column is therefore `numeric`. Measured over a
  three-month backfill plus four August days (151,760 rows): 21,817 rows carry
  a fractional transaction count and 51 a fractional impression count.
  `visits` has not been observed fractional across 3,543 sampled rows, but it
  is the same class of attributed metric and is stored the same way rather
  than betting on it.
- **`platform` is a raw internal code**, not the friendly breakdown name: `fb`,
  `adwords`, `tiktok_gmv`, `amazon_marketplace_aggregated`, `direct`,
  `referral`, `override`, `unattributed`. Some rows carry a JSON blob such as
  `{"medium":"sms","source":"postscript"}` instead. Stored verbatim.
- **`(date, platform, ad_id)` is not unique.** Northbeam emits non-ad rows
  (email flows, SMS, organic) with an empty `ad_id`, and those collide with
  each other; campaign and ad set are part of the key. Measured on a
  three-day export: 2,757 rows, 2,607 distinct on the short key, 2,757 on the
  full one.
- **The result is an array of pre-signed GCS URLs**, one per CSV shard, valid
  for 3,600 seconds and needing no auth headers. Reading only the first entry
  would silently drop rows on a sharded export.
- **The attribution tuple echoed in the CSV is display names** ("Clicks only",
  "Accrual performance"), not the request ids. Row identity uses the
  requested ids; the echo is only checked for consistency.

## Open question: the restatement window

Northbeam restates recent days as modeled conversions settle. **How far back a
restatement actually reaches is not yet measured on this account**, so the
scheduled re-fetch window is a deliberately generous 14 days
(`NORTHBEAM_REFETCH_DAYS`). Re-fetching is cheap and the window is replaced
wholesale, so an over-wide window costs time rather than correctness.

To settle it, compare the same historical day across exports taken on
different dates, or ask Northbeam support, and narrow the constant on
evidence. Do not narrow it on habit.

## Operational notes

- **Large windows span several database round trips.** Neon rejects a request
  over 64 MB, and a three-month backfill is ~147k rows, so the inserts are
  spread across batches. A mid-run failure can therefore leave the window
  partially replaced — the run is marked `failed`, and re-running the same
  window restores it.
- **Provenance is enforced.** `ingest_run_id` references `ingest_runs` with
  `ON DELETE restrict`, so a run row cannot be deleted while its facts remain.
- A three-month ad-level backfill (2026-05-01..2026-07-31, 146,829 rows) took
  ~44 seconds end to end and returned a single CSV shard.
- Rate limits are 60 export creations/minute and 100 requests/second on the
  result-poll and discovery endpoints — far above anything this ingest does.
