# URL-Matched Meta Spend Runbook

URL-matched Meta spend maps Meta ad creative destination URLs to the dashboard
grain used by `daily_ad_performance`. NC-10 is the first registered mapping:

| Destination URL                  | Channel | Country | Product      | Label                  |
| -------------------------------- | ------- | ------- | ------------ | ---------------------- |
| `https://amazon.beautyco.example/nc10` | `meta`  | `USA`   | `neck_cream` | `NC-10 / 4 Neck Cream` |

This does not create a new dashboard table. NC-10 spend is written to the
existing `Meta USA · Neck Cream` bucket (`meta-usa-neck`) as
`meta / USA / neck_cream`.

## How matching works

1. Meta ad-level insights are fetched for a date window.
2. Spend-bearing ads have their creative payloads inspected for destination URL
   fields such as `link`, `url`, `website_url`, `object_url`, and
   `template_url`.
3. Candidate URLs are normalized by removing query strings and hashes and by
   trimming a trailing slash from non-root paths.
4. The normalized URL is matched against `destination_url_mappings`.
5. Ads that match exactly one `(channel, country, product)` bucket are
   aggregated by day and upserted into `daily_ad_performance`.

Path identity remains exact: `/nc10` and `/nc100` are different mappings.
Campaign, ad set, and ad names are audit metadata only for this ingest path;
the destination URL registry is the canonical bridge.

## Manage mappings

Use the protected URL mapping admin page at `/admin/url-mappings` for normal
mapping changes. Source-controlled seed rows are bootstrap data only; do not add
or correct operational mappings with one-off ingest logic or ad hoc database
updates.

Operators with an `admin` or `marketer` Clerk access scope can:

- Create a mapping by entering the destination URL, channel, country, product,
  label, optional notes, and a change reason.
- Edit a mapping's URL, dashboard bucket, label, or notes.
- Disable a mapping so future ingest runs ignore it without deleting its audit
  history.
- Restore a disabled mapping to active status.
- Restore from a recent snapshot when a prior version should become the active
  mapping again.

Preview deployments allow any signed-in reviewer to mutate URL mappings because
each Vercel preview is connected to its own Neon database copy for stakeholder
review. The production `DATABASE_URL` is scoped only to the production
deployment, so production deployments continue to require an `admin` or
`marketer` access scope from Clerk session claims.

The page normalizes submitted URLs with the same behavior used by ingest:
queries and hashes are removed, and trailing slashes are trimmed from non-root
paths. It also requires known channel, country, and product lookup values, and
rejects duplicate normalized destination URLs.

Each mutation captures the Clerk user ID, email when available, timestamp,
operation, and change reason. Snapshot history is append-only from an operator's
point of view. Restoring a snapshot creates a new active mapping version and a
new snapshot event rather than editing the old snapshot.

The admin page uses optimistic concurrency control. If another operator saves a
mapping first, the action returns a conflict instead of overwriting the newer
version. Review the latest saved mapping, then either discard the draft or
reapply the intended change against the new version.

## Review coverage and alerts

Use the coverage review section on `/admin/url-mappings` after every Meta URL
spend ingest run and before deciding dashboard spend is complete. The page
summarizes the latest successful diagnostic run for each date in the selected
window, grouped by destination URL.

The coverage warning banner calls out URL rows that need operator follow-up:

- `Unmapped spend`: spend-bearing destination URLs have no active product
  mapping. Create or restore a product mapping, then rerun the smallest affected
  date window.
- `Coverage needs review`: destination URLs have ambiguous mappings, stale
  ad-group keys, multiple ad-name tracking codes, missing destination URLs, or
  unconfirmed PR/article/influencer signals. Review the row reasons before
  changing mappings.
- `Product-only coverage`: destination URLs can write product-level spend but
  have no ad-group bucket for Attribution joins. Add or correct an ad-group URL
  mapping when ad-group reporting should join to Attribution revenue.
- `Coverage review truncated`: narrow the date range or search before treating
  the visible row set as complete.
- `No coverage diagnostics`: run or rerun Meta URL spend ingest for the window
  before treating coverage as clean.

The Meta URL spend cron response also returns a `coverageAlert` summary. Manual
CLI runs print the same warning codes in the final `coverageWarnings=...` field.
Treat `none` as clean for the ingest statistics, not as proof that every
business decision is final; still inspect the admin review when new campaigns,
landing pages, PR traffic, or marketer questions are involved.

Status meanings on the coverage table:

- `Mapped`: the URL has product-level and ad-group-level coverage for the
  selected window.
- `Intentionally separate`: the URL is mapped as separate PR or article
  traffic that should not roll into a main campaign bucket. This status is
  not the right treatment for marketing-confirmed Amazon ADVT influencer
  URLs with their own Attribution links — those roll into product totals
  and MER under a dedicated influencer canonical ad-group key (see the
  Amazon ADVT influencer URL section below).
- `Product mapped only`: product-level dashboard spend can be written, but the
  URL does not join to a canonical Attribution ad-group key.
- `Unmapped`: the URL had spend but no active product mapping.
- `Needs review`: the URL has an ambiguous, stale-key, shared-code, missing-URL,
  or unconfirmed separate-traffic signal.

Ask marketers for exports that include enough fields to identify both the
traffic and the intended reporting bucket:

- Date.
- Campaign name and campaign ID.
- Ad set name and ad set ID.
- Ad name and ad ID.
- Destination URL or landing page URL.
- Spend, impressions, clicks, outbound clicks, and landing page views.
- Any tracking code, article, PR, influencer, or test notes that explain why
  traffic should stay separate from the main product campaign.

Create or update a product mapping when a spend-bearing URL belongs in a
dashboard product bucket and the destination URL is the confirmed source of
truth. Create or update an ad-group URL mapping when that same URL should also
roll into a canonical Amazon Attribution campaign/ad-group bucket. Keep traffic
separate when marketing confirms PR, article, or other non-main campaign
treatment; do not merge it into a main TOF/BOF bucket just because it
eventually routes to Amazon.

Influencer traffic needs the distinction this repo settled in 2026-08:
marketing-confirmed Amazon ADVT influencer URLs with their own Attribution
links are neither "intentionally separate" nor merged into a standard TOF/BOF
key. They roll into the regular `meta / USA / <product>` product bucket (so
their spend counts in product totals and MER) under a dedicated influencer
canonical ad-group key whose label carries a whole-word `INFLUENCER` token.
The Attribution dashboard aggregates those keys into a reporting-only
Influencer bucket. Only unconfirmed influencer-looking URLs, or influencer
traffic marketing explicitly wants outside product totals, stay separate.

Run a backfill after any mapping change that should affect already-ingested
dates. Pick the smallest defensible window from the first affected spend date,
campaign launch date, or last known correct mapping date, and document the
window, URLs, bucket decisions, and any intentionally ignored ad-name tracking
codes in the operator note or MR.

## Reconcile Intelligems URL tests

CRO split tests that send one Meta control URL to multiple landing-page
variants are reconciled automatically after a successful Intelligems sync when
the rollout flag is enabled. The initial cohort is limited to started or ended
`content/url` experiences whose lifecycle overlaps July 2026 in Pacific time.
The automatic path requires one control, at least one variant, an exact
control/master Meta mapping, stored live evidence for every effective member,
and exact crosswalk-backed reporting identities. It never fetches landing pages
during reconciliation and never changes a test with a recorded winner.

There is no manual CRO test entry or edit workflow. The legacy
`/admin/cro-split-tests` URL redirects back to Intelligems URL tests so stale
bookmarks cannot open the old editor. The protected
`/admin/intelligems-url-tests` page shows the July dry-run classification,
effective control URL, last successful live capture, crosswalk/report identity
status, effective disposition and audit count, latest reconciliation outcome,
notification state, and typed block reason. The existing manual reconcile
button remains an operator retry path while rollout is observed.

Run the bounded read-only dev classification with:

```bash
bws run --shell /bin/bash -- 'pnpm intelligems:reconciliation:rollout'
```

The output lists every stable candidate ID and candidate, eligible, excluded,
ignored, and blocked totals. It does not refresh the crosswalk, write an
automation attempt, change a disposition, or mutate a CRO row. To record the
approved five Shopify-funnel exclusions and dev installation ignore in the
disposable dev database, add `--apply-dispositions`. The apply mode preflights
all six stable IDs and expected names, appends only missing policy rows, and
refuses to overwrite any audited operator override.

For production rollout:

1. Configure the dedicated Slack webhook and HTTPS internal review URL
   documented in `docs/secrets.md`; leave automation disabled.
2. Run
   `pnpm intelligems:reconciliation:rollout:prod --apply-dispositions`, provide
   the production URL through the hidden prompt, and type `WRITE PROD`.
3. Approve the printed stable IDs and counts. The expected policy portion is
   five excluded and one ignored; ended Amazon experiences without immutable
   live evidence remain blocked.
4. Set `INTELLIGEMS_AUTO_RECONCILIATION_ENABLED=1`, observe one scheduled
   cycle, and check `/admin/intelligems-url-tests`, `/attribution`, the attempt
   ledger, and the configured Slack channel before leaving the flag enabled.

An operator may reset an explicit ignore or exclusion to `default` from the
expanded experience evidence panel. The form requires a reason and explicit
confirmation and appends a user-attributed audit row. It does not reconcile
immediately; the next enabled cycle reevaluates stored evidence. Never use the
policy seeder to reverse an override, and never fetch a current page to rescue
an ended experience with `missing_live_evidence`.

Each derived test captures the normalized control URL, product, channel, active
date window, status, split notes, preserved operational notes, and an audit
change reason. Each member captures whether it is the control or a variant, its
normalized destination URL, split percentage when known, and the exact Amazon
Attribution campaign and ad-group names resolved from Meta mappings and
reporting. Valid reporting rows require exactly one control member, at least
one variant member, and complete campaign/ad-group names.

The attribution dashboard surfaces active and completed CRO tests in the
summary view for the selected month. Each test card shows the status, winner
state, selected-month coverage, control URL spend, and member revenue that
includes BRB. The reporting model keeps all Meta spend attached to the control
URL and combines BRB-inclusive Amazon Attribution revenue from the control and
variant members.

The ad-group detail view remains scoped to the selected campaign table, but it
does load lightweight Intelligems-derived control/variant annotations. When the
selected ad group belongs to a synced Intelligems URL test, the detail panel
shows the test name, member role, and status from Intelligems plus the matching
Meta ad-group URL mapping. Variant rows should still be read as BRB-inclusive
Attribution revenue without allocated spend; spend stays on the control URL
mapping.

CRO test windows are date-bounded by the Intelligems lifecycle. If marketing
pushes a winning variant URL after a test ends, update the Intelligems
configuration and the normal URL mappings for the new operational state, then
reconcile again. Historical dashboard results should continue to describe the
control URL and exact Amazon Attribution members that were active during the
original window. A later Intelligems test that reuses historical URLs should
create a new derived CRO reporting row when the date windows do not overlap.

## Source-controlled seed rows

Keep seed rows limited to canonical bootstrap mappings that should exist when a
new environment is initialized. Seeds live in `app/lib/db/seed-data.ts`, with
Meta ad-group-derived rows built from
`app/lib/db/meta-ad-group-url-mapping-seeds.ts`.

Meta ad-group URL seeds can include dated versions for the same destination URL
because `effective_from` is part of the primary key. The ingest selects the
latest mapping effective on the ad date, so a new dated seed row can correct
future ad-group joins without rewriting older windows.

Run seeds only when initializing or repairing an environment:

```bash
pnpm db:seed
pnpm db:seed:prod
```

The seed is idempotent for existing destination URLs because it uses
`onConflictDoNothing()`. Seed reruns do not overwrite labels, notes, bucket
assignments, status, or audit fields on rows that already exist in Postgres.

For Meta ad-group URL mappings, seed reruns insert a new dated row only when the
`channel_slug`, `destination_url`, and `effective_from` tuple does not already
exist. Use a new `effective_from` date for confirmed campaign-key changes that
should coexist with earlier history.

## Daily automation (Vercel Cron)

Vercel invokes `/api/cron/meta-url-spend-ingest` daily at `14:00 UTC`
(`07:00 PDT` / `06:00 PST`) as configured in
[`vercel.json`](../vercel.json). This follows the `13:30 UTC` Amazon
Attribution ingest and uses the normal trailing seven marketplace-local day
window. The ingest is idempotent for the rows it resolves, so daily runs safely
restate the recent window as Meta reporting settles.

The route requires the same Production-scoped `CRON_SECRET`, `INGEST_TARGET`,
`DATABASE_URL`, and Meta API environment variables as the production ingest
wrapper. It fails closed when `CRON_SECRET` is unset or invalid. Check the
resulting `ingest_runs` row and the URL mapping coverage review after a failed
run or when its `coverageAlert` reports warnings.

## Run backfills

Local/dev backfill:

```bash
pnpm meta:url-spend:ingest --since 2026-05-01 --until 2026-05-31
```

Production backfill:

```bash
pnpm meta:url-spend:ingest:prod --since 2026-05-01 --until 2026-05-31
```

The prod wrapper prompts for the production `DATABASE_URL` with hidden input,
sets `INGEST_TARGET=prod`, and runs the same production safety gate used by the
Amazon ingest scripts. Do not persist production database URLs in `.env` files.

When no explicit window is supplied, the current default is the trailing seven
marketplace-local days. Prefer explicit windows for reruns so the operator and
reviewer can see exactly what will be rewritten.

Each successful run upserts the matched `ad_spend`, `impressions`, and `clicks`
for the `(date, channel, country, product)` key. Re-running the same window is
idempotent for the matched aggregate produced by that run.

Ad-group spend is also idempotent for URL remaps when the rerun source rows
successfully resolve to one current ad-group mapping. If a destination URL has
older effective ad-group mappings for the same ad date, the ingest deletes the
superseded `(date, channel, canonical_ad_group_key)` rows in the same commit
batch that writes the corrected current ad-group aggregate. The cleanup is
scoped to the rerun's source rows, date, channel, and superseded canonical keys;
it does not sweep dates without current source spend and it does not delete
unrelated keys.

Run a backfill after creating or restoring a mapping when the URL already had
Meta spend during prior dates that should be included on the dashboard. Also run
a backfill after changing a mapping's channel, country, or product so the
affected date window is rewritten into the intended bucket. Use the campaign
launch date, first skipped ingest date, or last known correct mapping date to
choose the smallest defensible window.

For Intelligems-derived CRO reporting, run or rerun the Meta URL spend ingest
for the smallest test-overlapping date window after creating the control URL
mapping or after correcting its bucket. CRO reporting reads the same
`daily_ad_group_performance` spend rows as normal URL-matched reporting and
combines them with already ingested Amazon Attribution revenue. If Meta
campaign or ad-group mappings were corrected, rerun Amazon Attribution ingest
only when the underlying Attribution facts are missing or stale; otherwise the
dashboard rejoins the existing facts on the next request.

Disabling a mapping only affects future matching. It does not remove previously
written `daily_ad_performance` rows. If a disabled or corrected mapping means
historical spend should move or disappear, handle that as an explicit backfill
or data correction and document the affected window in the MR or operator note.

### June 2026 Eye Gel correction

Marketing confirmed the June 1-10, 2026 Eye Gel Meta spend should use the
destination URL as the source of truth when ad names contain conflicting
tracking codes. Source-controlled seeds add June 1, 2026 effective ad-group
rows for these operational decisions:

| Destination URL                            | Product bucket         | Ad-group bucket                                                    | Notes                                                                  |
| ------------------------------------------ | ---------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| `https://amazon.beautyco.example/eg10`           | `meta / USA / eye_gel` | `EYEGEL_META_USA_20260324\|TOF_ENGLISH_5 REASONS WHY` / `EGTE4002` | Ignore conflicting `EGTE4004` ad-name references for this URL.         |
| `https://amazon.beautyco.example/eg10-5-reasons` | `meta / USA / eye_gel` | `EYEGEL_META_USA_20260324\|TOF_ENGLISH_5 REASONS WHY` / `EGTE4002` | New registered URL; rolls into the same main Eye Gel bucket as `eg10`. |
| `https://amazon.beautyco.example/eg41-amazon`    | `meta / USA / eye_gel` | `EYEGEL_META_USA_20260324\|BOF_ENGLISH_CSC` / `EGBE4001`           | BOF / CSC traffic.                                                     |

The US Magazine article traffic from this same review should stay separate
from the main Eye Gel TOF and BOF buckets. Do not map that article URL to
`EGTE4002` or `EGBE4001`; create a separate product-level or ad-group-level
mapping only after the exact article URL and durable reporting bucket are
confirmed.

After the mappings exist in the target environment, rerun the smallest
confirmed spend window in local or dev environments to verify the mapping
shape:

```bash
pnpm meta:url-spend:ingest --since 2026-06-01 --until 2026-06-10
```

The June 1-10, 2026 Eye Gel production repair should run as a normal explicit
backfill now that stale ad-group cleanup is part of the Meta URL spend commit
path. The rerun should write the corrected current Eye Gel ad-group aggregates
and delete superseded old-key rows for the source rows it successfully remaps.
Record the before/after product-level totals, ad-group keys, and any remaining
article or separate-traffic exclusions in the operator note or MR.

Do not extend this backfill earlier than June 1, 2026 for
`eg10-5-reasons` unless marketing or source exports confirm the URL's earlier
spend and intended reporting bucket. Product URL mappings are not date-scoped,
so an earlier backfill would write product-level Eye Gel spend even though the
ad-group mapping intentionally starts on June 1, 2026.

Post-run checks should confirm that Eye Gel product-level Meta spend appears in
`daily_ad_performance` for June 1-10, 2026, `eg10` and `eg10-5-reasons` ad-group
spend rolls into `EGTE4002`, `eg41-amazon` ad-group spend rolls into
`EGBE4001`, and article traffic remains outside the main Eye Gel buckets.

### August 2026 Amazon ADVT influencer URLs

Marketing confirmed eight influencer landing pages that are exclusively
influencer traffic, each with its own Amazon Attribution link. Their
source-controlled ad-group seeds map each URL into its regular
`meta / USA / <product>` product bucket and a dedicated influencer canonical
ad-group key (`…_INFLUENCER` / `…_INFLUENCER_20% OFF`); see
`app/lib/db/meta-ad-group-url-mapping-seeds.ts` for the exact identities.
Effective dates are evidence-backed: `2026-07-24` for the two neck cream
URLs (first spend-bearing diagnostics date, well past Meta's reporting
settlement), `2026-07-23` for the arm and belly cream URLs (no observed Meta
spend at seeding time; first Attribution ad-group appearance), and
`2026-07-27` for the two Eye Gel URLs. Eye Gel's first observed spend was
`2026-08-04`, still inside Meta's multi-day settlement window at review
time, so its rows also use the first Attribution ad-group appearance —
later settlement can restate spend onto days the ingest would otherwise
exclude as before `effective_from`.

Two operational caveats:

- The destination URL is the source of truth for these mappings. The Meta ad
  names behind the influencer URLs carry stale main-campaign tracking codes
  (for example `EGTE4002`/`EGBE4001` on the influencer Eye Gel ads), the same
  conflict shape as the June 2026 Eye Gel correction above. Ignore those
  ad-name codes.
- The coverage review will keep raising the unconfirmed separate-traffic
  signal for these URLs because `influencer` appears in the URL itself. For
  these eight mappings that reason is expected noise, not an action item;
  marketing confirmed they belong in product totals.

Attribution also reports a ninth influencer ad group,
`BOF_ENGLISH_CSC_INFLUENCER_NCBE10024` (canonical key
`NECKCREAM_META_USA_20260203|BOF_ENGLISH_CSC_INFLUENCER`). Neither Meta URL
diagnostics nor the source workbook shows any destination URL for it, so it
has no URL mapping: its Attribution revenue appears in the dashboard
Influencer bucket without matched spend. Do not attach `NCBE10024` to one of
the eight URLs without exact destination-URL evidence.

## Investigate unmapped spend

You may not have to go looking first. A destination URL carrying $100 or more of
unmapped spend over the last fourteen days raises a mapping proposal in Slack
after the scheduled run, with a drafted bucket where one can be derived from the
URL and a link straight to that row's coverage evidence — see
[`docs/mapping-triage.md`](./mapping-triage.md). Approving a proposal still means
creating the mapping here, by hand, as below.

The ingest logs one line per skipped spend-bearing ad:

```text
[meta-url-spend-ingest] skipped unmapped spend ad_id=... campaign_id=... date=... spend=...
```

The final summary also reports `unmappedSpendBearingAds` and
`ambiguousSpendBearingAds`:

```text
[meta-url-spend-ingest] DONE. ingest_runs.id=... status=succeeded rowsWritten=... matchedAds=... unmappedSpendBearingAds=... ambiguousSpendBearingAds=... window=...
```

Use the logged `ad_id` to inspect the Meta creative destination URLs, normalize
the intended URL with the same rules above, and create or restore a mapping in
`/admin/url-mappings` when the URL belongs in a dashboard bucket. If a creative
matches more than one active bucket, the ad is skipped as ambiguous; resolve
that by making the creative or registry mapping unambiguous before rerunning the
window.

Prefer the coverage review page over server logs for routine operations. Logs
are still useful for tracing a specific ad ID or request failure, but the
diagnostic table and warning banner are the durable audit surface for coverage
status, review reasons, spend, clicks, and mapping follow-up.

## Quick checks

- NC-10 should resolve to `meta / USA / neck_cream`.
- `https://amazon.beautyco.example/nc10?utm_source=meta#x` should match
  `https://amazon.beautyco.example/nc10`.
- `https://amazon.beautyco.example/nc10/` should match
  `https://amazon.beautyco.example/nc10`.
- `https://amazon.beautyco.example/nc100` should not match NC-10.
