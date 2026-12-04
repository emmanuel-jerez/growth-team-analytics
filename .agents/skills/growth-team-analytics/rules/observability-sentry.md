# Observability And Sentry

## When To Use The Reader

- When the user asks what is failing in production, what Sentry is reporting,
  or to investigate a specific issue, use `scripts/sentry-read.mjs`. Do not
  hand-roll Sentry API requests.
- Start with the smallest bounded read that answers the question. List recent
  issues first, then request issue detail or the latest event only for relevant
  issue ids.
- Commands:
  - `issues` lists issues, newest activity first.
  - `issue <id>` shows one issue by numeric id or short id, such as
    `GROWTH-ANALYTICS-F`.
  - `event <id>` shows an issue's latest event and filtered stacktrace; `*`
    marks in-app frames.
- Options: `--query=<search>` uses Sentry search syntax and defaults to
  `is:unresolved`; `--period=<window>` accepts values such as `24h` or `7d`;
  `--limit=<n>` bounds issue lists (Codex caps it at 100); and `--json` emits
  the raw response.

## Codex Invocation

- `SENTRY_READ_TOKEN` lives in Bitwarden Secrets Manager. Apply the `bws-env`
  skill before invoking the reader: load `~/.config/bws/project.env`, then run
  the command through `bws run --shell /bin/bash -- '...'`. Never put the token
  in an argument, environment file, log, or transcript.
- Prefer the formatted output, which is restricted to the fields needed for
  triage. A typical first read is:

  ```sh
  set -a
  . ~/.config/bws/project.env
  set +a
  bws run --shell /bin/bash -- \
    'pnpm sentry:read issues --period=24h --limit=25'
  ```

- If external-network or secret-store access needs approval, request it for
  this exact read-only command. Ask the user to run it only when BWS access is
  unavailable after following the project workflow.
- Do not use `--json` from Codex. Raw responses contain personal data and would
  be captured in the tool transcript, so the Codex command policy blocks every
  BWS-backed `--json` form. If formatted output cannot answer the question,
  stop and ask an operator for a separately protected investigation; never ask
  them to paste the raw payload into chat, an MR description, or Slack.

## Triage And Interpretation

1. List a bounded time window and summarize issue ids, event/user counts, and
   recency. Distinguish observed Sentry data from hypotheses.
2. For a relevant issue, read `issue <id>` before `event <id>` so the event
   fetch is intentional and scoped.
3. Use the event's filtered stacktrace and tags to locate the failing path. The
   `release` is the deployed commit and can trail `main`; resolve that commit
   before mapping stacktrace line numbers onto current source.
4. Report the evidence, likely impact, and confidence. Do not mark, resolve,
   assign, or otherwise mutate Sentry issues; this reader is read-only.

## Known API Constraints

- Sentry's `statsPeriod` accepts only `""`, `24h`, and `14d`. The script puts
  arbitrary `--period` windows in the search query and disables the unused
  stats series; do not reintroduce `statsPeriod` as the time filter.
- Repeated 404 responses can mean the organization region host is wrong; use
  `SENTRY_API_HOST` to override it. A 401 can mean the configured value is the
  integration client secret rather than its token; the Sentry integration page
  displays both.
