#!/usr/bin/env bash
# Interactive production wrapper for the bounded July Intelligems rollout.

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

exec node --env-file=.env.local --import tsx scripts/intelligems-reconciliation-rollout.ts "$@"
