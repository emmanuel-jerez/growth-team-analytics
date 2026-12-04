import { pathToFileURL } from "node:url";
import * as readline from "node:readline/promises";

import { db } from "../app/lib/db";
import { assertProdSafety } from "../app/lib/ingest/prod-safety.server";
import {
  applyApprovedIntelligemsRolloutDispositions,
  createIntelligemsRolloutDispositionDao,
} from "../app/lib/intelligems-url-testing/rollout-dispositions.server";
import {
  createIntelligemsRolloutReadDao,
  runIntelligemsJulyRolloutDryRun,
} from "../app/lib/intelligems-url-testing/rollout.server";

async function main(argv: readonly string[]): Promise<void> {
  const applyDispositions = parseArguments(argv);
  let dispositionResult: Awaited<
    ReturnType<typeof applyApprovedIntelligemsRolloutDispositions>
  > | null = null;

  if (applyDispositions) {
    await assertRolloutWriteSafety();
    dispositionResult = await applyApprovedIntelligemsRolloutDispositions(
      createIntelligemsRolloutDispositionDao(db),
    );
  }

  const dryRun = await runIntelligemsJulyRolloutDryRun({
    dao: createIntelligemsRolloutReadDao(db),
    now: new Date(),
  });
  console.log(
    JSON.stringify(
      {
        mode: applyDispositions ? "apply-dispositions-and-dry-run" : "dry-run",
        dispositionResult,
        dryRun,
      },
      null,
      2,
    ),
  );
}

function parseArguments(argv: readonly string[]): boolean {
  const allowed = new Set(["--apply-dispositions"]);
  const unknown = argv.filter((argument) => !allowed.has(argument));
  if (unknown.length > 0) {
    throw new Error(`Unknown rollout option: ${unknown.join(", ")}`);
  }
  return argv.includes("--apply-dispositions");
}

async function assertRolloutWriteSafety(): Promise<void> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  try {
    await assertProdSafety({
      databaseUrl: process.env["DATABASE_URL"] ?? "",
      target: process.env["INGEST_TARGET"] ?? "dev",
      unattended: false,
      window: { since: "2026-07-01", until: "2026-07-31" },
      isTty: Boolean(process.stdin.isTTY),
      prompt: (question: string) => rl.question(question),
      prodCommand: "pnpm intelligems:reconciliation:rollout:prod",
      logPrefix: "intelligems-reconciliation-rollout",
    });
  } finally {
    rl.close();
  }
}

const entryArg = process.argv[1];
if (
  entryArg !== undefined &&
  import.meta.url === pathToFileURL(entryArg).href
) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
