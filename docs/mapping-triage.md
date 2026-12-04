# Mapping triage

Unmapped Meta spend gets a drafted, evidenced proposal in Slack instead of
waiting for somebody to open the coverage page. It is the second consumer of the
operational incident ledger, and it shares the channel, the credentials, and the
"silent when healthy" rule with
[`docs/operational-alerts.md`](./operational-alerts.md).

Triage runs inside the Meta URL-matched spend cron's success path
(`/api/cron/meta-url-spend-ingest`, 14:00 UTC). A manual ingest run from the CLI
does not raise proposals, which keeps a backfill from posting a batch about dates
it is in the middle of repairing.

## Why this matters more than it looks

A destination URL with no active product mapping has its spend skipped **before**
it reaches `daily_ad_performance`. That spend never enters the MER denominator,
so reported MER reads better than reality — the failure is silent and it flatters
us. This is the one condition triage acts on; a URL that is product-mapped but
has no ad-group mapping is already in the denominator and is a different problem
with a different direction (see invariant 6 and `docs/AGENTS.md`).

## What gets proposed

Read over the **fourteen days ending on the last date the run restated** — the
coverage-review page's own default lookback, so a proposal covers exactly what an
operator sees when they follow its link. A coverage row joins a batch when all of
these hold:

- its coverage status is `unmapped`, not `needs_review` or
  `product_mapped_only`;
- it has a normalized destination URL, so a mapping could exist for it;
- **$100 or more** of unmapped spend in the window;
- it is still unmapped right now, not merely unmapped on some day in the window;
- no unsettled proposal already named it;
- no earlier proposal — settled or not — already reported it through a date this
  recent. A URL comes back only when it has unmapped spend later than the last
  proposal about it covered.

That last rule is what makes this **said once**. Suppressing only while a
proposal is unsettled would not be enough, because closing a proposal frees its
URLs again: a URL whose spend has stopped would be closed and re-proposed on
every run for a week. What a proposal reported is remembered through its ledger
row, whatever status that row reaches.

Two details of that memory are worth knowing. A proposal that never reached Slack
does not count as said — a row with no thread told nobody anything, and letting it
suppress would turn the ledger write into the reason a bleeding URL stays quiet.
And the memory is per proposal, not per row: every URL a proposal named is
credited through the batch's last date, so in a batch mixing a stopped URL with an
active one, late-arriving spend for the stopped URL inside that gap waits until it
passes the batch's end.

Spend the ingest will no longer restate is still proposed — once. The money is
missing from the MER denominator either way, and mapping the URL still covers it
if the creative resumes. What changes is the claim the message makes: instead of
promising a recapture, it says approving the mapping covers the URL from here on
and that recovering the spend itself needs a manual backfill. "No longer restate"
means strictly after the first date the finished run covered: the window slides a
day per run, so that date is the last one it will ever see. A proposal raised
about dates that had already aged out gets the same restatement window's worth of
time to be answered, counted from when it was posted rather than from the dates
it names, so it is never closed the day after it is raised.

A batch names at most **three** URLs, highest spend first. Slack truncates a
message at 3000 characters and a proposal that lost its last evidence link would
be worse than one naming fewer URLs. Nothing is dropped by the cap: a URL left
out is not covered by an unsettled proposal, so the next run proposes it.

The threshold is calibrated, not round. Two weeks of Meta URL-matched spend runs
to roughly a quarter of a million dollars across about twenty destination URLs,
and the unmapped residue on a healthy day is tens of dollars — a stray ad rather
than a missing mapping. The real gap that prompted this work was a new creative
URL carrying about $2,500.

## Where a drafted mapping comes from

From the destination URL, and only from it. An already-mapped URL that is a
**prefix of the unmapped one at a non-alphanumeric boundary** supplies the
channel, country, and product: `…/nc10` is mapped to `meta / USA / neck_cream`,
so `…/nc10-reset` is drafted as the same bucket. The boundary is what keeps
`…/nc10` from claiming `…/nc100`, the non-match
[`docs/meta-url-matched-spend-runbook.md`](./meta-url-matched-spend-runbook.md)
calls out.

Reading the product out of the campaign name was tried and rejected against live
data. Every Meta campaign name currently carrying Amazon-click spend looks like
`BOF - NeckC - Amazon - USA - CBO - NECK PIXEL EVENT`, which is not the
documented "FB Report Campaign Name" form and which the Meta campaign parser
drops by design (`docs/campaign-naming-grammar.md`, edge case 3). A drafting rule
built on that parser would abstain on every real row.

Confidence has two values and both are earned:

| Confidence | What corroborates it                                               | What approving it restores                     |
| ---------- | ------------------------------------------------------------------ | ---------------------------------------------- |
| `high`     | A product mapping **and** an ad-group mapping for the same product | MER denominator and Attribution join           |
| `medium`   | Only the product mapping                                           | MER denominator; URL stays product-mapped only |

**The assistant abstains rather than guessing.** No mapped URL is a prefix, or
several are and they disagree about the product: the proposal says so and names
no bucket. The URL matcher itself stays exact-match — the prefix rule drafts
suggestions for a human and never decides a match.

## What a proposal is allowed to say

- The lead sentence is written by one Claude call from code-assigned facts, and
  those facts carry the coverage condition, so the narration contract rejects any
  sentence claiming MER is unaffected. If the key is missing, the API fails, the
  model refuses, or the sentence breaks the contract, the proposal still posts
  with a sentence code assembled.
- Everything under the lead sentence is code-assembled: the spend, the dates, the
  ad count, the drafted bucket or the reason there is none, and a deep link to
  that row's evidence page.
- **No write path.** Approving means creating the mapping in URL Mappings, which
  stays limited to `admin` and `marketer` accounts. The assistant drafts and
  links; it never mutates a mapping.

## How a proposal ends

Every proposal settles, and each ending is observed rather than predicted.

| Ending                                                | Status             | What the thread reply says                                                  |
| ----------------------------------------------------- | ------------------ | --------------------------------------------------------------------------- |
| Every URL mapped, and a run restated all its dates    | `applied`          | Recaptured, naming the dates now in the MER denominator                     |
| Every URL mapped, but a run restated only later dates | `applied`          | Partly recaptured; the older dates need a manual backfill                   |
| Every URL mapped after its dates aged out entirely    | `applied`          | Mapping applied, spend not recaptured; those dates need a manual backfill   |
| Nobody acted, and the dates aged out of every window  | `dismissed`        | Closing unanswered; a fresh proposal follows if the URLs are still spending |
| Anything else                                         | `proposal_pending` | Nothing. It waits.                                                          |

Two things follow from that table and are worth stating plainly:

- **`applied` is a claim about the proposal, not about data completeness.** It
  means the mapping exists. Whether every dollar came back is what the reply
  says.
- **A proposal has to be able to close unanswered.** Its dates stop being
  recoverable, and an incident that waits forever is not a record of anything.
  Ageing out is what closes it, which for Meta's seven-day restatement window
  happens about a week after the spend does — or a week after the proposal was
  posted, whichever is later. Closing no longer decides whether the URL can be
  proposed again; what the proposal reported does. So "a fresh proposal follows if
  the URLs are still spending" means exactly that: still spending on dates no
  proposal has named.

Resolving a URL with a mapping _exception_ (reviewed, override, or exclude)
rather than a mapping does not settle its proposal: the settlement signal is an
active product mapping. The proposal closes unanswered when its dates age out,
which is honest but slower than it could be.

## Configuration

Nothing of its own. Triage uses the same three values as operational alerts —
`OPERATIONAL_ALERTS_SLACK_BOT_TOKEN`, `OPERATIONAL_ALERTS_SLACK_CHANNEL_ID`, and
`OPERATIONAL_ALERTS_ANTHROPIC_API_KEY` — and degrades the same way: without the
Slack pair a proposal is recorded in the ledger and nothing is posted, and
without the Anthropic key it posts a code-assembled sentence.

The deep links point at the production app origin, which is checked in as a
literal beside the same value in `agent-definitions/delivery-config.ts` and
pinned to it by a test.

## Known limits

- **Only the product-unmapped condition.** Ambiguous product mappings and
  ad-group gaps are visible on the coverage page and in the ingest's own coverage
  alert, but they raise no proposal.
- **No operator surface for the ledger.** A proposal whose Slack post never
  landed is only visible through a direct database query, the same gap the
  ingest alerts have.
