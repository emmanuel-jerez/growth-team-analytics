/**
 * Prod-write entry point for `drizzle-kit migrate`.
 *
 * `drizzle-kit migrate` is a CLI binary, not a library, so we cannot
 * call `assertProdSafety` from inside drizzle-kit itself. Instead this
 * thin Node entry point gates the migration behind the same three
 * `assertProdSafety` checks used by `db:seed:prod` and
 * `amazon:ingest:prod`, then spawns drizzle-kit as a child process
 * inheriting the gated env.
 *
 * The spawn itself goes through `migrateDatabase`, which refuses to let
 * drizzle-kit reach production on a driver other than the expected one. See
 * `drizzle-kit-migrate.server.ts` for why that is not something to inherit.
 *
 * Invoked via `pnpm db:migrate:prod` → `scripts/db-migrate-prod.sh`.
 * See `docs/prod-write-scripts.md` for the convention this follows.
 */

import * as readline from "node:readline/promises";

import { assertProdSafety } from "../ingest/prod-safety.server";
import { migrateDatabase } from "./drizzle-kit-migrate.server";

async function main(): Promise<void> {
  const rl: readline.Interface = readline.createInterface({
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
      prompt: (question: string): Promise<string> => rl.question(question),
    });
  } finally {
    rl.close();
  }

  await migrateDatabase();
}

void main().catch((error: unknown) => {
  const message: string =
    error instanceof Error ? error.message : String(error);
  console.error(`[db-migrate-prod] ${message}`);
  process.exit(1);
});
