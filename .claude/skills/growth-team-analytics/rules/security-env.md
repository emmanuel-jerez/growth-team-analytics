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
  and debugging whenever a real database makes verification better.
- The dev database can be reset from production, so do not avoid useful
  verification solely because it reads or writes the BWS-backed dev database.
- Production database writes are still restricted to the explicit `*:prod`
  wrappers and their safety prompts. Never use an unwrapped BWS `DATABASE_URL`
  for production writes.

## Local Files

- Do not introduce alternate lockfiles or local credential files.
