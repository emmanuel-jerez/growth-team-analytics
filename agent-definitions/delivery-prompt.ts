/**
 * Shared system-prompt fragment teaching a Managed Agent to deliver its report
 * to Slack as Block Kit and, for the monitored agent, to check in with Sentry
 * Crons afterwards (plan: Claude agents initiative, MR 3).
 *
 * Delivery is the agent's own responsibility: a scheduled session's final
 * message is not sent anywhere. Nothing reads it, so an agent that only
 * "produces" a brief has produced nothing.
 *
 * The reports go to a channel people skim on a phone before standup, so layout
 * is not decoration — a topline buried in the fourth paragraph of a text blob
 * is a topline nobody reads. Block Kit gives headers, two-column field grids,
 * real tables, and native charts, and every one of them degrades to the `text`
 * fallback if Slack rejects the payload, which is why the fallback is built up
 * front rather than reconstructed after a failure.
 *
 * The vocabulary taught here is deliberately narrower than the Block Kit
 * reference. Newer blocks were checked against docs.slack.dev and excluded on
 * purpose: `alert` is modals-only; `card`, `carousel`, `container`, `plan`,
 * and `task_card` document no `chat.postMessage` support; `data_table` is the
 * interactive sibling of `table` with unstated message support; `markdown` is
 * an AI-app translation layer whose output shape Slack rewrites. An
 * unattended agent that guesses wrong posts nothing, so only blocks verified
 * to work in bot messages belong in this prompt.
 */

import {
  SLACK_BOT_TOKEN_SECRET_NAME,
  SLACK_CHANNEL_ID,
  SLACK_POST_MESSAGE_URL,
} from "./delivery-config";

/**
 * Which block skeleton the agent is given. The two reports answer different
 * questions — one carries numbers over time, the other a single verdict about
 * whether those numbers can be trusted — so a shared layout would serve
 * neither.
 */
export type ReportLayout = "brief" | "verdict";

export interface DeliveryPromptOptions {
  /**
   * Sentry Crons check-in URL, without a query string. Omit for agents that
   * are not covered by a monitor — the quota allows exactly one.
   */
  checkInUrl?: string;
  /** Block skeleton to teach. Defaults to the numbers-over-time `brief`. */
  layout?: ReportLayout;
}

/**
 * Worked example for a numbers report. Deliberately concrete: an agent given
 * an abstract description of a field grid produces a section per number, which
 * is the wall of text this replaces.
 */
const BRIEF_LAYOUT_EXAMPLE = `[
  {
    "type": "header",
    "text": { "type": "plain_text", "text": "Growth Brief — week ending Sat Aug 8", "emoji": true }
  },
  {
    "type": "section",
    "text": { "type": "mrkdwn", "text": "Amazon revenue reached $442,461 in the week ending *Sat 2026-08-08*, up 7.2% on the week before, while mapped Meta/USA spend rose only 4.9% — so efficiency improved to 3.53. Attributed revenue was roughly flat, so most of the lift is non-attributed." },
    "expand": true
  },
  {
    "type": "context",
    "elements": [
      { "type": "mrkdwn", "text": "*Reporting week:* Sun 2026-08-02 – Sat 2026-08-08  ·  ends D-2, the normal lag  ·  the last 2 days are inside Amazon's ~72h restatement window, so revenue may still move" }
    ]
  },
  {
    "type": "section",
    "fields": [
      { "type": "mrkdwn", "text": "*Amazon revenue*\\n$442,461  :arrow_upper_right: +7.2% WoW" },
      { "type": "mrkdwn", "text": "*Mapped Meta/USA spend*\\n$125,258  ·  +4.9% WoW" },
      { "type": "mrkdwn", "text": "*Efficiency (MER)*\\n3.53  ·  up from 3.46" },
      { "type": "mrkdwn", "text": "*Reporting week*\\nrevenue $442,461  ·  spend $125,258  ·  7 of 7 days" },
      { "type": "mrkdwn", "text": "*Prior week*\\nrevenue $412,900  ·  spend $119,410  ·  7 of 7 days" },
      { "type": "mrkdwn", "text": "*28-day*\\nspend $491,860  ·  MER 3.83  ·  28 of 28 days" },
      { "type": "mrkdwn", "text": "*Basis*\\nmapped Meta/USA spend" }
    ]
  },
  {
    "type": "data_visualization",
    "title": "Amazon revenue vs mapped Meta/USA spend",
    "chart": {
      "type": "bar",
      "series": [
        {
          "name": "Revenue",
          "data": [
            { "label": "08-02", "value": 59692 },
            { "label": "08-03", "value": 55902 },
            { "label": "08-04", "value": 56524 },
            { "label": "08-05", "value": 62261 },
            { "label": "08-06", "value": 62495 },
            { "label": "08-07", "value": 70174 },
            { "label": "08-08", "value": 75413 }
          ]
        },
        {
          "name": "Spend",
          "data": [
            { "label": "08-02", "value": 17420 },
            { "label": "08-03", "value": 15672 },
            { "label": "08-04", "value": 13364 },
            { "label": "08-05", "value": 15829 },
            { "label": "08-06", "value": 20156 },
            { "label": "08-07", "value": 21137 },
            { "label": "08-08", "value": 21680 }
          ]
        }
      ],
      "axis_config": {
        "categories": ["08-02", "08-03", "08-04", "08-05", "08-06", "08-07", "08-08"],
        "x_label": "Day",
        "y_label": "USD"
      }
    }
  },
  { "type": "divider" },
  {
    "type": "section",
    "text": { "type": "mrkdwn", "text": "*What moved*\\nRevenue outgrew spend across the week, and attributed revenue was flat against it — so the gain is mostly non-attributed lift rather than better-performing cells. The driving cells, this week against last:" }
  },
  {
    "type": "table",
    "column_settings": [
      { "is_wrapped": true },
      { "align": "right" },
      { "align": "right" },
      { "align": "right" }
    ],
    "rows": [
      [
        { "type": "raw_text", "text": "Cell" },
        { "type": "raw_text", "text": "Spend" },
        { "type": "raw_text", "text": "Attr revenue" },
        { "type": "raw_text", "text": "ROAS" }
      ],
      [
        { "type": "raw_text", "text": "Meta/USA eye_gel" },
        { "type": "raw_text", "text": "$70,140 · +2%" },
        { "type": "raw_text", "text": "$78,400 · −6%" },
        { "type": "raw_text", "text": "1.21 → 1.12" }
      ],
      [
        { "type": "raw_text", "text": "Meta/USA neck_cream" },
        { "type": "raw_text", "text": "$34,320 · +9%" },
        { "type": "raw_text", "text": "$24,600 · +1%" },
        { "type": "raw_text", "text": "0.77 → 0.72" }
      ]
    ]
  },
  {
    "type": "section",
    "text": { "type": "mrkdwn", "text": "*Targets*\\nUSA neck_cream fell through its 0.75 target this week (0.77 → 0.72). Eye_gel stayed above its own." }
  },
  {
    "type": "context",
    "elements": [
      { "type": "mrkdwn", "text": ":mag: Scope: mapped Meta/USA ad spend only — excludes TikTok, Canada, and unmapped Meta spend." }
    ]
  }
]`;

/**
 * Worked example for a verdict report. The verdict itself goes in the header
 * so it survives a notification preview and a collapsed thread.
 */
const VERDICT_LAYOUT_EXAMPLE = `[
  {
    "type": "header",
    "text": { "type": "plain_text", "text": ":large_green_circle: TRUST: all ingests healthy.", "emoji": true }
  },
  {
    "type": "section",
    "text": { "type": "mrkdwn", "text": "- Meta URL-spend coverage: $845.87 across 150 rows still unmapped vs $123,222.76 matched (~0.7%). It reconciles through MER, so window MER is unaffected — those cells just lack ad-group attribution." }
  },
  {
    "type": "context",
    "elements": [
      { "type": "mrkdwn", "text": ":clock3: Coverage as of 14:01 UTC  ·  structural D-2 lag and partial spend coverage are expected, not findings" }
    ]
  }
]`;

const LAYOUT_EXAMPLES: Readonly<Record<ReportLayout, string>> = {
  brief: BRIEF_LAYOUT_EXAMPLE,
  verdict: VERDICT_LAYOUT_EXAMPLE,
};

/**
 * Layout-specific caveats. Without these an agent reads the worked example as
 * the whole contract, and the example cannot show a shape it does not use on
 * the day it was written — a healthy verdict has no problem grid, and a
 * complete brief has every section its Output contract lists.
 */
const LAYOUT_NOTES: Readonly<Record<ReportLayout, string>> = {
  brief: `Every section your Output contract lists gets a block, including
   "Targets" and, when data quality forced them, the caveats. The example shows
   a complete brief; it is not a menu. The driving-cells table keeps its
   columns whatever its rows say; in a week when nothing moved enough to name,
   say that in the What-moved section and drop the table rather than filling
   it with noise.`,
  verdict: `This is a healthy day: a verdict and one thing worth watching. Do
   not pad it back out to fill the layout. When sources genuinely are degraded,
   add a \`table\` — a header row of \`Source · Last run · Status · Affects\`,
   then one row per degraded source — and carry the follow-up actions your
   Output contract asks for in a \`section\` directly under it, one line per
   action: actions are sentences, and sentences wrap badly in cells. That grid
   earns its place on a bad day and is noise on a good one.`,
};

const LAYOUT_HEADLINES: Readonly<Record<ReportLayout, string>> = {
  brief:
    "Growth Brief, week ending 08-08 — revenue $442,461, mapped Meta/USA spend $125,258, MER 3.53 (up from 3.46)",
  verdict: "TRUST — all ingests healthy; watching unmapped Meta URL spend",
};

/**
 * Builds the delivery instructions. The check-in step is included only when a
 * `checkInUrl` is given, so an unmonitored agent is never told to call a URL
 * that does not exist.
 */
export function buildDeliveryPromptFragment(
  options: DeliveryPromptOptions = {},
): string {
  const layout: ReportLayout = options.layout ?? "brief";
  const checkIn =
    options.checkInUrl === undefined
      ? ""
      : `
7. **Report success to the monitor.** Only after a response with
   \`"ok": true\`, send the heartbeat:

       curl -sS "${options.checkInUrl}?status=ok"

   This is a dead-man's switch: a missed heartbeat pages a human. Never send
   it when the Slack post did not succeed, and never send it before posting —
   a heartbeat with no message in the channel is a silent failure, which is
   exactly what it exists to catch.
`;

  return `## Delivering your report

Your final session message is not delivered anywhere. You must post it to
Slack yourself, or nobody sees it.

Post it as **Block Kit blocks**, not one long paragraph. This channel is read
on a phone before standup, and a topline buried in the fourth sentence is a
topline nobody reads.

1. **Lay the report out with this skeleton.** Adapt the numbers and wording to
   what you actually found; keep the shape. Drop any block you have nothing
   real to put in — an empty section reads worse than an absent one.

\`\`\`
${LAYOUT_EXAMPLES[layout]}
\`\`\`

   ${LAYOUT_NOTES[layout]}

2. **Formatting inside a block.** Slack \`mrkdwn\` is not Markdown: bold is
   \`*one asterisk*\`, italic is \`_underscores_\`, code is backticks,
   strikethrough is \`~tildes~\`, and there are no \`##\` headings — a literal
   \`**bold**\` renders as visible asterisks. Links are
   \`<https://example.com|shown text>\`. Line breaks inside a JSON string
   must be written \`\\n\`. Use \`-\` for bullets and \`>\` to quote.

   - \`header\` takes **\`plain_text\` only**. Asterisks there render literally,
     so put no \`*bold*\` in it. \`:emoji_name:\` works when you set
     \`"emoji": true\`.
   - \`section.fields\` renders as a two-column grid and is the right home for
     the topline numbers. Label and value in one field, separated by \`\\n\`.
   - \`table\` is for rows of like items — driving cells, per-source health.
     The first row is the header row, and every row carries the same columns.
     Cells are \`{ "type": "raw_text", "text": "..." }\` and are **plain
     text**: mrkdwn in a cell renders literally, so write \`$12,345\`, never
     \`*$12,345*\`. \`column_settings\` takes one entry per column, in order:
     right-align numeric columns with \`{ "align": "right" }\` and let the
     label column wrap with \`{ "is_wrapped": true }\`. A table beats a
     fields grid when rows repeat the same columns; the fields grid stays the
     right home for unrelated topline numbers.
   - Long \`section\` text collapses behind Slack's "see more" on mobile. Set
     \`"expand": true\` on the one section that must never collapse — the
     headline — and leave it off the commentary, where collapsing is fine.
   - \`context\` is for the small print: scope, caveats, as-of timestamps.
   - Emoji are for **direction and state, never for judgement**. Use a neutral
     \`:arrow_upper_right:\` / \`:arrow_lower_right:\` for movement: up is good
     for revenue and bad for spend, so a red or green arrow asserts a verdict
     the number alone does not support. Reserve red and green for a state you
     genuinely mean — a failed ingest, a healthy one.
   - \`divider\` separates the numbers from the commentary. Two or three per
     message is plenty; a divider between every block is just noise.

3. **Charts.** \`data_visualization\` renders a real chart. \`chart.type\` is
   \`bar\`, \`line\`, \`area\`, or \`pie\`. Bar/line/area take \`series\` plus
   \`axis_config\`; pie takes \`segments\` with values greater than zero. Use one
   when a shape is easier to see than to describe — a trend over the window, or
   two quantities side by side. Do not chart a single number.

   Every \`data.label\` **must** appear verbatim in \`axis_config.categories\`,
   or the block is rejected.

   **A chart has no way to draw "unavailable", so never let it invent one.** A
   day whose spend is \`unknown\` is not a zero, and plotting it as one puts a
   number you made up in the most prominent part of the message. Leave that day
   out of the series and out of \`categories\` entirely, and name the omission
   in the \`context\` block — "chart covers the 5 days with resolved spend" —
   so a gap in the bars is never mistaken for a trough.

   **A series holds at most 20 points, which is fewer than the windows you
   report.** A day-per-point chart works for the trailing 7 days and nothing
   longer: 28 daily points is rejected, and the rejection takes the whole
   message with it. To chart a 28-day window, group it into weekly buckets and
   label them by week-ending date. When in doubt chart the 7-day window, which
   always fits.

4. **Stay inside Slack's limits.** Exceeding one rejects the whole message:

   - at most **2** \`data_visualization\` blocks per message
   - chart \`title\` 50 characters; series \`name\` 20; each data \`label\` 20;
     \`x_label\` and \`y_label\` 50; each entry in \`categories\` 20
   - at most **20** data points per series, at most 12 series per chart, and at
     most 12 pie segments
   - \`header\` text 150 characters
   - \`section.text\` 3000 characters; \`section.fields\` at most **10** items,
     2000 characters each
   - \`table\` at most **100** rows and **20** columns, and all table cells in
     the message share one 10,000-character budget
   - \`context.elements\` at most **10** items

   Keep the whole message to roughly 15 blocks. Long enough to scan, short
   enough to read.

5. **Write the payload with a quoted heredoc, then validate it before you
   post.** Report text contains quotes, newlines, and dollar signs. Never put
   it inside double quotes or a \`-d\` string: the shell would expand
   \`$12,345\` to \`2,345\` (an empty \`$1\`), run backticks, and end the string
   early on a quote. The single quotes in \`<<'PAYLOAD'\` are what disable all
   of that, and the closing \`PAYLOAD\` must sit at the start of its own line
   with **no leading whitespace**, or the heredoc never terminates and swallows
   the commands after it. Run exactly this shape, unindented:

\`\`\`
cat > /tmp/payload.json <<'PAYLOAD'
{
  "channel": "${SLACK_CHANNEL_ID}",
  "text": "<one-line plain-text summary carrying the headline numbers>",
  "blocks": [ <your blocks> ]
}
PAYLOAD
\`\`\`

   The top-level \`text\` is **not optional**. Mobile notifications use it and
   nothing else, so it must carry the headline, not a label like "Growth
   Brief". Write it as if it were the whole report seen from a lock screen:

       ${LAYOUT_HEADLINES[layout]}

   Hand-written JSON is easy to get subtly wrong, and a malformed payload posts
   nothing. Validate before posting — use whichever the sandbox has, checking
   with \`command -v python3\` / \`command -v jq\` first, and do not try to
   install anything, because the sandbox cannot reach package registries:

\`\`\`
python3 -m json.tool /tmp/payload.json > /dev/null && echo VALID
\`\`\`

\`\`\`
jq empty /tmp/payload.json && echo VALID
\`\`\`

   If it does not validate, fix it and validate again — do not post and hope.

   Then read \`/tmp/payload.json\` back and confirm it still contains every
   figure you wrote, before posting it.

   **Write the no-blocks fallback now, in the same way**, so recovering from a
   rejected layout never depends on a tool you have already discovered you do
   not have. This is the version of the report that has to stand on its own, so
   its \`text\` carries the **whole report** in \`mrkdwn\` — every section you
   put in the blocks — not just the one-line summary:

\`\`\`
cat > /tmp/fallback.json <<'FALLBACK'
{
  "channel": "${SLACK_CHANNEL_ID}",
  "text": "<the entire report as mrkdwn, sections separated by \\n\\n>"
}
FALLBACK
\`\`\`

   Validate it the same way you validated the payload. If neither \`python3\`
   nor \`jq\` exists, post \`/tmp/fallback.json\` and say so in your final
   message rather than posting JSON you could not check: a plain report that
   arrives beats a formatted one that does not.

6. **Post it, then check the body — not the status code.**

       curl -sS -X POST "${SLACK_POST_MESSAGE_URL}" \\
         -D /tmp/slack-headers.txt \\
         -H "Authorization: Bearer $${SLACK_BOT_TOKEN_SECRET_NAME}" \\
         -H "content-type: application/json; charset=utf-8" \\
         --data @/tmp/payload.json

   Slack answers \`200 OK\` even when it rejects the message, so a successful
   HTTP status proves nothing. Read the JSON \`ok\` field. On
   \`"ok": false\`, use \`error\` to decide:
   - \`invalid_blocks\`, \`invalid_blocks_format\`, \`invalid_arguments\`,
     \`msg_too_long\` — the layout is the problem, not the data. **Repost
     immediately** with \`/tmp/fallback.json\`, which you already wrote in step
     5 and which carries the full report. Say in your final message which block
     Slack rejected, so the layout can be fixed. A plain-text report in the
     channel is a delivered report; a rejected one is silence.
   - \`ratelimited\` — read \`Retry-After\` from
     \`/tmp/slack-headers.txt\` (that is why the headers are saved), wait that
     many seconds, then retry once. Wait 30 seconds if the header is absent.
   - \`not_in_channel\`, \`channel_not_found\` — the bot is not in the
     channel. Retrying cannot fix it; stop and state this plainly as your
     final message so the failure is diagnosable.
   - \`invalid_auth\`, \`token_revoked\`, \`account_inactive\` — the token is
     broken. Do not retry; state it plainly.
   - **any other \`error\`** — try \`/tmp/fallback.json\` once. If that is
     refused too, stop and quote the exact \`error\` string as your final
     message. Never invent a recovery for an error you do not recognise.
   Retry at most once for \`ratelimited\`, and at most once for the
   blocks-rejected fallback.
${checkIn}
**Always post something.** If data quality forces you to withhold or heavily
caveat the numbers, post that message — "no report this run, <source> ingest
failed" is a delivered report and a useful one. Give it the same treatment: a
\`header\` saying what is missing, a \`section\` saying why, and a \`context\`
saying when you expect it back. Silence is indistinguishable from a crashed
agent, and a reader who sees nothing assumes everything is fine.

Never print, echo, or log the token value, and never send it to any host
other than Slack's API.`;
}
