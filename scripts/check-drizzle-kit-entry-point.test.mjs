import assert from "node:assert/strict";
import test from "node:test";

import {
  ALLOWED_SCRIPTS,
  ALLOWED_SOURCES,
  ENTRY_POINT,
  blankComments,
  checkDrizzleKitEntryPoint,
  commentSyntaxFor,
  findCommands,
  findDrizzleKitScripts,
  runCheck,
} from "./check-drizzle-kit-entry-point.mjs";

const JS = commentSyntaxFor("example.ts");
const SHELL = commentSyntaxFor("example.sh");

/** Reduced to the shape the check reads: a child process and a command. */
const ENTRY_POINT_SOURCE = `import { spawn } from "node:child_process";

export function migrateDatabase() {
  spawn("pnpm", ["exec", "drizzle-kit", "migrate"], { env: process.env });
}
`;

/**
 * The file ALLOWED_SOURCES exempts. It is part of every fixture set because an
 * allowance with nothing to exempt is itself reported.
 */
const ALLOWED_FILES = {
  "scripts/check-drizzle-kit-entry-point.test.mjs": `const fixture = 'spawn("pnpm", ["exec", "drizzle-kit", "migrate"])';
`,
};

const SCRIPTS = {
  build: "react-router build && pnpm check:drizzle-kit-entry-point",
  "check:drizzle-kit-entry-point":
    "node scripts/check-drizzle-kit-entry-point.mjs",
  "db:generate": "drizzle-kit generate",
  "db:migrate": "tsx app/lib/db/migrate-cli.server.ts",
  "db:push": "drizzle-kit push",
  "db:studio": "drizzle-kit studio",
  "db:deploy:prod": "tsx app/lib/db/production-deploy-cli.server.ts",
  "db:migrate:prod": "bash scripts/db-migrate-prod.sh",
};

function check(options = {}) {
  const files = {
    [ENTRY_POINT]: ENTRY_POINT_SOURCE,
    ...ALLOWED_FILES,
    ...(options.files ?? {}),
  };
  return checkDrizzleKitEntryPoint({
    scripts: options.scripts ?? SCRIPTS,
    files: Object.entries(files).map(([path, content]) => ({ path, content })),
  });
}

test("a repository that routes every migration through the entry point passes", () => {
  const { problems, summary } = check();
  assert.deepEqual(problems, []);
  assert.match(summary[0], /^Verified 2 executable file\(s\) and 8 package/);
  assert.equal(summary.length, 1 + ALLOWED_SOURCES.size + ALLOWED_SCRIPTS.size);
});

test("a second spawn on a production path fails and says where", () => {
  // The drift this check exists to prevent: the same line the entry point
  // runs, added somewhere the driver assertion cannot see it.
  const { problems } = check({
    files: {
      "app/lib/db/production-deploy-cli.server.ts": `import { spawn } from "node:child_process";

spawn("pnpm", ["exec", "drizzle-kit", "migrate"]);
`,
    },
  });
  assert.equal(problems.length, 1);
  assert.match(
    problems[0],
    /^app\/lib\/db\/production-deploy-cli\.server\.ts:3 starts drizzle-kit itself \(the `migrate` command\)/,
  );
  assert.match(problems[0], /Call `migrateDatabase`/);
});

test("a shell wrapper that runs the command itself fails", () => {
  const { problems } = check({
    files: {
      "scripts/db-migrate-prod.sh": `#!/usr/bin/env bash
export INGEST_TARGET=prod
exec pnpm exec drizzle-kit migrate
`,
    },
  });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /^scripts\/db-migrate-prod\.sh:3 starts/);
});

test("a subcommand this check does not know is still caught after `exec`", () => {
  // SUBCOMMANDS is a list and lists go stale. `pnpm exec <tool>` does not
  // depend on it.
  const commands = findCommands(
    blankComments(`spawn("pnpm", ["exec", "drizzle-kit", "teleport"]);`, JS),
  );
  assert.equal(commands.length, 1);
  assert.match(commands[0].detail, /pnpm exec/);
});

test("a flag between the tool and its subcommand does not hide it", () => {
  const commands = findCommands(
    blankComments(`execSync("drizzle-kit --config=drizzle.ts migrate");`, JS),
  );
  assert.deepEqual(
    commands.map((command) => command.detail),
    ["the `migrate` command"],
  );
});

test("the command named only in a comment does not count", () => {
  for (const [source, syntax] of [
    [`// drizzle-kit migrate runs here\nconst x = 1;\n`, JS],
    [`/**\n * Runs \`drizzle-kit migrate\`.\n */\nconst x = 1;\n`, JS],
    [`# hands off before drizzle-kit migrate runs\nexec node cli.js\n`, SHELL],
  ]) {
    assert.deepEqual(findCommands(blankComments(source, syntax)), [], source);
  }
});

test("an astral character does not shift what gets blanked", () => {
  // Blanking is driven by offsets into the source, so the working array has to
  // be indexed the same way. One slot short per emoji leaves the head of every
  // later comment readable and erases the same number of real characters after
  // it — a guard reading less than it reports.
  const source = [
    'const label = "🙂🙂🙂";',
    "// a note",
    'spawn("pnpm", ["exec", "drizzle-kit", "migrate"]);',
    "",
  ].join("\n");
  const [, comment, command] = blankComments(source, JS).split("\n");
  assert.match(comment, /^ +$/);
  assert.equal(command, 'spawn("pnpm", ["exec", "drizzle-kit", "migrate"]);');
});

test("a name that merely contains the tool name does not count", () => {
  // A module path, this check's own script name, and the package entry in
  // dependencies all read as the word without being the command.
  const source = `import { migrateDatabase } from "./drizzle-kit-migrate.server";
import { defineConfig } from "drizzle-kit";
const script = "pnpm check:drizzle-kit-entry-point";
`;
  assert.deepEqual(findCommands(blankComments(source, JS)), []);
});

test("an operator message naming the tool is prose, not a command", () => {
  // Five route modules tell an operator to catch a database up with
  // `pnpm db:migrate`, which reaches drizzle-kit through the entry point and so
  // is not one of these names at all. The same sentence about a script that
  // does start the tool itself is the case worth pinning: none of those modules
  // starts a process, and a check that flagged them would be reworded around
  // rather than obeyed.
  const source = `export const SCHEMA_WARNING =
  "The schema is not ready. Run \\\`pnpm db:push\\\` and \\\`pnpm db:seed\\\` first.";
`;
  const { problems } = check({
    files: { "app/routes/protected.unit-demand.loader.server.ts": source },
  });
  assert.deepEqual(problems, []);
});

test("the same message in a file that starts processes does count", () => {
  const source = `import { spawnSync } from "node:child_process";

spawnSync("pnpm", ["db:push"]);
`;
  const { problems } = check({
    files: { "scripts/e2e-port-preflight.mjs": source },
  });
  assert.equal(problems.length, 1);
  assert.match(
    problems[0],
    /^scripts\/e2e-port-preflight\.mjs:3 starts drizzle-kit itself \(the `db:push` package script\)/,
  );
});

test("a production wrapper handing off to a developer command fails", () => {
  // The wrapper has just exported the production connection string. Reaching
  // drizzle-kit through `pnpm db:push` from there would skip the driver
  // assertion and `assertProdSafety` both, and no `drizzle-kit` word appears
  // on the line. A shell statement is a command, so nothing corroborates it.
  const { problems } = check({
    files: {
      "scripts/db-migrate-prod.sh": `#!/usr/bin/env bash
export DATABASE_URL="$PROD_DB_URL"
export INGEST_TARGET=prod
unset INGEST_PROD_UNATTENDED

exec pnpm db:push
`,
    },
  });
  assert.equal(problems.length, 1);
  assert.match(
    problems[0],
    /^scripts\/db-migrate-prod\.sh:6 starts drizzle-kit itself \(the `db:push` package script\)/,
  );
});

test("a command in one file cannot be hidden by the scan of another", () => {
  // Every matcher has to start at the beginning of what it is given. A shared
  // global regex would keep `lastIndex` from the last package script that
  // matched, and `matchAll` copies that offset into its own matcher — so the
  // trailing command line below would decide how many characters every later
  // file scan skipped. The command here sits inside that many.
  const trailing = "dotenv -e .env.local -- pnpm exec drizzle-kit studio";
  const command = `spawn("pnpm", ["exec", "drizzle-kit", "migrate"]);\n`;
  assert.ok(command.indexOf("drizzle-kit") < trailing.indexOf("studio"));

  const { problems } = check({
    // Spread would leave `db:studio` in its original position; the leak only
    // survives when the matching script is the last one tested.
    scripts: Object.fromEntries([
      ...Object.entries(SCRIPTS).filter(([name]) => name !== "db:studio"),
      ["db:studio", trailing],
    ]),
    files: { "scripts/e2e-port-preflight.mjs": command },
  });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /^scripts\/e2e-port-preflight\.mjs:1 starts/);
});

test("a package script reached through another script counts as one too", () => {
  assert.deepEqual(findDrizzleKitScripts(SCRIPTS), [
    "db:generate",
    "db:push",
    "db:studio",
  ]);
  assert.deepEqual(
    findDrizzleKitScripts({
      ...SCRIPTS,
      "db:reset": "pnpm run db:push && tsx app/lib/db/seed.ts",
    }).includes("db:reset"),
    true,
  );
});

test("a production script rewritten as a bare command fails", () => {
  const { problems } = check({
    scripts: { ...SCRIPTS, "db:migrate:prod": "drizzle-kit migrate" },
  });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /script "db:migrate:prod" runs drizzle-kit/);
  assert.match(problems[0], /must reach drizzle-kit through/);
});

test("a package script naming the tool without a known subcommand still fails", () => {
  // A script command is a command line and nothing else, so the word alone is
  // enough there — which is where every drizzle-kit command in this
  // repository is actually spelled.
  const { problems } = check({
    scripts: { ...SCRIPTS, "db:teleport:prod": "drizzle-kit teleport" },
  });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /script "db:teleport:prod"/);
});

test("the entry point disappearing fails rather than passing on nothing", () => {
  const renamed = checkDrizzleKitEntryPoint({
    scripts: SCRIPTS,
    files: Object.entries({
      "app/lib/db/migrate-runner.server.ts": ENTRY_POINT_SOURCE,
      ...ALLOWED_FILES,
    }).map(([path, content]) => ({ path, content })),
  });
  assert.equal(renamed.problems.length, 2);
  assert.match(renamed.problems[0], /^app\/lib\/db\/migrate-runner\.server/);
  assert.match(renamed.problems[1], /was not among the scanned files/);
});

test("an entry point that no longer spawns fails rather than passing on nothing", () => {
  // Its own error text spells the command, so the command alone is not
  // evidence that anything is still spawned.
  const { problems } = check({
    files: {
      [ENTRY_POINT]: `export function migrateDatabase() {
  throw new Error("drizzle-kit migrate exited.");
}
`,
    },
  });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /no longer both names `node:child_process`/);
});

test("an allowance with nothing left to exempt is reported", () => {
  // What became of `scripts/run-db-tests.ts`: it started calling
  // `migrateDatabase` instead of spawning, and its entry had to come off the
  // list rather than sit there ready to re-permit a spawn that returned.
  const { problems } = check({
    files: {
      "scripts/check-drizzle-kit-entry-point.test.mjs": `import { migrateDatabase } from "../app/lib/db/drizzle-kit-migrate.server";

await migrateDatabase();
`,
    },
  });
  assert.equal(problems.length, 1);
  assert.match(
    problems[0],
    /still exempts scripts\/check-drizzle-kit-entry-point\.test\.mjs/,
  );
});

test("empty inputs fail instead of passing on nothing", () => {
  const { problems } = checkDrizzleKitEntryPoint({ scripts: {}, files: [] });
  assert.match(problems[0], /No source files were scanned/);
  assert.match(problems[1], /declares no scripts/);
});

// The build consumes an exit code and nothing else, so drive it the way
// `pnpm check:drizzle-kit-entry-point` does.
function run(files) {
  const out = [];
  const errors = [];
  const code = runCheck({
    readFile: (file) => {
      const content = files[file];
      if (content === undefined) throw new Error(`ENOENT: ${file}`);
      return content;
    },
    listFiles: () =>
      Object.keys(files).filter((file) => file !== "package.json"),
    writeOut: (text) => out.push(text),
    writeError: (text) => errors.push(text),
  });
  return { code, out: out.join(""), errors: errors.join("") };
}

const REPOSITORY = {
  "package.json": JSON.stringify({ scripts: SCRIPTS }),
  [ENTRY_POINT]: ENTRY_POINT_SOURCE,
  ...ALLOWED_FILES,
};

test("a compliant repository exits zero and reports on stdout", () => {
  const { code, out, errors } = run(REPOSITORY);
  assert.equal(code, 0);
  assert.equal(errors, "");
  assert.match(out, /drizzle-kit is started from/);
});

test("a drifted repository exits non-zero and explains itself on stderr", () => {
  const { code, out, errors } = run({
    ...REPOSITORY,
    "app/lib/db/migrate-prod.server.ts": `import { spawn } from "node:child_process";

spawn("pnpm", ["exec", "drizzle-kit", "migrate"]);
`,
  });
  assert.equal(code, 1);
  assert.equal(out, "");
  assert.match(errors, /^drizzle-kit-entry-point: /);
  assert.match(errors, /migrate-prod\.server\.ts:3 starts drizzle-kit/);
});

test("an unreadable package.json exits non-zero without a stack trace", () => {
  const { code, errors } = run({ "package.json": "{ not json" });
  assert.equal(code, 1);
  assert.match(errors, /^drizzle-kit-entry-point: /);
});

test("the repository's own sources start drizzle-kit only where they should", () => {
  const errors = [];
  const code = runCheck({
    writeOut: () => {},
    writeError: (text) => errors.push(text),
  });
  assert.equal(errors.join(""), "");
  assert.equal(code, 0);
});
