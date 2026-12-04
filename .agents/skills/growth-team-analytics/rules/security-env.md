# Security And Environment

## Secrets

- Never write secrets, credentials, API keys, tokens, database URLs, private
  keys, or `BWS_ACCESS_TOKEN` into repository files.
- Sensitive values live in Bitwarden Secrets Manager or an OS keychain.
- Do not print secrets in logs, command output, MR descriptions, or chat.

## Env Files

- `.env` and `.env.*` files are allowed to contain non-sensitive configuration.
- Agents may read or edit env files for non-sensitive config only.
- If a command needs BWS-backed secrets, use the `bws-env` skill first unless
  running through a wrapper such as `project-devctl` that loads the supported
  environment itself.

## Dev Database

- The BWS-backed `DATABASE_URL` for this project points to a dev database, not
  production.
- Use that dev `DATABASE_URL` freely and proactively for local development,
  route rendering, Playwright checks, database-backed tests, migrations, seeds,
  debugging, and any other mutating or destructive dev operation.
- The dev database is disposable and can be reset from production. Do not avoid
  useful verification or destructive dev operations solely because they write
  to the BWS-backed `DATABASE_URL`.
- Manual production database writes are restricted to the explicit interactive
  `*:prod` wrappers. Automatic migrations and seeds are restricted to the
  checked-in Vercel production deploy gate. Never use an unwrapped BWS
  `DATABASE_URL` for production writes.

## Local Files

- Do not introduce alternate lockfiles or local credential files.
