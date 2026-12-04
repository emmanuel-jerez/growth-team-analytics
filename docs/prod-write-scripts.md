# Prod-write script convention

Any operator-run CLI that can write to the production Neon database **must**
ship as a pair: a thin Bash wrapper under `scripts/` and an `assertProdSafety`
call in the Node entry point. This is the same shape used by the existing
prod-write scripts:

- `pnpm amazon:ingest:prod` → [`scripts/amazon-ingest-prod.sh`](../scripts/amazon-ingest-prod.sh)
- `pnpm attribution:ingest:prod` → [`scripts/attribution-ingest-prod.sh`](../scripts/attribution-ingest-prod.sh)
- `pnpm attribution:products:ingest:prod` → [`scripts/attribution-products-ingest-prod.sh`](../scripts/attribution-products-ingest-prod.sh)
- `pnpm attribution:products:import-csv:prod` → [`scripts/attribution-products-csv-import-prod.sh`](../scripts/attribution-products-csv-import-prod.sh)
- `pnpm meta:url-spend:ingest:prod` → [`scripts/meta-url-spend-ingest-prod.sh`](../scripts/meta-url-spend-ingest-prod.sh)
- `pnpm northbeam:ingest:prod` → [`scripts/northbeam-ingest-prod.sh`](../scripts/northbeam-ingest-prod.sh)
- `pnpm intelligems:sync:prod` → [`scripts/intelligems-sync-prod.sh`](../scripts/intelligems-sync-prod.sh)
- `pnpm intelligems:reconciliation:rollout:prod --apply-dispositions` →
  [`scripts/intelligems-reconciliation-rollout-prod.sh`](../scripts/intelligems-reconciliation-rollout-prod.sh)
- `pnpm db:migrate:prod` → [`scripts/db-migrate-prod.sh`](../scripts/db-migrate-prod.sh)
- `pnpm db:seed:prod` → [`scripts/db-seed-prod.sh`](../scripts/db-seed-prod.sh)

Follow this pattern for every new manual prod-write tool.

The pattern exists because production credentials are held only in
Vercel and must never persist on disk. The wrapper accepts the prod URL
as hidden input, exports it into a single short-lived process, and
hands off to a Node entry point that gates the actual write behind a
typed confirmation.

## Automatic Vercel database deployment

`pnpm db:deploy:prod` is the only non-interactive database-deployment
exception. Vercel invokes it from the checked-in `buildCommand` before the
application build. It always asks Drizzle to apply pending migrations, then
applies the additive idempotent seed rows. A migration failure stops seeding,
and either failure stops the deployment before the new application is promoted.

The command does not accept a production URL from a local shell and does not
reuse `INGEST_PROD_UNATTENDED`, which remains reserved for cron. Its deployment
gate requires all of these independently supplied values to agree:

1. `VERCEL=1`.
2. `VERCEL_ENV=production`.
3. `VERCEL_TARGET_ENV=production`.
4. `VERCEL_GIT_COMMIT_REF=main`.
5. `DATABASE_URL` resolves to a host in `PROD_DB_HOSTS`.

Local execution and non-production Vercel environments skip without writing.
A preview deployment that resolves to a production database host fails closed.
Keep shipped migrations backward-compatible with the currently serving
application because the database changes before the new deployment is promoted.

## What "must" means here

- The prod `DATABASE_URL` is **never** committed, never read from
  `.env*`, and never echoed.
- The wrapper is the **only** entry point for prod writes from a local shell.
  `pnpm <script>:prod` invokes the wrapper; `pnpm db:deploy:prod` skips outside
  Vercel.
- The Node entry point calls `assertProdSafety` **before** any write.
- The script is safe to commit — it contains no secrets.

## Wrapper script (scripts/<name>-prod.sh)

Mirror any of the existing wrappers (e.g.
[`scripts/amazon-ingest-prod.sh`](../scripts/amazon-ingest-prod.sh),
[`scripts/attribution-ingest-prod.sh`](../scripts/attribution-ingest-prod.sh),
[`scripts/meta-url-spend-ingest-prod.sh`](../scripts/meta-url-spend-ingest-prod.sh),
or [`scripts/db-seed-prod.sh`](../scripts/db-seed-prod.sh)). The wrapper
must:

1. `set -euo pipefail`.
2. Refuse to run if `.env.production` or `.env.production.local` exists
   (defense in depth — prod creds must never be on disk).
3. Prompt for `DATABASE_URL` with `read -rs` (hidden input, no shell
   history).
4. Abort if the input is empty.
5. `export DATABASE_URL=...; unset PROD_DB_URL; export INGEST_TARGET=prod`.
6. `unset INGEST_PROD_UNATTENDED` — the wrapper is the interactive path, so
   the cron-only flag must never survive into it, whatever the operator's
   shell happens to export.
7. `exec node --env-file=.env.local --import tsx <entry>.ts "$@"`.

`--env-file=.env.local` loads dev-flavored vars (SP-API creds, Clerk
dev keys, etc.). It does **not** override env vars already in the
process, so the exported `DATABASE_URL` wins.

Step 6 is not redundant with the TTY check. On a TTY, `assertProdSafety`
refuses an inherited `INGEST_PROD_UNATTENDED=1` outright. But a piped or
scripted wrapper invocation has no TTY, and there the inherited flag would
satisfy the unattended branch and write to production with no typed
`WRITE PROD` confirmation. Clearing it in the wrapper closes that path and
does not affect the Vercel crons, which pass `unattended: true` in the route
code rather than through the environment.

`pnpm check:prod-wrappers` enforces step 6. It runs inside `pnpm build`, so
`.husky/pre-push` and every Vercel deploy reach it, and it fails the build when
a wrapper under `scripts/` does not clear the flag before its `exec`, when it
sets the flag, when a `*:prod` script has no wrapper at all, or when a wrapper
sits in `scripts/` that no `*:prod` script invokes. Static analysis over the
wrapper text, so what it cannot see stays convention: it reads the scripts, not
the environment they run in.

Never define `INGEST_PROD_UNATTENDED` in `.env.local`. Step 6 runs before
step 7, so by the time `--env-file` is read the variable is no longer present
— and `--env-file` only declines to set variables that already are. An entry
there would be loaded into the gated process and would defeat step 6 in every
wrapper.

The wrapper is invoked via a `pnpm <name>:prod` script in
`package.json`, e.g. `"db:seed:prod": "bash scripts/db-seed-prod.sh"`.

## Node entry point

Call `assertProdSafety` from
[`app/lib/ingest/prod-safety.server.ts`](../app/lib/ingest/prod-safety.server.ts)
**before** any insert/update. `amazon-ingest.server.ts`,
`attribution-ingest.server.ts`, and `meta-url-matched-spend.server.ts` already
use this gate. Wire new entry points the same way:

```ts
import * as readline from "node:readline/promises";
import { assertProdSafety } from "../ingest/prod-safety.server";

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});
try {
  const today: string = new Date().toISOString().slice(0, 10);
  await assertProdSafety({
    databaseUrl: process.env["DATABASE_URL"] ?? "",
    target: process.env["INGEST_TARGET"] ?? "dev",
    unattended: process.env["INGEST_PROD_UNATTENDED"] === "1",
    window: { since: today, until: today },
    isTty: Boolean(process.stdin.isTTY),
    prompt: (question: string) => rl.question(question),
  });
} finally {
  rl.close();
}
```

`window` is a real ingest concept; for non-ingest scripts (like seed)
pass `today..today` as a placeholder — it only feeds the
"about to write to prod" log line.

`assertProdSafety` enforces three independent gates:

1. `INGEST_TARGET=prod` is set.
2. The host parsed from `DATABASE_URL` is in the prod allowlist
   (`PROD_DB_HOSTS` in `prod-safety.server.ts`).
3. The operator types `WRITE PROD` exactly into the TTY prompt.
   Non-TTY invocation is refused unless `INGEST_PROD_UNATTENDED=1`,
   which is reserved for the Vercel cron path.

A mismatched host/target combination throws — never bypass the gate by
catching the error.

## Checklist for new prod-write scripts

- [ ] `scripts/<name>-prod.sh` modeled on the existing two wrappers.
- [ ] The wrapper runs `unset INGEST_PROD_UNATTENDED` before `exec`
      (`pnpm check:prod-wrappers` fails the build otherwise).
- [ ] `chmod +x` on the script.
- [ ] `<name>:prod` entry in `package.json` invoking the wrapper.
- [ ] Node entry point calls `assertProdSafety` before any write.
- [ ] README "Scripts" section lists the new `:prod` command.
- [ ] No new `.env*` files. No prod URL in code or fixtures.
