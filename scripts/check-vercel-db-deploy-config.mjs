import { readFileSync } from "node:fs";
import { stdout } from "node:process";

/**
 * `check:db-test-entry-points` is the one guard hoisted ahead of
 * `db:deploy:prod`, because it is the only one whose own trigger scenario is a
 * schema change: a column renamed in `app/lib/db/schema.ts` without updating
 * the db-test sweep would otherwise migrate production and then fail the
 * build, leaving the database ahead of the deployed app. The rest of the build
 * chain stays inside `pnpm build` — hoisting `agent:check` and `lint` too
 * would run them twice per deploy for failures that are not schema-shaped, and
 * `react-router build` cannot move ahead of the migration at all.
 */
const EXPECTED_BUILD_COMMAND =
  "pnpm check:db-test-entry-points && pnpm db:deploy:prod && pnpm build";
const EXPECTED_DEPLOY_SCRIPT = "tsx app/lib/db/production-deploy-cli.server.ts";
/**
 * The same guard must stay inside `pnpm build` as well: `.husky/pre-push` runs
 * `pnpm build` and never evaluates `vercel.json`, so dropping it from the
 * build script would keep deploys green while silently removing the pre-push
 * gate this repository actually relies on.
 */
const REQUIRED_BUILD_SCRIPT_STEP = "pnpm check:db-test-entry-points";

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Unable to read ${path}: ${message}`, { cause: error });
  }
}

function assertRecord(value, label) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${label} must be an object.`);
  }
  return value;
}

function main() {
  const vercelConfig = assertRecord(readJson("vercel.json"), "vercel.json");
  if (vercelConfig.buildCommand !== EXPECTED_BUILD_COMMAND) {
    throw new Error(
      `vercel.json buildCommand must be ${JSON.stringify(EXPECTED_BUILD_COMMAND)} so the db-test entry-point guard runs before production migrations and seeds, and those finish before the application build.`,
    );
  }

  const packageJson = assertRecord(readJson("package.json"), "package.json");
  const scripts = assertRecord(packageJson.scripts, "package.json scripts");
  if (scripts["db:deploy:prod"] !== EXPECTED_DEPLOY_SCRIPT) {
    throw new Error(
      `package.json db:deploy:prod must be ${JSON.stringify(EXPECTED_DEPLOY_SCRIPT)}.`,
    );
  }

  const buildScript = scripts["build"];
  if (
    typeof buildScript !== "string" ||
    !buildScript.includes(REQUIRED_BUILD_SCRIPT_STEP)
  ) {
    throw new Error(
      `package.json build must still run ${JSON.stringify(REQUIRED_BUILD_SCRIPT_STEP)}; the Vercel buildCommand alone does not reach .husky/pre-push.`,
    );
  }

  stdout.write("Verified Vercel production database deployment wiring.\n");
}

main();
