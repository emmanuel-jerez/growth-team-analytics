#!/usr/bin/env bash
# Interactive production wrapper for Amazon Attribution campaign-product CSV imports.
# The production database URL exists only for this short-lived process.

set -euo pipefail

if [ ! -t 0 ]; then
  echo "ERROR: stdin is not a terminal. This importer is manual-only; run it from an interactive terminal so the hidden URL prompt and typed WRITE PROD confirmation are real." >&2
  exit 1
fi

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

# `.env.local` contains only non-sensitive configuration and cannot override
# the production DATABASE_URL already exported above. The Node entry point
# calls assertProdSafety before any write.
exec node --env-file=.env.local --import tsx app/lib/ingest/attribution-products-csv-import.server.ts "$@"
