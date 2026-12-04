/**
 * The driver assertion the `migration-validation` job now relies on is two
 * files away from the job itself: `.gitlab-ci.yml` runs `pnpm db:migrate`, and
 * what that resolves to lives in `package.json`. Repointing that script back
 * at `drizzle-kit migrate` — or having the job call drizzle-kit itself —
 * leaves every step of the job passing while the merge gate stops saying
 * anything about the driver, which is the silence this entry point exists to
 * remove. Neither edit is wrong on its face, so pin the wiring here and let
 * the reason arrive with the failure.
 *
 * Static reads of two repository files. Nothing here runs a migration, and the
 * behaviour of the wrapper itself is covered in
 * `drizzle-kit-migrate.server.test.ts`.
 */

import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const MIGRATE_ENTRY_POINT = "app/lib/db/migrate-cli.server.ts";
const CI_FILE = ".gitlab-ci.yml";
const CI_JOB = "migration-validation";

function repoFile(relativePath: string): string {
  return fileURLToPath(new URL(`../../../${relativePath}`, import.meta.url));
}

function readRepoFile(relativePath: string): string {
  return readFileSync(repoFile(relativePath), "utf8");
}

function isCommandMap(value: unknown): value is Record<string, string> {
  return (
    typeof value === "object" &&
    value !== null &&
    Object.values(value).every((entry: unknown) => typeof entry === "string")
  );
}

function packageScripts(): Readonly<Record<string, string>> {
  const manifest: unknown = JSON.parse(readRepoFile("package.json"));
  const scripts: unknown =
    typeof manifest === "object" && manifest !== null && "scripts" in manifest
      ? manifest.scripts
      : undefined;
  if (!isCommandMap(scripts)) {
    throw new Error(
      "package.json has no scripts object of command strings, so this check would pass without checking anything.",
    );
  }
  return scripts;
}

/**
 * One job's own lines, from its top-level key to the next thing at column
 * zero. Comment lines are dropped so the assertions below read the job's
 * commands rather than the prose above them — which talks about drizzle-kit at
 * length, and should be free to.
 */
function jobCommands(job: string): string {
  const lines = readRepoFile(CI_FILE).split("\n");
  const start = lines.indexOf(`${job}:`);
  if (start === -1) {
    throw new Error(
      `${CI_FILE} has no top-level ${job} job, so this check would pass without checking anything.`,
    );
  }
  const body = lines.slice(start + 1);
  const end = body.findIndex((line: string) => /^\S/u.test(line));
  return (end === -1 ? body : body.slice(0, end))
    .filter((line: string) => !/^\s*#/u.test(line))
    .join("\n");
}

describe("db:migrate wiring", () => {
  it("runs the entry point that asserts drizzle-kit's driver", () => {
    expect(packageScripts()["db:migrate"]).toContain(MIGRATE_ENTRY_POINT);
  });

  it("names an entry point that exists", () => {
    expect(existsSync(repoFile(MIGRATE_ENTRY_POINT))).toBe(true);
  });
});

describe(`${CI_JOB} job`, () => {
  it("applies the committed migrations through db:migrate", () => {
    expect(jobCommands(CI_JOB)).toContain("pnpm db:migrate");
  });

  it("never invokes drizzle-kit directly", () => {
    // Every drizzle-kit run in this job goes through a `pnpm db:*` script, so
    // the migrate step cannot come to mean a bare `drizzle-kit migrate` again
    // without this failing first.
    expect(jobCommands(CI_JOB)).not.toContain("drizzle-kit");
  });
});
