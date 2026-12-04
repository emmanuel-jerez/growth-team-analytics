import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  checkProdWrappers,
  findWrapperReference,
  findWrapperViolations,
  runCheck,
  stripComment,
} from "./check-prod-wrappers.mjs";

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

const WRAPPER = "scripts/example-ingest-prod.sh";

function wrapper(body) {
  return `#!/usr/bin/env bash
# See docs/prod-write-scripts.md for the required wrapper pattern.

set -euo pipefail

echo -n "Production DATABASE_URL: "
read -rs PROD_DB_URL

export DATABASE_URL="$PROD_DB_URL"
unset PROD_DB_URL
export INGEST_TARGET=prod
${body}
`;
}

const GOOD = wrapper(`unset INGEST_PROD_UNATTENDED

exec node --env-file=.env.local --import tsx app/lib/ingest/example.server.ts "$@"`);

function check(options = {}) {
  const files = options.files ?? { [WRAPPER]: GOOD };
  return checkProdWrappers({
    scripts: options.scripts ?? { "example:ingest:prod": `bash ${WRAPPER}` },
    wrapperFiles: options.wrapperFiles ?? Object.keys(files),
    readWrapper: (wrapperPath) => files[wrapperPath],
  });
}

test("a wrapper that clears the flag before exec passes", () => {
  const { problems, summary } = check();
  assert.deepEqual(problems, []);
  assert.deepEqual(summary, [
    "Verified 1 prod-write wrapper(s) clear INGEST_PROD_UNATTENDED before `exec`.",
  ]);
});

test("a wrapper missing the unset fails and says what it exposes", () => {
  // The drift this whole check exists to prevent: six of the nine wrappers
  // looked exactly like this before it was written.
  const violations = findWrapperViolations(
    WRAPPER,
    wrapper(`exec node --import tsx app/lib/ingest/example.server.ts "$@"`),
  );
  assert.equal(violations.length, 1);
  assert.match(violations[0], /never runs `unset INGEST_PROD_UNATTENDED`/);
  assert.match(violations[0], /piped invocation/);
});

test("clearing the flag after exec does not count", () => {
  // `exec` replaces the shell, so a line below it is decoration.
  const violations = findWrapperViolations(
    WRAPPER,
    wrapper(`exec node --import tsx app/lib/ingest/example.server.ts "$@"
unset INGEST_PROD_UNATTENDED`),
  );
  assert.equal(violations.length, 1);
  assert.match(violations[0], /on line 13, after the `exec` on line 12/);
});

test("the unset named only in a comment does not count", () => {
  const violations = findWrapperViolations(
    WRAPPER,
    wrapper(`# unset INGEST_PROD_UNATTENDED
exec node --import tsx app/lib/ingest/example.server.ts "$@"`),
  );
  assert.equal(violations.length, 1);
  assert.match(violations[0], /never runs `unset INGEST_PROD_UNATTENDED`/);
});

test("the flag cleared alongside other names still counts", () => {
  for (const line of [
    "unset PROD_DB_URL INGEST_PROD_UNATTENDED",
    "unset -v INGEST_PROD_UNATTENDED",
    "unset INGEST_PROD_UNATTENDED # cron-only flag",
  ]) {
    assert.deepEqual(
      findWrapperViolations(
        WRAPPER,
        wrapper(`${line}
exec node --import tsx app/lib/ingest/example.server.ts "$@"`),
      ),
      [],
      line,
    );
  }
});

test("a name that merely contains the flag does not count", () => {
  const violations = findWrapperViolations(
    WRAPPER,
    wrapper(`unset INGEST_PROD_UNATTENDED_LEGACY
exec node --import tsx app/lib/ingest/example.server.ts "$@"`),
  );
  assert.equal(violations.length, 1);
  assert.match(violations[0], /never runs `unset INGEST_PROD_UNATTENDED`/);
});

test("a wrapper that sets the flag fails even though it also clears it", () => {
  const violations = findWrapperViolations(
    WRAPPER,
    wrapper(`unset INGEST_PROD_UNATTENDED
export INGEST_PROD_UNATTENDED=1
exec node --import tsx app/lib/ingest/example.server.ts "$@"`),
  );
  assert.equal(violations.length, 1);
  assert.match(violations[0], /:13 sets INGEST_PROD_UNATTENDED/);
});

test("a wrapper with no exec line fails rather than passing vacuously", () => {
  const violations = findWrapperViolations(
    WRAPPER,
    wrapper(`unset INGEST_PROD_UNATTENDED
node --import tsx app/lib/ingest/example.server.ts "$@"`),
  );
  assert.equal(violations.length, 1);
  assert.match(violations[0], /has no `exec` line/);
});

test("stripComment keeps the code and drops the comment", () => {
  // Callers trim, so a whole-line comment need only come back blank.
  assert.equal(stripComment("  # a whole-line comment").trim(), "");
  assert.equal(stripComment("#!/usr/bin/env bash"), "");
  assert.equal(
    stripComment("read -rs PROD_DB_URL # hidden input"),
    "read -rs PROD_DB_URL ",
  );
  // A `#` opens a comment only at the start of a word, and only outside quotes.
  assert.equal(stripComment('echo "run #1"'), 'echo "run #1"');
  assert.equal(
    stripComment("export INGEST_TARGET=prod#1"),
    "export INGEST_TARGET=prod#1",
  );
});

test("an astral character does not shift where the comment starts", () => {
  // Both offsets in the walk index the line itself, so the walk has to be
  // indexed the same way. One slot short per emoji tests the wrong neighbour
  // and the `#` goes unread, leaving comment text to be matched as a statement;
  // two slots short cut inside the code instead.
  assert.equal(
    stripComment('echo "🙂 to prod" # a friendly banner'),
    'echo "🙂 to prod" ',
  );
  assert.equal(stripComment('echo "🙂🙂" && x # note'), 'echo "🙂🙂" && x ');
  // What that costs the check: a compliant wrapper reported as setting the flag
  // because a comment beside an emoji mentions it.
  assert.deepEqual(
    findWrapperViolations(
      WRAPPER,
      wrapper(`echo "Writing to prod 🙂" # INGEST_PROD_UNATTENDED=1 is for the crons
unset INGEST_PROD_UNATTENDED
exec node --import tsx app/lib/ingest/example.server.ts "$@"`),
    ),
    [],
  );
});

test("findWrapperReference finds the wrapper a script invokes", () => {
  assert.equal(
    findWrapperReference("bash scripts/db-seed-prod.sh"),
    "scripts/db-seed-prod.sh",
  );
  assert.equal(
    findWrapperReference("bash scripts/db-seed-prod.sh --dry-run"),
    "scripts/db-seed-prod.sh",
  );
  assert.equal(
    findWrapperReference("tsx app/lib/db/production-deploy-cli.server.ts"),
    undefined,
  );
});

test("db:deploy:prod is the documented exception and is not caught", () => {
  // Vercel runs it non-interactively from the checked-in buildCommand: no
  // wrapper, no shell to inherit the flag from, and no prompt to skip.
  const { problems, summary } = check({
    scripts: {
      "db:deploy:prod": "tsx app/lib/db/production-deploy-cli.server.ts",
      "example:ingest:prod": `bash ${WRAPPER}`,
    },
  });
  assert.deepEqual(problems, []);
  assert.equal(summary.length, 2);
  assert.match(summary[1], /^No wrapper required: db:deploy:prod /);
});

test("any other wrapper-less :prod script fails", () => {
  const { problems } = check({
    scripts: {
      "example:ingest:prod": `bash ${WRAPPER}`,
      "rogue:ingest:prod": "tsx app/lib/ingest/rogue.server.ts",
    },
  });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /"rogue:ingest:prod" does not invoke a/);
});

test("a wrapper nothing invokes fails rather than going unchecked", () => {
  // It is still runnable by hand, and skipping it would let the next drift in
  // through a script that was simply never wired into package.json.
  const { problems } = check({
    files: { [WRAPPER]: GOOD, "scripts/orphan-prod.sh": GOOD },
  });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /scripts\/orphan-prod\.sh exists but no/);
});

test("a script pointing at a wrapper that does not exist fails", () => {
  const { problems } = check({ files: {}, wrapperFiles: [] });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /which does not exist/);
});

test("empty inputs fail instead of passing on nothing", () => {
  const noScripts = check({ scripts: { build: "react-router build" } });
  assert.equal(noScripts.problems.length, 2);
  assert.match(noScripts.problems[0], /declares no "\*:prod" scripts/);
  assert.match(noScripts.problems[1], /exists but no/);

  const noWrappers = check({ scripts: {}, files: {}, wrapperFiles: [] });
  assert.equal(noWrappers.problems.length, 2);
  assert.match(noWrappers.problems[1], /A check that examines nothing passes/);
});

// The build consumes an exit code and nothing else, so drive it the way
// `pnpm check:prod-wrappers` does.
function run(files) {
  const out = [];
  const errors = [];
  const code = runCheck({
    readFile: (file) => {
      const content = files[file];
      if (content === undefined) throw new Error(`ENOENT: ${file}`);
      return content;
    },
    listWrappers: () =>
      Object.keys(files).filter((file) => file.endsWith("-prod.sh")),
    writeOut: (text) => out.push(text),
    writeError: (text) => errors.push(text),
  });
  return { code, out: out.join(""), errors: errors.join("") };
}

const PACKAGE_JSON = JSON.stringify({
  scripts: { "example:ingest:prod": `bash ${WRAPPER}` },
});

test("a compliant repository exits zero and reports on stdout", () => {
  const { code, out, errors } = run({
    "package.json": PACKAGE_JSON,
    [WRAPPER]: GOOD,
  });
  assert.equal(code, 0);
  assert.equal(errors, "");
  assert.match(out, /Verified 1 prod-write wrapper\(s\)/);
});

test("a drifted wrapper exits non-zero and explains itself on stderr", () => {
  const { code, out, errors } = run({
    "package.json": PACKAGE_JSON,
    [WRAPPER]: wrapper(
      `exec node --import tsx app/lib/ingest/example.server.ts "$@"`,
    ),
  });
  assert.equal(code, 1);
  assert.equal(out, "");
  assert.match(errors, /^prod-wrappers: /);
  assert.match(errors, /never runs `unset INGEST_PROD_UNATTENDED`/);
});

test("an unreadable package.json exits non-zero without a stack trace", () => {
  const { code, errors } = run({ "package.json": "{ not json" });
  assert.equal(code, 1);
  assert.match(errors, /^prod-wrappers: /);
});

test("the repository's own prod-write wrappers satisfy the convention", () => {
  const { problems } = checkProdWrappers({
    scripts: JSON.parse(
      readFileSync(path.join(repoRoot, "package.json"), "utf8"),
    ).scripts,
    wrapperFiles: readdirSync(path.join(repoRoot, "scripts"))
      .filter((entry) => entry.endsWith("-prod.sh"))
      .map((entry) => `scripts/${entry}`),
    readWrapper: (wrapperPath) =>
      readFileSync(path.join(repoRoot, wrapperPath), "utf8"),
  });
  assert.deepEqual(problems, []);
});
