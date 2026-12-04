// Enforce that one module, and only one, starts a drizzle-kit process.
//
// drizzle-kit picks its database driver from whatever is installed, so a
// migration's transport is decided by the dependency tree rather than by any
// line of code. `app/lib/db/drizzle-kit-migrate.server.ts` answers that by
// reading the `Using '<driver>' driver for database querying` line back off
// drizzle-kit's stdout and refusing to continue unless it names `pg`, and both
// entry points carrying the production connection string go through it: the
// `pnpm db:deploy:prod` step Vercel runs before a production build, and the
// interactive `pnpm db:migrate:prod`.
//
// That assertion protects exactly the spawns that route through it. A second
// `spawn("pnpm", ["exec", "drizzle-kit", "migrate"])` added to a production
// path later would migrate production on an unasserted transport, and nothing
// about it would look wrong in review — it is the same line the entry point
// itself runs. This check is what makes the routing a build failure instead of
// a convention, one level up from the driver assertion it protects.
//
// It runs inside `pnpm build`, so `.husky/pre-push` and every Vercel deploy
// reach it. It is deliberately not hoisted into the `buildCommand` in
// vercel.json ahead of `pnpm db:deploy:prod`: that position is reserved for the
// one guard whose own failure mode is a schema change mid-deploy, and
// scripts/check-vercel-db-deploy-config.mjs explains why nothing else belongs
// there.
//
// Static text analysis over repository sources — it never runs drizzle-kit,
// spawns anything, or reads an environment variable. Three limits are worth
// knowing before trusting it:
//
//   - It blanks comments and lexes string literals, but not regular-expression
//     literals. An unbalanced quote inside one blinds the rest of that line;
//     single- and double-quoted state resets at a newline so the damage cannot
//     spread past it.
//   - A direct invocation is recognised by the drizzle-kit subcommand beside
//     it. A subcommand drizzle-kit adds later, invoked from a source file, is
//     missed until SUBCOMMANDS names it. Package scripts do not depend on that
//     list, and package scripts are how every drizzle-kit command in this
//     repository is actually spelled.
//   - Scope is executable repository code. Agent hooks under `.claude/` and
//     `.codex/` never carry a database URL, `docs/` and the README describe
//     drizzle-kit as prose, `vercel.json`'s buildCommand is pinned
//     character-for-character by scripts/check-vercel-db-deploy-config.mjs,
//     and the `migration-validation` job in `.gitlab-ci.yml` runs drizzle-kit
//     against a Postgres service container whose address it asserts before
//     connecting. None of those are production paths this check could improve.

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const PACKAGE_FILE = "package.json";

/** The one module allowed to start drizzle-kit. */
export const ENTRY_POINT = "app/lib/db/drizzle-kit-migrate.server.ts";

/**
 * drizzle-kit 0.31's commands. Used only to recognise a drizzle-kit command
 * line inside a source file, where the word also appears in ordinary prose.
 */
const SUBCOMMANDS = new Set([
  "check",
  "export",
  "generate",
  "migrate",
  "pull",
  "push",
  "studio",
  "up",
]);

/**
 * Source files that may start drizzle-kit even though they are not the entry
 * point, each with the reason it can never reach production. Adding an entry
 * is a deliberate decision: the reason has to be true of every future run of
 * that file, not just today's.
 */
export const ALLOWED_SOURCES = new Map([
  [
    "scripts/check-drizzle-kit-entry-point.test.mjs",
    "this check's own fixtures; every command in it is a string handed to the checker rather than run, which is also why a real spawn hidden there would go unseen",
  ],
]);

/**
 * Package scripts that run drizzle-kit directly. All three are developer
 * commands against whatever DATABASE_URL the shell already has, which in this
 * repository is the BWS-injected dev database. The two scripts that can carry
 * a production connection string — `db:deploy:prod` and `db:migrate:prod` —
 * are deliberately absent: they must reach drizzle-kit through the entry
 * point, and this list is what stops one of them being rewritten into a direct
 * command. `db:migrate` is absent for the opposite reason: it goes through the
 * entry point already, so it needs no allowance and having one would be a
 * stale exemption waiting to re-permit the name.
 *
 * It governs scripts that name drizzle-kit themselves, not ones that reach it
 * by running another script — `"db:migrate:prod": "pnpm db:push"` passes
 * here. That shape is already refused by scripts/check-prod-wrappers.mjs,
 * which requires every `*:prod` script to invoke a wrapper and runs
 * immediately before this check in `pnpm build`; `db:deploy:prod` is pinned
 * character-for-character by scripts/check-vercel-db-deploy-config.mjs on top
 * of that. Widening this list to the transitive set would demand an allowance
 * for every future script that wraps a developer command, for a production
 * shape two other guards already hold.
 */
export const ALLOWED_SCRIPTS = new Map([
  [
    "db:generate",
    "writes migration files from the schema; opens no connection",
  ],
  ["db:push", "developer schema push against the dev DATABASE_URL"],
  ["db:studio", "developer database browser"],
]);

/**
 * `containsProse` is not about comments. It says whether a statement in this
 * language can be something other than a command — which decides how much
 * corroboration an indirect invocation needs. See `findScriptCommands`.
 */
const JS_SYNTAX = {
  lineComment: "//",
  lineCommentAtWordStart: false,
  blockComment: true,
  templates: true,
  containsProse: true,
};

const SHELL_SYNTAX = {
  lineComment: "#",
  lineCommentAtWordStart: true,
  blockComment: false,
  templates: false,
  containsProse: false,
};

const SYNTAX_BY_EXTENSION = new Map([
  [".bash", SHELL_SYNTAX],
  [".cjs", JS_SYNTAX],
  [".cts", JS_SYNTAX],
  [".js", JS_SYNTAX],
  [".jsx", JS_SYNTAX],
  [".mjs", JS_SYNTAX],
  [".mts", JS_SYNTAX],
  [".sh", SHELL_SYNTAX],
  [".ts", JS_SYNTAX],
  [".tsx", JS_SYNTAX],
]);

/** Executable repository code. See the scope note in the header comment. */
const SCANNED_ROOTS = [
  ".husky",
  "agent-definitions",
  "app",
  "eslint-rules",
  "scripts",
  "tests",
];

/** Husky's own generated shims, and installed packages. */
const SKIPPED_DIRECTORIES = new Set(["_", "node_modules"]);

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

/**
 * `drizzle-kit` as a whole word. The trailing boundary is what keeps
 * `drizzle-kit-migrate.server` and `check:drizzle-kit-entry-point` — a module
 * path and this check's own script name — from reading as the command.
 */
const COMMAND_WORD = "(?<![A-Za-z0-9_-])drizzle-kit(?![A-Za-z0-9_-])";

/**
 * A fresh matcher every time. A shared `/g` regex carries `lastIndex` from
 * whatever tested it last, and `matchAll` copies that offset into its own
 * matcher — so one leaked value would start every later file scan partway in
 * and quietly report less than it read.
 */
function commandWordMatcher() {
  return new RegExp(COMMAND_WORD, "g");
}

/**
 * What can sit between two words of one command: whitespace, and the quoting
 * and bracketing that spells the same command as an argument array.
 */
const SEPARATOR = "[\\s,'\"`\\[\\]()]";

/** A flag between the command and its subcommand, e.g. `--config=drizzle.ts`. */
const FLAG = `--?[A-Za-z0-9][^\\s,'"\`\\[\\]()]*`;

const SUBCOMMAND_AFTER = new RegExp(
  `^(?:${SEPARATOR}+${FLAG})*${SEPARATOR}+([a-z]+)`,
);

const EXEC_BEFORE = new RegExp(`(?:^|[^A-Za-z0-9_-])exec${SEPARATOR}+$`);

const CHILD_PROCESS_IMPORT = /["'](?:node:)?child_process["']/;

/**
 * Replaces every comment character with a space, preserving offsets and line
 * breaks so a match still reports the line it is on.
 *
 * String literals are lexed only so a comment marker inside one is not
 * mistaken for a comment. Single- and double-quoted state resets at a newline,
 * which is true of both languages and bounds the damage of an unbalanced quote
 * — an apostrophe in a shell word, a quote inside a regular-expression literal
 * — to the line carrying it.
 */
export function blankComments(source, syntax) {
  const { lineComment, lineCommentAtWordStart, blockComment, templates } =
    syntax;
  // Split by code unit, not code point: every offset below comes from
  // `source`, and a code-point array is one slot short per astral character —
  // enough to leave the head of a later comment intact and erase the same
  // number of real characters after it.
  const characters = source.split("");
  let quote;
  let index = 0;

  function blank(from, to) {
    for (let position = from; position < to; position += 1) {
      if (characters[position] !== "\n") characters[position] = " ";
    }
  }

  while (index < source.length) {
    const character = source[index];

    if (quote !== undefined) {
      if (character === "\\") {
        index += 2;
        continue;
      }
      if (character === quote || (character === "\n" && quote !== "`")) {
        quote = undefined;
      }
      index += 1;
      continue;
    }

    if (blockComment && source.startsWith("/*", index)) {
      const end = source.indexOf("*/", index + 2);
      const stop = end === -1 ? source.length : end + 2;
      blank(index, stop);
      index = stop;
      continue;
    }

    const atWordStart = index === 0 || /[\s;&|]/.test(source[index - 1] ?? "");
    if (
      source.startsWith(lineComment, index) &&
      (!lineCommentAtWordStart || atWordStart)
    ) {
      const end = source.indexOf("\n", index);
      const stop = end === -1 ? source.length : end;
      blank(index, stop);
      index = stop;
      continue;
    }

    if (
      character === '"' ||
      character === "'" ||
      (templates && character === "`")
    ) {
      quote = character;
    }
    index += 1;
  }

  return characters.join("");
}

export function commentSyntaxFor(filePath) {
  const extension = path.posix.extname(filePath);
  if (extension === "") {
    return filePath.startsWith(".husky/") ? SHELL_SYNTAX : undefined;
  }
  return SYNTAX_BY_EXTENSION.get(extension);
}

function lineNumberAt(source, index) {
  let line = 1;
  for (let position = 0; position < index; position += 1) {
    if (source[position] === "\n") line += 1;
  }
  return line;
}

/**
 * Every drizzle-kit command spelled out in `code`, which must already have had
 * its comments blanked.
 */
export function findCommands(code) {
  const commands = [];
  for (const match of code.matchAll(commandWordMatcher())) {
    const start = match.index;
    const after = SUBCOMMAND_AFTER.exec(code.slice(start + match[0].length));
    const subcommand = after?.[1];
    if (subcommand !== undefined && SUBCOMMANDS.has(subcommand)) {
      commands.push({
        line: lineNumberAt(code, start),
        detail: `the \`${subcommand}\` command`,
      });
      continue;
    }
    if (EXEC_BEFORE.test(code.slice(0, start))) {
      commands.push({
        line: lineNumberAt(code, start),
        detail: "a `pnpm exec` invocation",
      });
    }
  }
  return commands;
}

function scriptReference(name) {
  return new RegExp(
    `(?:^|[^A-Za-z0-9_:.-])pnpm(?:${SEPARATOR}+run)?${SEPARATOR}+${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9_:.-])`,
    "g",
  );
}

/**
 * Commands a file issues indirectly, by running a package script that is
 * itself a drizzle-kit command.
 *
 * In a source file this needs corroboration: `pnpm db:migrate` is also how
 * five route modules tell an operator to catch a database up, so the words
 * alone are not evidence of a spawn. Requiring the file to name
 * `child_process` separates the two, at the cost of missing a file that starts
 * processes through some other module.
 *
 * A shell script needs none. Every statement in one is a command line, and the
 * production migrate wrapper is a shell script: handing off to `pnpm
 * db:migrate` there would skip the driver assertion and `assertProdSafety`
 * both, on a shell that has just exported the production connection string.
 */
export function findScriptCommands(code, drizzleKitScripts, syntax) {
  if (syntax.containsProse && !CHILD_PROCESS_IMPORT.test(code)) return [];
  const commands = [];
  for (const name of drizzleKitScripts) {
    for (const match of code.matchAll(scriptReference(name))) {
      commands.push({
        line: lineNumberAt(code, match.index),
        detail: `the \`${name}\` package script`,
      });
    }
  }
  return commands.sort((first, second) => first.line - second.line);
}

/**
 * Package scripts that name drizzle-kit themselves. A script command is a
 * command line and nothing else, so the bare word is enough here — which also
 * means a subcommand drizzle-kit adds later is caught in the one place this
 * repository actually spells its drizzle-kit commands.
 */
export function findDirectDrizzleKitScripts(scripts) {
  return Object.entries(scripts)
    .filter(([, command]) =>
      new RegExp(COMMAND_WORD).test(blankComments(command, SHELL_SYNTAX)),
    )
    .map(([name]) => name)
    .sort();
}

/**
 * Every package script that reaches drizzle-kit, directly or by running
 * another script that does.
 */
export function findDrizzleKitScripts(scripts) {
  const reaching = new Set(findDirectDrizzleKitScripts(scripts));
  for (;;) {
    const added = Object.entries(scripts).filter(
      ([name, command]) =>
        !reaching.has(name) &&
        [...reaching].some((target) => scriptReference(target).test(command)),
    );
    if (added.length === 0) return [...reaching].sort();
    for (const [name] of added) reaching.add(name);
  }
}

export function checkDrizzleKitEntryPoint({ scripts, files }) {
  const problems = [];

  if (files.length === 0) {
    problems.push(
      "No source files were scanned. A check that reads nothing reports no violations for the wrong reason.",
    );
  }
  if (Object.keys(scripts).length === 0) {
    problems.push(
      `${PACKAGE_FILE} declares no scripts. Either every entry point was removed, or this check is now reading the wrong thing.`,
    );
  }

  const drizzleKitScripts = findDrizzleKitScripts(scripts);
  const usedAllowances = new Set();

  for (const name of findDirectDrizzleKitScripts(scripts)) {
    if (ALLOWED_SCRIPTS.has(name)) {
      usedAllowances.add(`script:${name}`);
      continue;
    }
    problems.push(
      `${PACKAGE_FILE} script "${name}" runs drizzle-kit directly (\`${scripts[name]}\`). A script that can be handed a production DATABASE_URL must reach drizzle-kit through ${ENTRY_POINT}, which stops the run unless drizzle-kit announces the expected driver. Point it at an entry point that calls \`migrateDatabase\`, or add it to ALLOWED_SCRIPTS in this check with the reason it can never carry production credentials.`,
    );
  }

  let entryPointScanned = false;
  let entryPointSpawns = false;

  for (const file of files) {
    const syntax = commentSyntaxFor(file.path);
    if (syntax === undefined) continue;
    const code = blankComments(file.content, syntax);
    const commands = [
      ...findCommands(code),
      ...findScriptCommands(code, drizzleKitScripts, syntax),
    ].sort((first, second) => first.line - second.line);

    if (file.path === ENTRY_POINT) {
      entryPointScanned = true;
      entryPointSpawns = commands.length > 0 && CHILD_PROCESS_IMPORT.test(code);
      continue;
    }
    if (commands.length === 0) continue;

    const allowance = ALLOWED_SOURCES.get(file.path);
    if (allowance !== undefined) {
      usedAllowances.add(`source:${file.path}`);
      continue;
    }
    for (const command of commands) {
      problems.push(
        `${file.path}:${command.line} starts drizzle-kit itself (${command.detail}). Only ${ENTRY_POINT} may do that: it reads the driver drizzle-kit announces on stdout and refuses to go on unless it names the expected one, and a spawn that goes around it migrates whatever database it is pointed at on an unasserted transport. Call \`migrateDatabase\` from ${ENTRY_POINT} instead, or add this file to ALLOWED_SOURCES in this check with the reason it can never carry a production connection string. If this is prose rather than a command — an operator message naming what to run — reword it so it does not spell a runnable command line; this check reads command lines, not mentions.`,
      );
    }
  }

  if (!entryPointScanned) {
    problems.push(
      `${ENTRY_POINT} was not among the scanned files. This check no longer reads the module it exists to protect, so it cannot tell that module apart from any other spawn.`,
    );
  } else if (!entryPointSpawns) {
    problems.push(
      `${ENTRY_POINT} no longer both names \`node:child_process\` and spells a drizzle-kit command, which is what a spawn looks like to a text check. Either the driver assertion moved and this check is now guarding an empty set, or the way the command is written has changed; update ENTRY_POINT or SUBCOMMANDS in this check to match.`,
    );
  }

  for (const [name] of ALLOWED_SCRIPTS) {
    if (usedAllowances.has(`script:${name}`)) continue;
    problems.push(
      `ALLOWED_SCRIPTS in this check still exempts ${PACKAGE_FILE} script "${name}", which no longer runs drizzle-kit. Drop the entry: a stale allowance silently re-permits the name if something else later claims it.`,
    );
  }
  for (const [filePath] of ALLOWED_SOURCES) {
    if (usedAllowances.has(`source:${filePath}`)) continue;
    problems.push(
      `ALLOWED_SOURCES in this check still exempts ${filePath}, which no longer starts drizzle-kit. Drop the entry: a stale allowance silently re-permits the file if a spawn returns to it.`,
    );
  }

  return {
    problems,
    summary: [
      `Verified ${files.length} executable file(s) and ${Object.keys(scripts).length} package script(s): drizzle-kit is started from ${ENTRY_POINT} and nowhere else unexpected.`,
      ...[...ALLOWED_SOURCES].map(
        ([filePath, reason]) => `Allowed elsewhere: ${filePath} — ${reason}.`,
      ),
      ...[...ALLOWED_SCRIPTS].map(
        ([name, reason]) =>
          `Allowed elsewhere: ${PACKAGE_FILE} "${name}" — ${reason}.`,
      ),
    ],
  };
}

function toRepoPath(absolutePath) {
  return path.relative(repoRoot, absolutePath).split(path.sep).join("/");
}

function walkFiles(root) {
  let entries;
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((entry) => {
    const entryPath = path.join(root, entry.name);
    if (!entry.isDirectory()) return [entryPath];
    return SKIPPED_DIRECTORIES.has(entry.name) ? [] : walkFiles(entryPath);
  });
}

function listSourceFiles() {
  const nested = SCANNED_ROOTS.flatMap((root) =>
    walkFiles(path.join(repoRoot, root)),
  );
  const rootLevel = readdirSync(repoRoot, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(repoRoot, entry.name));
  return [...nested, ...rootLevel]
    .map(toRepoPath)
    .filter((filePath) => commentSyntaxFor(filePath) !== undefined)
    .sort();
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
  listFiles = listSourceFiles,
  writeOut,
  writeError,
}) {
  let result;
  try {
    result = checkDrizzleKitEntryPoint({
      scripts: readPackageScripts(readFile),
      files: listFiles().map((filePath) => ({
        path: filePath,
        content: readFile(filePath),
      })),
    });
  } catch (error) {
    writeError(`drizzle-kit-entry-point: ${error.message}\n`);
    return 1;
  }

  if (result.problems.length > 0) {
    for (const problem of result.problems) {
      writeError(`drizzle-kit-entry-point: ${problem}\n`);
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
