# Observability And Sentry

## Reading Production Errors

- When the user asks what is failing in production, what Sentry is reporting, or
  to investigate a specific issue, use `scripts/sentry-read.mjs`. Do not
  hand-roll `curl` calls against the Sentry API.
- Commands:
  - `issues` lists issues, newest activity first.
  - `issue <id>` shows one issue by numeric id or short id
    (for example `GROWTH-ANALYTICS-F`).
  - `event <id>` shows an issue's latest event with its stacktrace, with in-app
    frames marked `*`.
- Options: `--query=<search>` (Sentry search syntax, default `is:unresolved`),
  `--period=<window>` such as `24h` or `7d`, `--limit=<n>`, and `--json`.

## Running It

- The script needs `SENTRY_READ_TOKEN`, which lives in Bitwarden Secrets
  Manager. `bws` cannot authenticate from a bare agent shell; the access token
  is loaded by `project-devctl` from the operator's environment.
- Run it through the wrapper, which is on the `project-devctl` allowlist and
  needs no redirect because the formatted output is already filtered to safe
  fields: `project-devctl pnpm sentry:read issues --period=14d`.
- The wrapper refuses `--json`, because raw event payloads carry user data and
  its stdout goes straight to the transcript. When JSON is genuinely needed, ask
  the operator to run it under `bws run` with the output redirected to a file,
  and read that file instead of printing it.
- Invoking `bws` directly is still governed by `.claude/hooks/bws-guard.mjs`,
  which blocks any `bws` invocation whose stdout is piped, substituted, or left
  unredirected. Redirect to a log, then read the log back in a separate call
  with a secret-filtering grep.
- Never pass the token on a command line and never echo it.

## Interpreting Results

- The `release` on an event is the deployed commit, which usually trails
  `main`. Resolve it with `git log --oneline -1 <sha>` before mapping a
  stacktrace line number onto current source; the file may have changed since.
- Sentry's `statsPeriod` parameter accepts only `""`, `24h`, and `14d`. The
  script filters by window through the search query instead, so `--period`
  takes any window. Do not reintroduce `statsPeriod` as a filter.
- If every call returns 404, the org's region host is wrong; override
  `SENTRY_API_HOST`. A 401 means the credential is not a token — the Sentry
  integration page shows a client secret of the same shape directly above the
  real token.
- Not every client error reaches Sentry. `isAbortedNavigationError` in
  `app/lib/observability/sentry.ts` drops the AbortError a cancelled navigation
  produces, at both the app's own reporter and the SDK's `beforeSend`. When a
  browser error is missing from Sentry, check that predicate before concluding
  reporting is broken.

## Handling Event Payloads

- Event JSON carries personal data by design: `user` includes email, username,
  IP, and geo, and the `request` entry includes cookies and headers.
- Send `--json` output to a file. Never paste raw event JSON into the
  transcript, an MR description, or a Slack message. The default formatted
  output is already filtered to safe fields and is what should be quoted.
