import { expect, test as base } from "@playwright/test";
import { createE2eDatabase, resolveE2eDatabaseUrl } from "./e2e-database";
import type { E2eDatabase } from "./e2e-database.types";

interface E2eWorkerFixtures {
  e2eDb: E2eDatabase;
  e2eRunId: string;
}

export const test = base.extend<object, E2eWorkerFixtures>({
  e2eRunId: [
    async ({ browserName }, run, workerInfo): Promise<void> => {
      const runId = `w${workerInfo.workerIndex}_${browserName}_${process.pid.toString(36)}_${Date.now().toString(36)}`;
      await run(runId);
    },
    { scope: "worker" },
  ],
  e2eDb: [
    async ({ e2eRunId }, run, workerInfo): Promise<void> => {
      const e2eDb: E2eDatabase = createE2eDatabase({
        databaseUrl: resolveE2eDatabaseUrl(),
        runId: e2eRunId,
        workerIndex: workerInfo.workerIndex,
      });
      await e2eDb.cleanup();
      await e2eDb.seedBaseLookups();
      try {
        await run(e2eDb);
      } finally {
        await e2eDb.cleanup();
      }
    },
    { scope: "worker" },
  ],
});

export { expect };
