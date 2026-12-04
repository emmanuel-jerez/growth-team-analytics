#!/usr/bin/env bash
# Interactive prod-ingest wrapper for the Northbeam ad-level export.
#
# This script never writes the prod URL to disk and never echoes it. It
# contains no secrets and is safe to commit; the secret is provided at
# runtime by the operator.
#
# Northbeam authenticates on two BWS-held values (NORTHBEAM_API_KEY and
# NORTHBEAM_DATA_CLIENT_ID), so invoke this through BWS:
#   bws run --shell /bin/bash -- 'pnpm northbeam:ingest:prod'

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

# `--env-file=.env.local` loads dev-flavored vars such as the Northbeam API
# base URL override. It does not override env vars already present in the
# process, so the DATABASE_URL exported above wins over any local value, and
# the BWS-supplied Northbeam credentials pass through untouched.
exec node --env-file=.env.local --import tsx app/lib/ingest/northbeam-ingest.server.ts "$@"
