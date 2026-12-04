#!/usr/bin/env bash
# Phase A interactive prod-ingest wrapper for Amazon Attribution.
# See docs/prod-write-scripts.md for the required wrapper pattern.
#
# Flow:
#   1. Refuse to run if any prod env file exists on disk (defense in depth).
#   2. Prompt for the prod DATABASE_URL with hidden input (no shell history).
#   3. Export DATABASE_URL + INGEST_TARGET=prod for ONE short-lived process.
#   4. Hand off to the ingest CLI; assertProdSafety + the typed "WRITE PROD"
#      confirmation are enforced inside the Node process.
#
# This script never writes the prod URL to disk and never echoes it. It
# contains no secrets and is safe to commit; the secret is provided at
# runtime by the operator.

set -euo pipefail

for f in .env.production .env.production.local; do
  if [ -f "$f" ]; then
    echo "ERROR: $f exists. Prod creds must never persist on disk; delete it before re-running." >&2
    exit 1
  fi
done

echo "Open Vercel -> Project Settings -> Environment Variables -> Production -> DATABASE_URL."
echo "Reveal the value, copy it, then paste below (input is hidden and not stored in shell history)."
echo -n "Production DATABASE_URL: "
read -rs PROD_DB_URL
echo

if [ -z "$PROD_DB_URL" ]; then
  echo "ERROR: No DATABASE_URL provided; aborting." >&2
  exit 1
fi

export DATABASE_URL="$PROD_DB_URL"
unset PROD_DB_URL
export INGEST_TARGET=prod
unset INGEST_PROD_UNATTENDED

# `--env-file=.env.local` loads dev-flavored vars (Amazon Ads creds, Clerk
# dev keys). `--env-file` does not override env vars already present in
# the process, so the DATABASE_URL exported above wins over any
# DATABASE_URL in .env.local.
exec node --env-file=.env.local --import tsx app/lib/ingest/attribution-ingest.server.ts "$@"
