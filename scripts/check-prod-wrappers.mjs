// Enforce the one line in every prod-write wrapper that nothing else defends.
//
// `INGEST_PROD_UNATTENDED` exists for the Vercel crons, which have no operator
// to type `WRITE PROD` at them. `assertProdSafety` refuses an inherited value
// outright when stdin is a TTY — but a piped or scripted wrapper invocation has
// no TTY, and there the inherited flag satisfies the unattended branch and the
// write goes to production unconfirmed. Each wrapper therefore clears the flag
// for itself before handing off, and that step is the whole subject of this
// check. See docs/prod-write-scripts.md § Wrapper script for the full recipe.
//
// It exists because the rule drifted once already. Six of the nine wrappers
// were missing the line, not by anyone's decision but because the written
// recipe did not name the step and each new wrapper was copied from whichever
// existing one its author happened to open. A rule that lives only in prose
// drifts again; this is what makes it fail the build instead.
//
// The check runs inside `pnpm build`, so `.husky/pre-push` and every Vercel
// deploy reach it. It is deliberately not hoisted into the `buildCommand` in
// vercel.json ahead of `pnpm db:deploy:prod`: that position is reserved for the
// one guard whose own failure mode is a schema change mid-deploy, and
// scripts/check-vercel-db-deploy-config.mjs explains why nothing else belongs
// there.
//
// Static text analysis over the wrapper sources — it never runs a wrapper and
// never reads an environment variable. It reads each line as either a comment
// or a statement, so a `unset` or `exec` written inside a heredoc would be read
// as code; no wrapper uses one, and none needs to.

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const PACKAGE_FILE = "package.json";
const SCRIPTS_DIRECTORY = "scripts";
const WRAPPER_SUFFIX = "-prod.sh";
const FLAG = "INGEST_PROD_UNATTENDED";

// `pnpm db:deploy:prod` is the one `*:prod` script with no wrapper, and the
// exception is deliberate rather than drift: Vercel runs it non-interactively
// from the checked-in `buildCommand`, so there is no shell to inherit a flag
// from and no prompt it could be made to skip. It never reads the flag at all —
// its own gate requires four Vercel-supplied values plus a production host to
// agree, and it does nothing when run locally. Its command string is pinned by
// scripts/check-vercel-db-deploy-config.mjs, so the name cannot quietly come to
// mean something else while sitting on this list.
const EXEMPT_SCRIPTS = new Map([
  [
    "db:deploy:prod",
    "non-interactive Vercel deployment path, gated by VERCEL_*",
  ],
]);

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

const WRAPPER_REFERENCE = new RegExp(
  `(?:^|\\s)(${SCRIPTS_DIRECTORY}/[A-Za-z0-9._-]+${WRAPPER_SUFFIX.replace(".", "\\.")})(?=\\s|$)`,
);

export function findWrapperReference(command) {
  const match = WRAPPER_REFERENCE.exec(command);
  return match === null ? undefined : match[1];
}

// Enough shell to tell a statement from a comment: a `#` opens one only at the
// start of a word and only outside quotes, so `"$@"` and an echoed `#` survive.
// Backslash escapes are not tracked; no wrapper quotes a `#` that way.
export function stripComment(line) {
  let quote;
  // Walk by code unit, not code point: `index` both slices `line` and reads the
  // character before it, and a code-point split is one slot short per astral
  // character — enough to test the wrong neighbour and miss the `#` entirely,
  // or to cut the line short of where the comment really starts.
  for (const [index, character] of line.split("").entries()) {
    if (quote !== undefined) {
      if (character === quote) quote = undefined;
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      continue;
    }
    if (character === "#" && (index === 0 || /\s/.test(line[index - 1]))) {
      return line.slice(0, index);
    }
  }
  return line;
}

function clearsFlag(statement) {
  const match = /^unset\s+(?:-v\s+)?(.+)$/.exec(statement);
  if (match === null) return false;
  return match[1].trim().split(/\s+/).includes(FLAG);
}

function setsFlag(statement) {
  return new RegExp(`(?:^|\\s)(?:export\\s+)?${FLAG}=`).test(statement);
}

export function findWrapperViolations(wrapperPath, content) {
  let unsetLine;
  let execLine;
  const setLines = [];

  const lines = content.split("\n");
  for (const [index, line] of lines.entries()) {
    const statement = stripComment(line).trim();
    if (statement === "") continue;
    if (unsetLine === undefined && clearsFlag(statement)) unsetLine = index + 1;
    if (execLine === undefined && /^exec(?:\s|$)/.test(statement)) {
      execLine = index + 1;
    }
    if (setsFlag(statement)) setLines.push(index + 1);
  }

  const violations = [];
  if (unsetLine === undefined) {
    violations.push(
      `${wrapperPath} never runs \`unset ${FLAG}\`. Add it beside the \`export INGEST_TARGET=prod\` line: without it, a piped invocation from a shell that exports the flag writes to production with no typed "WRITE PROD" confirmation, because the non-TTY path takes the flag at face value.`,
    );
  }
  if (execLine === undefined) {
    violations.push(
      `${wrapperPath} has no \`exec\` line. Every wrapper hands off to its gated Node entry point with \`exec\`, and without one there is no point in the script this check can say the flag was cleared before.`,
    );
  }
  if (
    unsetLine !== undefined &&
    execLine !== undefined &&
    unsetLine > execLine
  ) {
    violations.push(
      `${wrapperPath} runs \`unset ${FLAG}\` on line ${unsetLine}, after the \`exec\` on line ${execLine}. \`exec\` replaces the shell, so nothing below it ever runs and the flag reaches the gated process intact.`,
    );
  }
  for (const setLine of setLines) {
    violations.push(
      `${wrapperPath}:${setLine} sets ${FLAG}. The flag is for the Vercel crons, which declare it in their own route code; a wrapper that sets it hands its gated process the unattended path it just took away.`,
    );
  }
  return violations;
}

export function checkProdWrappers({ scripts, wrapperFiles, readWrapper }) {
  const problems = [];
  const prodScripts = Object.keys(scripts)
    .filter((name) => name.endsWith(":prod"))
    .sort();

  if (prodScripts.length === 0) {
    problems.push(
      `${PACKAGE_FILE} declares no "*:prod" scripts. Either every production entry point was removed, or this check is now reading the wrong thing and passing on an empty set.`,
    );
  }

  const referencedBy = new Map();
  const exempt = [];
  for (const name of prodScripts) {
    const wrapperPath = findWrapperReference(scripts[name]);
    if (wrapperPath === undefined) {
      const reason = EXEMPT_SCRIPTS.get(name);
      if (reason === undefined) {
        problems.push(
          `${PACKAGE_FILE} script "${name}" does not invoke a ${SCRIPTS_DIRECTORY}/<name>${WRAPPER_SUFFIX} wrapper, so nothing clears ${FLAG} before it writes. Give it a wrapper following docs/prod-write-scripts.md, or add it to EXEMPT_SCRIPTS in this check with the reason it needs none.`,
        );
        continue;
      }
      exempt.push(`${name} (${reason})`);
      continue;
    }
    const existing = referencedBy.get(wrapperPath);
    if (existing === undefined) {
      referencedBy.set(wrapperPath, [name]);
    } else {
      existing.push(name);
    }
  }

  const wrapperPaths = [
    ...new Set([...wrapperFiles, ...referencedBy.keys()]),
  ].sort();
  if (wrapperPaths.length === 0) {
    problems.push(
      `No ${SCRIPTS_DIRECTORY}/*${WRAPPER_SUFFIX} wrappers were found to check. A check that examines nothing passes for the wrong reason.`,
    );
  }

  for (const wrapperPath of wrapperPaths) {
    const callers = referencedBy.get(wrapperPath) ?? [];
    if (callers.length === 0) {
      problems.push(
        `${wrapperPath} exists but no "*:prod" script in ${PACKAGE_FILE} invokes it. Wire it up or delete it — an orphaned wrapper still runs by hand and still writes to production.`,
      );
    }
    const content = readWrapper(wrapperPath);
    if (content === undefined) {
      problems.push(
        `${PACKAGE_FILE} script "${callers.join('", "')}" invokes ${wrapperPath}, which does not exist.`,
      );
      continue;
    }
    problems.push(...findWrapperViolations(wrapperPath, content));
  }

  return {
    problems,
    summary: [
      `Verified ${wrapperPaths.length} prod-write wrapper(s) clear ${FLAG} before \`exec\`.`,
      ...exempt.map((entry) => `No wrapper required: ${entry}.`),
    ],
  };
}

function readPackageScripts(readFile) {
  const parsed = JSON.parse(readFile(PACKAGE_FILE));
  if (typeof parsed !== "object" || parsed === null) {
    throw new Error(`${PACKAGE_FILE} is not an object.`);
  }
  const { scripts } = parsed;
  if (typeof scripts !== "object" || scripts === null) {
    throw new Error(`${PACKAGE_FILE} has no scripts object.`);
  }
  return Object.fromEntries(
    Object.entries(scripts).filter(
      ([, command]) => typeof command === "string",
    ),
  );
}

// Everything the CLI does apart from touching `process`, so the exit code the
// build depends on is reachable from a test.
export function runCheck({
  readFile = (file) => readFileSync(path.join(repoRoot, file), "utf8"),
  listWrappers = () =>
    readdirSync(path.join(repoRoot, SCRIPTS_DIRECTORY))
      .filter((entry) => entry.endsWith(WRAPPER_SUFFIX))
      .map((entry) => `${SCRIPTS_DIRECTORY}/${entry}`),
  writeOut,
  writeError,
}) {
  let result;
  try {
    result = checkProdWrappers({
      scripts: readPackageScripts(readFile),
      wrapperFiles: listWrappers(),
      readWrapper: (wrapperPath) => {
        try {
          return readFile(wrapperPath);
        } catch {
          return undefined;
        }
      },
    });
  } catch (error) {
    writeError(`prod-wrappers: ${error.message}\n`);
    return 1;
  }

  if (result.problems.length > 0) {
    for (const problem of result.problems) {
      writeError(`prod-wrappers: ${problem}\n`);
    }
    return 1;
  }
  for (const line of result.summary) {
    writeOut(`${line}\n`);
  }
  return 0;
}

if (
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === process.argv[1]
) {
  process.exitCode = runCheck({
    writeOut: (text) => process.stdout.write(text),
    writeError: (text) => process.stderr.write(text),
  });
}
