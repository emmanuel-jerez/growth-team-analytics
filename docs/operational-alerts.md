# Operational alerts

An interrupt channel for scheduled jobs that fail. A healthy day produces no
messages at all; that silence is the design, not an outage.

Alerts post to the private Slack channel named by
`OPERATIONAL_ALERTS_SLACK_CHANNEL_ID`. Channel membership is the access-control
boundary for revenue figures, so the channel must stay private — see
[`docs/claude-tag.md`](./claude-tag.md).

This page covers failures. The same channel and the same three credentials also
carry mapping proposals for unmapped Meta spend, which are a different kind of
message about a job that succeeded — see
[`docs/mapping-triage.md`](./mapping-triage.md).

## What fires

Every scheduled job in the [Scheduled jobs](./AGENTS.md#scheduled-jobs) table.
The blast radius each one claims is a fixed value in
`app/lib/operational-alerts/alert-classification.ts`, not something decided at
posting time.

| Source                        | MER-critical | Surfaces the failure degrades                                  |
| ----------------------------- | ------------ | -------------------------------------------------------------- |
| `amazon_spapi`                | yes          | Amazon Revenue Dashboard, MER numerator, Unit Demand Dashboard |
| `amazon_attribution`          | yes          | Attribution dashboard, per-ad-group ROAS, Brand Referral Bonus |
| `meta_ads`                    | yes          | Attribution dashboard spend, MER denominator, Coverage review  |
| Meta system-user token poll   | yes          | Meta URL-matched spend ingest, MER denominator                 |
| `amazon_attribution_products` | no           | Attribution Products report                                    |
| `intelligems`                 | no           | Intelligems URL Tests, automatic split-test reconciliation     |
| `northbeam`                   | no           | Northbeam ad-level attribution data                            |

`northbeam` claims the narrowest blast radius here, and the entry says so on
purpose: nothing on any page, KPI, or agent tool reads that table yet, so a
failed night costs a day of ad-level attribution history and no number anyone
is looking at. Widen it when a reader exists.

The MER-critical split is deliberately the same one the data-health watchdog
applies in `agent-definitions/data-health-watchdog.ts`.

## What an alert is allowed to say

- **Never upstream error text.** `ingest_runs.error_message`, response payloads,
  and stack traces stay server-side. An alert carries a code-assigned category
  slug (`upstream_auth_rejected`, `upstream_api_error`,
  `campaign_name_unparsed`, `run_deadline_exceeded`, `unclassified_failure`)
  resolved from the error's class name, never from its message.
- **Never a MER direction nobody computed.** The named surfaces say which side
  of the ratio lost data. They do not claim the number moved up or down: a date
  with no rows reads as missing rather than as a wrong figure.
- **Never a predicted recovery.** See below.

The sentence itself is written by one Claude call from those code-assigned
facts. If the key is missing, the API fails, the model refuses, or the sentence
breaks the narration contract, the alert still posts — assembled by code.

## Which dates an incident is about

Not the whole window the failed run attempted. Amazon and Meta restate a
trailing seven days, so most of a failed window already holds data from earlier
runs; what the failure actually cost is the dates no successful run had reached
yet, usually a single day. That is what the incident records, and it is why a
recovery can be observed at all: the scheduled windows slide forward daily, so
a later run is never a superset of the failed one.

## Recovery is observed, never predicted

Every successful run checks whether it wrote the dates an open incident recorded
as missing, and replies **inside that incident's own thread**:

- **Recovered** — the run covered all of them. The incident closes.
- **Partly recovered** — the run covered the recent ones, but the source had
  been failing for longer than its restatement window, so the oldest dates have
  fallen out of every future scheduled window. The reply names those dates and
  says they need a manual backfill; the incident closes as `dismissed` rather
  than claiming a recovery that did not happen. Backfill instructions live in
  [`docs/meta-url-matched-spend-runbook.md`](./meta-url-matched-spend-runbook.md)
  for Meta and in each ingest's `--since` / `--until` CLI path otherwise.
- **Not recovered** — the run's window starts after the missing dates entirely,
  so it gave none of them back and no scheduled run ever will. The incident
  closes the same way, saying so. This is the ordinary outcome for the
  Intelligems sync, which covers one snapshot date at a time: a missed date is
  already behind the next run.

Only "the run has not reached those dates yet" leaves an incident open, and that
one resolves itself as the windows move forward. This matters more than it
looks: an open incident is what suppresses the next top-level alert for its
source, so an incident with no way to close would take that source's alerting
down with it.

A source that fails again while its incident is open does not open a second
incident or post a second top-level alert. It replies in the existing thread —
unless that thread cannot be reached, because the opening alert never landed or
alerts have since moved channel, in which case the incident is announced again
from the top. Silence there would be the worst outcome available: an open
incident suppresses the next top-level alert, so one failed delivery would mute
that source until something else closed the incident.

## Reading this channel alongside the watchdog verdict

The data-health watchdog posts a daily TRUST / CAUTION / DO NOT TRUST verdict to
the same channel at 15:00 UTC. The two speak about the same subject from
different vantage points and neither supersedes the other:

- The **verdict** is a daily judgment over current ingest state. It says whether
  today's dashboard numbers can be trusted.
- An **alert** is an event. It fires within minutes of a failure and its thread
  is the only place recovery of that specific failure is confirmed.

A TRUST verdict landing after an alert is not a recovery notice for it. Trust
the thread. The two agree on blast radius by construction — the MER-critical
split above is the watchdog's own — so a non-MER failure that the watchdog
scopes to a report will never arrive here dressed as a revenue emergency.

## Configuration

Three values, all provisioned outside the repository:

| Name                                   | Where                 | Notes                                                 |
| -------------------------------------- | --------------------- | ----------------------------------------------------- |
| `OPERATIONAL_ALERTS_SLACK_BOT_TOKEN`   | BWS + Vercel env      | Not the managed agents' token. Bot must be in-channel |
| `OPERATIONAL_ALERTS_SLACK_CHANNEL_ID`  | `.env.local` + Vercel | Non-secret. Must name a private channel               |
| `OPERATIONAL_ALERTS_ANTHROPIC_API_KEY` | BWS + Vercel env      | Not the control-plane key                             |

Until the Slack pair exists, incidents are still recorded in the ledger and
nothing is posted; the log says so on each attempt. Until the Anthropic key
exists, alerts post the code-assembled sentence. See
[`docs/secrets.md`](./secrets.md).

The bot posting here is a separate Slack app from `@growthanalytics`, so
`chat.postMessage` returns `not_in_channel` until it is invited to the channel.
That is the first thing to check if incidents are being recorded but nothing
appears.
