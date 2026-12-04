import { pathToFileURL } from "node:url";

import { getServerEnv } from "../env/env.server";
import { migrateDatabase } from "./drizzle-kit-migrate.server";
import {
  runProductionDatabaseDeploy,
  type ProductionDeployContext,
} from "./production-deploy.server";
import { seedDatabase } from "./seed";

async function main(): Promise<void> {
  const context: ProductionDeployContext = {
    databaseUrl: getServerEnv().DATABASE_URL,
    vercel: process.env["VERCEL"],
    vercelEnv: process.env["VERCEL_ENV"],
    vercelTargetEnv: process.env["VERCEL_TARGET_ENV"],
    gitCommitRef: process.env["VERCEL_GIT_COMMIT_REF"],
  };

  await runProductionDatabaseDeploy(context, {
    migrate: migrateDatabase,
    seed: seedDatabase,
    log: (message: string): void => {
      console.log(message);
    },
  });
}

const entryArg: string | undefined = process.argv[1];
const isDirectCliEntry: boolean =
  entryArg !== undefined && import.meta.url === pathToFileURL(entryArg).href;

if (isDirectCliEntry) {
  void main().catch((error: unknown) => {
    const message: string =
      error instanceof Error ? error.message : String(error);
    console.error(`[db-deploy] ${message}`);
    process.exit(1);
  });
}
