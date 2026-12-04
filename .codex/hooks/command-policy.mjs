import path from "node:path";
import process from "node:process";

const SHELL_OPERATORS = new Set([";", "\n", "&&", "||", "|", "&", "(", ")"]);
const SHELLS = new Set(["bash", "dash", "sh", "zsh"]);
const OPAQUE_SHELL_COMMANDS = new Set([
  "!",
  "{",
  "}",
  "case",
  "coproc",
  "do",
  "done",
  "elif",
  "else",
  "esac",
  "fi",
  "for",
  "function",
  "if",
  "select",
  "then",
  "until",
  "while",
]);
const MAIN_COMMIT_COMMANDS = new Set([
  "am",
  "cherry-pick",
  "commit",
  "merge",
  "pull",
  "rebase",
  "revert",
]);
const SAFETY_GOVERNED_GIT_COMMANDS = new Set([
  ...MAIN_COMMIT_COMMANDS,
  "branch",
  "checkout",
  "clean",
  "config",
  "fetch",
  "gc",
  "notes",
  "push",
  "prune",
  "reflog",
  "remote",
  "replace",
  "reset",
  "restore",
  "rm",
  "send-pack",
  "stash",
  "switch",
  "symbolic-ref",
  "tag",
  "update-ref",
  "worktree",
]);
const FILE_ACCESS_COMMANDS = new Set([
  "awk",
  "base32",
  "base64",
  "cat",
  "cp",
  "dd",
  "grep",
  "head",
  "hexdump",
  "less",
  "more",
  "mv",
  "od",
  "openssl",
  "rg",
  "sed",
  "strings",
  "tail",
  "tar",
  "xxd",
  "zip",
]);
const BWS_ALLOWED_COMMANDS = new Set(["gitlab-mr", "project-devctl"]);
const PROTECTED_GIT_LONG_OPTIONS = new Set([
  "--abort",
  "--add",
  "--all",
  "--amend",
  "--branches",
  "--delete",
  "--discard-changes",
  "--edit",
  "--force",
  "--force-create",
  "--force-if-includes",
  "--force-with-lease",
  "--mirror",
  "--move",
  "--no-verify",
  "--prune",
  "--prune-tags",
  "--remove-section",
  "--rename-section",
  "--replace-all",
  "--staged",
  "--stdin",
  "--unset",
  "--unset-all",
  "--worktree",
]);
const BWS_ALLOWED_PNPM_SCRIPTS = new Set([
  "agent:check",
  "amazon:ingest",
  "attribution:ingest",
  "attribution:products:ingest",
  "attribution:products:ingest:prod",
  "attribution:products:import-csv",
  "attribution:products:import-csv:prod",
  "build",
  "db:explain:attribution",
  "db:generate",
  "db:migrate",
  "db:push",
  "db:seed",
  "db:studio",
  "dev",
  "format:check",
  "intelligems:sync",
  "lint",
  "meta:token:check",
  "meta:url-spend:ingest",
  "start",
  "test",
  "test:coverage",
  "test:db",
  "test:db:agent-tools",
  "test:db:attribution-products-csv-import",
  "test:e2e",
  "test:e2e:trace",
  "test:render",
  "typecheck",
  "vercel:check-cron-config",
]);

const remediation = {
  BWS_DIRECT:
    "Direct BWS reads can expose secrets. Use `bws run -- <command>` or the supported `project-devctl` wrapper so secrets stay process-scoped.",
  BWS_ENV_DUMP:
    "This BWS-backed command could print injected secrets. Run the intended child command directly and inspect only bounded, non-secret output.",
  BWS_ENV_FILE:
    "Do not print the BWS bootstrap environment file. Source it only for an approved BWS command, and never expose its contents.",
  BWS_UNBOUNDED_CHILD:
    "This BWS child command is not on the bounded project allowlist. Use a checked-in `pnpm` script, `project-devctl`, or `gitlab-mr`; add a reviewed allowlist entry before passing secrets to another program.",
  GIT_BYPASS:
    "Git hook bypass flags are prohibited. Make dependencies ready, fix the hook failure, and rerun the commit or push without bypassing hooks.",
  GIT_COMMIT_MAIN:
    "Direct commits to `main` are prohibited. Create or switch to an isolated task branch, then commit there.",
  GIT_DESTRUCTIVE:
    "This destructive Git operation is blocked. Preserve the current work, use a recoverable alternative, or ask the user to perform the operation explicitly.",
  GIT_ALIAS:
    "Git aliases can hide the operation from the command guard. Invoke the underlying Git subcommand directly so its safety policy can be evaluated.",
  GIT_FORCE_PUSH:
    "Force-pushing is blocked. Push the task branch normally or ask the user to perform the history rewrite explicitly.",
  GIT_PUSH_MAIN:
    "Direct pushes to `main` are prohibited. Push the current task branch with upstream tracking instead.",
  GIT_REPOSITORY:
    "Explicit `--git-dir`, `--work-tree`, or opaque Git config-environment options prevent reliable repository-policy evaluation. Use `git -C <path> <subcommand>` and explicit safe options instead.",
  GIT_WORKTREE:
    "This worktree operation has an unsafe or unresolved target. Use an explicit task-worktree path without `--force`, globs, variables, or broad directory targets.",
  INVALID_EVENT:
    "The command guard received an invalid Codex `PreToolUse` payload. Inspect the installed hook contract before retrying the command.",
  OPAQUE_SHELL:
    "This shell wrapper can hide the operation from the command guard. Invoke the underlying command directly so its safety policy can be evaluated.",
};

function basename(token) {
  return path.posix.basename(token.replaceAll("\\", "/"));
}

function flushToken(tokens, current) {
  if (current.value.length > 0 || current.started) tokens.push(current.value);
  current.value = "";
  current.started = false;
}

function hasUnquotedRedirection(command) {
  let quote = null;
  for (let index = 0; index < command.length; index += 1) {
    const character = command[index];
    if (quote === "'") {
      if (character === "'") quote = null;
      continue;
    }
    if (character === "\\") {
      index += 1;
      continue;
    }
    if (quote === '"') {
      if (character === '"') quote = null;
      continue;
    }
    if (character === "'" || character === '"') {
      quote = character;
      continue;
    }
    if (character === "<" || character === ">") return true;
  }
  return false;
}

export function tokenizeShell(command) {
  const tokens = [];
  const current = { value: "", started: false };
  let quote = null;

  for (let index = 0; index < command.length; index += 1) {
    const character = command[index];
    if (quote === "'") {
      if (character === "'") quote = null;
      else current.value += character;
      current.started = true;
      continue;
    }
    if (quote === '"') {
      if (character === '"') quote = null;
      else if (character === "\\" && index + 1 < command.length) {
        if (command[index + 1] === "\n") {
          index += 1;
          continue;
        }
        if (command[index + 1] === "\r" && command[index + 2] === "\n") {
          index += 2;
          continue;
        }
        index += 1;
        current.value += command[index];
      } else current.value += character;
      current.started = true;
      continue;
    }
    if (character === "'" || character === '"') {
      quote = character;
      current.started = true;
      continue;
    }
    if (character === "\\" && index + 1 < command.length) {
      if (command[index + 1] === "\n") {
        index += 1;
        continue;
      }
      if (command[index + 1] === "\r" && command[index + 2] === "\n") {
        index += 2;
        continue;
      }
      index += 1;
      current.value += command[index];
      current.started = true;
      continue;
    }
    if (character === "#" && !current.started) {
      while (index < command.length && command[index] !== "\n") index += 1;
      if (index < command.length) {
        flushToken(tokens, current);
        tokens.push("\n");
      }
      continue;
    }
    if (/\s/u.test(character)) {
      flushToken(tokens, current);
      if (character === "\n") tokens.push("\n");
      continue;
    }
    if ([";", "|", "&", "(", ")"].includes(character)) {
      flushToken(tokens, current);
      const pair = `${character}${command[index + 1] ?? ""}`;
      if (pair === "&&" || pair === "||") {
        tokens.push(pair);
        index += 1;
      } else tokens.push(character);
      continue;
    }
    current.value += character;
    current.started = true;
  }
  flushToken(tokens, current);
  return tokens;
}

function splitSegments(tokens) {
  const segments = [];
  let current = [];
  for (const token of tokens) {
    if (SHELL_OPERATORS.has(token)) {
      if (current.length > 0) segments.push(current);
      current = [];
    } else current.push(token);
  }
  if (current.length > 0) segments.push(current);
  return segments;
}

function isAssignment(token) {
  return /^[A-Za-z_][A-Za-z0-9_]*=/u.test(token);
}

function isEnvironmentAssignment(token) {
  const separator = token.indexOf("=");
  return separator > 0 && !token.slice(0, separator).includes("\0");
}

function unwrapCommand(tokens) {
  let index = 0;
  while (index < tokens.length && isAssignment(tokens[index])) index += 1;
  for (;;) {
    const executable = tokens[index] ?? "";
    const command = basename(executable);
    if (command === "builtin") {
      return {
        command: "",
        executable: "",
        index,
        args: [],
        opaqueWrapper: true,
      };
    }
    if (command === "command" || command === "nohup" || command === "time") {
      index += 1;
      if (tokens[index] === "--") index += 1;
      else if (tokens[index]?.startsWith("-")) {
        return {
          command: "",
          executable: "",
          index,
          args: [],
          opaqueWrapper: true,
        };
      }
      continue;
    }
    if (command === "exec") {
      index += 1;
      if (tokens[index] === "--") index += 1;
      else if (tokens[index]?.startsWith("-")) {
        return {
          command: "",
          executable: "",
          index,
          args: [],
          opaqueWrapper: true,
        };
      }
      continue;
    }
    if (command === "env") {
      index += 1;
      if (tokens[index] === "--") index += 1;
      else if (tokens[index]?.startsWith("-")) {
        return {
          command: "",
          executable: "",
          index,
          args: [],
          opaqueWrapper: true,
        };
      }
      while (index < tokens.length && isEnvironmentAssignment(tokens[index])) {
        index += 1;
      }
      continue;
    }
    if (command === "sudo") {
      index += 1;
      if (tokens[index] === "--") index += 1;
      else if (tokens[index]?.startsWith("-")) {
        return {
          command: "",
          executable: "",
          index,
          args: [],
          opaqueWrapper: true,
        };
      }
      continue;
    }
    return {
      command,
      executable,
      index,
      args: tokens.slice(index + 1),
      opaqueWrapper: false,
    };
  }
}

function shellChild(invocation) {
  if (!SHELLS.has(invocation.command)) return null;
  const commandIndex = invocation.args.findIndex(
    (argument) => argument === "-c" || /^-[A-Za-z]*c[A-Za-z]*$/u.test(argument),
  );
  return commandIndex === -1
    ? null
    : (invocation.args[commandIndex + 1] ?? null);
}

function parseGitInvocation(invocation, cwd) {
  if (invocation.command !== "git") return null;
  let index = 0;
  let gitCwd = cwd;
  let definesAlias = false;
  let bypassesHooks = false;
  let isInformationQuery = false;
  let usesOpaqueConfig = false;
  let usesExplicitRepository = false;
  let usesUnknownGlobalOption = false;
  while (index < invocation.args.length) {
    const argument = invocation.args[index];
    if (argument === "--version" || argument === "--help") {
      isInformationQuery = true;
      index = invocation.args.length;
      break;
    }
    if (argument === "-C") {
      const requested = invocation.args[index + 1];
      if (!requested) break;
      if (/[*?[\]`$~]/u.test(requested)) usesExplicitRepository = true;
      else gitCwd = path.resolve(gitCwd, requested);
      index += 2;
      continue;
    }
    if (argument === "-c") {
      const config = invocation.args[index + 1] ?? "";
      if (/^alias\.[^=]+=.+/iu.test(config)) definesAlias = true;
      if (/^core\.hooksPath=/iu.test(config)) bypassesHooks = true;
      if (!definesAlias && !bypassesHooks) usesOpaqueConfig = true;
      index += 2;
      continue;
    }
    if (argument === "--config-env") {
      usesOpaqueConfig = true;
      index += 2;
      continue;
    }
    if (argument.startsWith("--config-env=")) {
      usesOpaqueConfig = true;
      index += 1;
      continue;
    }
    if (argument.startsWith("--namespace=")) {
      index += 1;
      continue;
    }
    if (argument === "--git-dir" || argument === "--work-tree") {
      usesExplicitRepository = true;
      index += 2;
      continue;
    }
    if (
      argument.startsWith("--git-dir=") ||
      argument.startsWith("--work-tree=")
    ) {
      usesExplicitRepository = true;
      index += 1;
      continue;
    }
    if (
      [
        "-p",
        "-P",
        "--paginate",
        "--no-pager",
        "--literal-pathspecs",
        "--glob-pathspecs",
        "--noglob-pathspecs",
        "--icase-pathspecs",
        "--no-optional-locks",
        "--no-advice",
        "--no-lazy-fetch",
        "--no-replace-objects",
      ].includes(argument)
    ) {
      index += 1;
      continue;
    }
    if (argument.startsWith("-")) usesUnknownGlobalOption = true;
    break;
  }
  return {
    subcommand: invocation.args[index] ?? "",
    args: invocation.args.slice(index + 1),
    cwd: gitCwd,
    definesAlias,
    bypassesHooks,
    isInformationQuery,
    usesOpaqueConfig,
    usesExplicitRepository,
    usesUnknownGlobalOption,
  };
}

function hasFlag(args, flags) {
  return args.some((argument) => flags.has(argument));
}

function hasLongFlag(args, flag) {
  return args.some(
    (argument) => argument === flag || argument.startsWith(`${flag}=`),
  );
}

function hasShortFlag(args, flag) {
  return args.some(
    (argument) =>
      argument.startsWith("-") &&
      !argument.startsWith("--") &&
      argument.slice(1).includes(flag),
  );
}

function hasAbbreviatedProtectedLongOption(args) {
  return args.some((argument) => {
    if (!argument.startsWith("--")) return false;
    const option = argument.split("=", 1)[0];
    if (option.length <= 2) return false;
    if (PROTECTED_GIT_LONG_OPTIONS.has(option)) return false;
    return Array.from(PROTECTED_GIT_LONG_OPTIONS).some((protectedOption) =>
      protectedOption.startsWith(option),
    );
  });
}

function hasAbbreviatedFetchRefmap(args) {
  return args.some((argument) => {
    const option = argument.split("=", 1)[0];
    return (
      option !== "--refmap" &&
      option.startsWith("--refm") &&
      "--refmap".startsWith(option)
    );
  });
}

function block(code) {
  return { allowed: false, code, reason: remediation[code] };
}

function pushPositionals(args) {
  const positionals = [];
  const optionsWithValues = new Set([
    "--exec",
    "--push-option",
    "--receive-pack",
    "--repo",
    "-o",
  ]);
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (optionsWithValues.has(argument)) {
      index += 1;
      continue;
    }
    if (argument.startsWith("-") || argument.includes("=")) continue;
    positionals.push(argument);
  }
  return positionals;
}

function pushTargetsMain(args, branch) {
  const positional = pushPositionals(args);
  for (const token of positional) {
    if (token === ":" || token.includes("*")) return true;
    const refspec = token.replace(/^\+/u, "");
    const destination = refspec.includes(":")
      ? refspec.slice(refspec.lastIndexOf(":") + 1)
      : refspec;
    if (destination === "main" || destination === "refs/heads/main")
      return true;
  }
  if (branch !== "main") return false;
  return (
    positional.length === 0 ||
    positional.length === 1 ||
    positional.some((token) => token === "HEAD")
  );
}

function unsafeWorktreeTarget(target) {
  if (!target || [".", "..", "/", "~"].includes(target)) return true;
  return /[*?[\]`$]/u.test(target);
}

function worktreePolicy(args) {
  const action = args.find((argument) => !argument.startsWith("-")) ?? "";
  const actionIndex = args.indexOf(action);
  const actionArgs = args.slice(actionIndex + 1);
  if (
    hasFlag(actionArgs, new Set(["--force", "-f"])) ||
    hasShortFlag(actionArgs, "f")
  ) {
    return block("GIT_WORKTREE");
  }
  if (action === "remove") {
    const target = actionArgs.find((argument) => !argument.startsWith("-"));
    if (unsafeWorktreeTarget(target)) return block("GIT_WORKTREE");
  }
  if (action === "move" || action === "prune") return block("GIT_WORKTREE");
  if (
    action === "add" &&
    (hasShortFlag(actionArgs, "B") ||
      actionArgs.some(
        (argument) => argument === "-B" || /^-B.+/u.test(argument),
      ))
  ) {
    return block("GIT_WORKTREE");
  }
  return null;
}

function destructiveNotesPolicy(args) {
  let index = 0;
  while (index < args.length) {
    const argument = args[index];
    if (argument === "--ref" || argument === "-r") {
      index += 2;
      continue;
    }
    if (argument.startsWith("--ref=") || /^-r.+/u.test(argument)) {
      index += 1;
      continue;
    }
    break;
  }
  const action = args[index] ?? "";
  const actionArgs = args.slice(index + 1);
  if (["merge", "remove", "prune"].includes(action)) return true;
  return (
    ["add", "copy"].includes(action) &&
    (hasLongFlag(actionArgs, "--force") || hasShortFlag(actionArgs, "f"))
  );
}

function hasForcedFetchRefUpdate(args) {
  const longOptionsWithValues = new Set([
    "--deepen",
    "--depth",
    "--filter",
    "--jobs",
    "--negotiation-tip",
    "--server-option",
    "--shallow-exclude",
    "--shallow-since",
    "--submodule-prefix",
    "--upload-pack",
  ]);
  const shortOptionsWithValues = new Set(["-j", "-o", "-u"]);
  const positionals = [];
  let multipleRepositories = false;
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--") {
      positionals.push(...args.slice(index + 1));
      break;
    }
    if (argument === "--multiple") {
      multipleRepositories = true;
      continue;
    }
    if (argument === "--refmap") {
      const refmap = args[index + 1] ?? "";
      if (refmap.startsWith("+")) return true;
      index += 1;
      continue;
    }
    if (argument.startsWith("--refmap=")) {
      if (argument.slice("--refmap=".length).startsWith("+")) return true;
      continue;
    }
    if (longOptionsWithValues.has(argument)) {
      index += 1;
      continue;
    }
    if (
      [...longOptionsWithValues].some((option) =>
        argument.startsWith(`${option}=`),
      )
    ) {
      continue;
    }
    if (shortOptionsWithValues.has(argument)) {
      index += 1;
      continue;
    }
    if (
      [...shortOptionsWithValues].some(
        (option) => argument.startsWith(option) && argument !== option,
      )
    ) {
      continue;
    }
    if (argument.startsWith("-")) continue;
    positionals.push(argument);
  }
  return (
    !multipleRepositories &&
    positionals.slice(1).some((argument) => argument.startsWith("+"))
  );
}

function destructiveGitPolicy(subcommand, args) {
  if (subcommand === "reset") {
    return block("GIT_DESTRUCTIVE");
  }
  if (
    subcommand === "clean" &&
    (hasLongFlag(args, "--force") || hasShortFlag(args, "f"))
  ) {
    return block("GIT_DESTRUCTIVE");
  }
  if (
    subcommand === "restore" &&
    (!args.includes("--staged") || args.includes("--worktree"))
  ) {
    return block("GIT_DESTRUCTIVE");
  }
  if (
    subcommand === "switch" &&
    (hasLongFlag(args, "--discard-changes") ||
      hasLongFlag(args, "--force") ||
      hasLongFlag(args, "--force-create") ||
      hasShortFlag(args, "f") ||
      hasShortFlag(args, "C") ||
      args.some((argument) => argument === "-C" || /^-C.+/u.test(argument)))
  ) {
    return block("GIT_DESTRUCTIVE");
  }
  if (subcommand === "checkout") return block("GIT_DESTRUCTIVE");
  if (
    (subcommand === "branch" &&
      (hasShortFlag(args, "D") ||
        hasLongFlag(args, "--delete") ||
        hasShortFlag(args, "d") ||
        hasLongFlag(args, "--force") ||
        hasShortFlag(args, "f") ||
        hasLongFlag(args, "--move") ||
        hasShortFlag(args, "m") ||
        hasShortFlag(args, "C") ||
        hasShortFlag(args, "M"))) ||
    (subcommand === "stash" && ["pop", "drop", "clear"].includes(args[0])) ||
    (subcommand === "remote" &&
      (["remove", "rm", "prune"].includes(
        args.find((argument) => !argument.startsWith("-")),
      ) ||
        (args.find((argument) => !argument.startsWith("-")) === "update" &&
          (hasLongFlag(args, "--prune") || hasShortFlag(args, "p"))))) ||
    (subcommand === "reflog" &&
      ["delete", "drop", "expire"].includes(args[0])) ||
    (subcommand === "tag" &&
      (hasLongFlag(args, "--delete") ||
        hasShortFlag(args, "d") ||
        hasLongFlag(args, "--force") ||
        hasShortFlag(args, "f"))) ||
    (subcommand === "notes" && destructiveNotesPolicy(args)) ||
    (subcommand === "replace" &&
      (hasLongFlag(args, "--delete") ||
        hasShortFlag(args, "d") ||
        hasLongFlag(args, "--force") ||
        hasShortFlag(args, "f"))) ||
    (subcommand === "symbolic-ref" &&
      (hasLongFlag(args, "--delete") ||
        hasShortFlag(args, "d") ||
        args.filter((argument) => !argument.startsWith("-")).length >= 2)) ||
    (subcommand === "fetch" &&
      (hasLongFlag(args, "--prune") ||
        hasLongFlag(args, "--prune-tags") ||
        hasLongFlag(args, "--force") ||
        hasLongFlag(args, "--stdin") ||
        hasShortFlag(args, "p") ||
        hasShortFlag(args, "P") ||
        hasShortFlag(args, "f") ||
        hasForcedFetchRefUpdate(args))) ||
    (subcommand === "commit" && hasLongFlag(args, "--amend")) ||
    (subcommand === "rebase" && !hasLongFlag(args, "--abort")) ||
    ["gc", "prune", "rm", "update-ref"].includes(subcommand)
  ) {
    return block("GIT_DESTRUCTIVE");
  }
  return null;
}

function mutatesGitConfig(args) {
  if (
    hasFlag(
      args,
      new Set([
        "--add",
        "--edit",
        "-e",
        "--remove-section",
        "--rename-section",
        "--replace-all",
        "--unset",
        "--unset-all",
      ]),
    )
  ) {
    return true;
  }
  const positional = args.filter((argument) => !argument.startsWith("-"));
  const hasExplicitReadMode = args.some((argument) =>
    [
      "--get",
      "--get-all",
      "--get-regexp",
      "--get-urlmatch",
      "--list",
      "-l",
    ].includes(argument),
  );
  return !hasExplicitReadMode && positional.length >= 2;
}

function sensitiveExpansion(command) {
  const expansions = command.matchAll(
    /\$(?:\{)?([A-Za-z_][A-Za-z0-9_]*)(?:\})?/gu,
  );
  return Array.from(expansions, (match) => match[1]).some((name) =>
    /TOKEN|SECRET|PASSWORD|DATABASE_URL|PRIVATE_KEY|API_KEY|ACCESS_KEY|CREDENTIAL|AUTH/iu.test(
      name,
    ),
  );
}

function environmentDump(command) {
  if (
    /(?:process\.env|os\.environ|\/proc\/(?:self|\d+)\/environ)/iu.test(
      command,
    ) ||
    sensitiveExpansion(command)
  ) {
    return true;
  }
  return splitSegments(tokenizeShell(command)).some((segment) => {
    const invocation = unwrapCommand(segment);
    const nestedShellCommand = shellChild(invocation);
    if (nestedShellCommand && environmentDump(nestedShellCommand)) return true;
    if (invocation.command === "printenv") return true;
    if (
      invocation.command === "" &&
      segment.some((token) => basename(token) === "env")
    ) {
      return true;
    }
    if (invocation.command === "set") return invocation.args.length === 0;
    if (
      (invocation.command === "export" || invocation.command === "declare") &&
      (invocation.args.length === 0 || invocation.args.includes("-p"))
    ) {
      return true;
    }
    return invocation.command === "compgen" && invocation.args.includes("-e");
  });
}

function hasActiveShellExpansion(command) {
  let quote = null;
  let atWordStart = true;
  for (let index = 0; index < command.length; index += 1) {
    const character = command[index];
    if (quote === "'") {
      if (character === "'") quote = null;
      continue;
    }
    if (character === "\\") {
      index += 1;
      atWordStart = false;
      continue;
    }
    if (quote === '"') {
      if (character === '"') quote = null;
      else if (character === "$" || character === "`") return true;
      continue;
    }
    if (character === "'" || character === '"') {
      quote = character;
      continue;
    }
    if (
      character === "$" ||
      character === "`" ||
      "*?[{".includes(character) ||
      ((character === "<" || character === ">") &&
        command[index + 1] === "(") ||
      (character === "~" && atWordStart)
    ) {
      return true;
    }
    atWordStart = /\s|[;|&()]/u.test(character);
  }
  return false;
}

function hasCommandSubstitution(command) {
  let quote = null;
  for (let index = 0; index < command.length; index += 1) {
    const character = command[index];
    if (quote === "'") {
      if (character === "'") quote = null;
      continue;
    }
    if (character === "\\") {
      index += 1;
      continue;
    }
    if (quote === '"') {
      if (character === '"') quote = null;
      else if (
        character === "`" ||
        (character === "$" && command[index + 1] === "(")
      ) {
        return true;
      }
      continue;
    }
    if (character === "'" || character === '"') {
      quote = character;
      continue;
    }
    if (
      character === "`" ||
      (character === "$" && command[index + 1] === "(")
    ) {
      return true;
    }
  }
  return false;
}

function parseBwsRun(args) {
  if (args[0] !== "run") return null;
  const separator = args.indexOf("--");
  if (separator === -1 || separator === args.length - 1) return null;
  const runOptions = args.slice(1, separator);
  const hasReviewedOptions =
    runOptions.length === 0 ||
    (runOptions.length === 2 &&
      runOptions[0] === "--shell" &&
      runOptions[1] === "/bin/bash");
  if (!hasReviewedOptions) return null;
  return { child: args.slice(separator + 1).join(" ") };
}

function bwsChildAllowed(child) {
  const segments = splitSegments(tokenizeShell(child));
  if (segments.length !== 1) return false;
  const invocation = unwrapCommand(segments[0]);
  if (
    invocation.opaqueWrapper ||
    invocation.index !== 0 ||
    invocation.executable !== invocation.command
  ) {
    return false;
  }
  if (BWS_ALLOWED_COMMANDS.has(invocation.command)) return true;
  if (invocation.command !== "pnpm") return false;
  const [first, second, ...rest] = invocation.args;
  const script = first === "run" ? second : first;
  const scriptArgs = first === "run" ? rest : invocation.args.slice(1);
  if (
    script === "attribution:products:import-csv" ||
    script === "attribution:products:import-csv:prod"
  ) {
    return boundedAttributionProductsCsvImportArgs(scriptArgs);
  }
  if (script === "sentry:read") {
    return boundedSentryReadArgs(scriptArgs);
  }
  return scriptArgs.length === 0 && BWS_ALLOWED_PNPM_SCRIPTS.has(script);
}

function boundedSentryReadArgs(args) {
  const [command, ...commandArgs] = args;
  if (command === "issue" || command === "event") {
    if (commandArgs.length !== 1) return false;
    const [issueId] = commandArgs;
    return (
      issueId.length <= 128 &&
      (/^\d+$/u.test(issueId) || /^[A-Za-z][A-Za-z0-9_-]*$/u.test(issueId))
    );
  }
  if (command !== "issues") return false;

  const seenOptions = new Set();
  for (const argument of commandArgs) {
    const match = argument.match(/^--(query|period|limit)=(.*)$/u);
    if (match === null) return false;
    const [, option, value] = match;
    if (seenOptions.has(option)) return false;
    seenOptions.add(option);
    if (option === "query" && (value.length === 0 || value.length > 512)) {
      return false;
    }
    if (option === "period" && !/^\d{1,4}[hdwm]$/u.test(value)) {
      return false;
    }
    if (option === "limit") {
      const limit = Number(value);
      if (!/^\d{1,3}$/u.test(value) || limit < 1 || limit > 100) return false;
    }
  }
  return true;
}

function boundedAttributionProductsCsvImportArgs(args) {
  if (args.length !== 10) return false;
  const expectedFlags = new Set([
    "--file",
    "--advertiser-name",
    "--campaign-id",
    "--since",
    "--until",
  ]);
  const values = new Map();
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index];
    const value = args[index + 1];
    if (
      !expectedFlags.has(flag) ||
      values.has(flag) ||
      !value ||
      value.startsWith("--")
    ) {
      return false;
    }
    values.set(flag, value);
  }
  const since = values.get("--since");
  const until = values.get("--until");
  return (
    /^\d{4}-\d{2}-\d{2}$/u.test(since) &&
    /^\d{4}-\d{2}-\d{2}$/u.test(until) &&
    since <= until
  );
}

function bwsPolicy(invocation, cwd, resolveBranch, resolveAlias) {
  if (invocation.command !== "bws") return null;
  const subcommand =
    invocation.args.find((argument) => !argument.startsWith("-")) ?? "";
  if (
    ["help", "version"].includes(subcommand) ||
    invocation.args.includes("--version")
  ) {
    return null;
  }
  if (subcommand !== "run") return block("BWS_DIRECT");
  const parsedRun = parseBwsRun(invocation.args);
  if (!parsedRun) return block("BWS_UNBOUNDED_CHILD");
  const { child } = parsedRun;
  if (environmentDump(child)) return block("BWS_ENV_DUMP");
  if (hasActiveShellExpansion(child)) return block("BWS_UNBOUNDED_CHILD");
  if (!bwsChildAllowed(child)) return block("BWS_UNBOUNDED_CHILD");
  return evaluateCommand(child, { cwd, resolveBranch, resolveAlias });
}

function referencesBwsEnvironmentPath(token) {
  const normalized = path.posix.normalize(token);
  if (normalized.includes(".config/bws/")) return true;
  const hasDynamicPath = /[*?[\]{}$`]/u.test(normalized);
  return (
    hasDynamicPath &&
    (normalized.includes(".config/") || /BWS/iu.test(normalized))
  );
}

function bwsEnvironmentFilePolicy(command) {
  const segments = splitSegments(tokenizeShell(command));
  const hasDynamicFileAccess = segments.some((segment) => {
    const invocation = unwrapCommand(segment);
    return (
      FILE_ACCESS_COMMANDS.has(invocation.command) &&
      invocation.args.some((argument) => /[$`]/u.test(argument))
    );
  });
  if (hasDynamicFileAccess) return block("BWS_ENV_FILE");

  const mentionsBootstrap = segments.some((segment) =>
    segment.some(referencesBwsEnvironmentPath),
  );
  if (!mentionsBootstrap) return null;

  const sourceIndices = [];
  const unsafeAccess = segments.some((segment, index) => {
    const invocation = unwrapCommand(segment);
    const mentionsFile = segment.some(referencesBwsEnvironmentPath);
    const isExactSource =
      mentionsFile &&
      (invocation.command === "." || invocation.command === "source") &&
      invocation.args.length === 1 &&
      path.posix
        .normalize(invocation.args[0])
        .endsWith(".config/bws/project.env");
    if (isExactSource) sourceIndices.push(index);
    return mentionsFile && !isExactSource;
  });
  if (unsafeAccess || environmentDump(command)) return block("BWS_ENV_FILE");

  const bwsIndices = [];
  const hasOnlyBoundedSegments = segments.every((segment, index) => {
    const invocation = unwrapCommand(segment);
    if (sourceIndices.includes(index)) return true;
    if (
      invocation.command === "set" &&
      invocation.args.length === 1 &&
      ["-a", "+a"].includes(invocation.args[0])
    ) {
      return true;
    }
    if (invocation.command === "bws") {
      bwsIndices.push(index);
      return true;
    }
    return false;
  });
  const hasBoundedBwsSequence =
    hasOnlyBoundedSegments &&
    sourceIndices.length === 1 &&
    bwsIndices.length === 1 &&
    sourceIndices[0] < bwsIndices[0];
  if (!hasBoundedBwsSequence) return block("BWS_ENV_FILE");
  return null;
}

function switchTarget(args) {
  let afterSeparator = false;
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--") {
      afterSeparator = true;
      continue;
    }
    if (!afterSeparator) {
      if (["-c", "--create", "--orphan"].includes(argument)) {
        return args[index + 1] ?? "";
      }
      if (/^-c.+/u.test(argument)) return argument.slice(2);
      for (const option of ["--create=", "--orphan="]) {
        if (argument.startsWith(option)) return argument.slice(option.length);
      }
      if (argument.startsWith("-")) continue;
    }
    return argument;
  }
  return "";
}

export function evaluateCommand(
  command,
  {
    cwd = process.cwd(),
    resolveBranch = () => "",
    resolveAlias = () => false,
  } = {},
) {
  if (hasUnquotedRedirection(command)) return block("OPAQUE_SHELL");
  if (hasCommandSubstitution(command)) return block("OPAQUE_SHELL");
  const envFileFinding = bwsEnvironmentFilePolicy(command);
  if (envFileFinding) return envFileFinding;

  const virtualBranches = new Map();
  let currentCwd = cwd;
  let unresolvedCwd = false;
  for (const segment of splitSegments(tokenizeShell(command))) {
    const invocation = unwrapCommand(segment);
    if (invocation.opaqueWrapper) return block("OPAQUE_SHELL");
    if (OPAQUE_SHELL_COMMANDS.has(invocation.command)) {
      return block("OPAQUE_SHELL");
    }
    const hasRepositoryEnvironmentOverride = segment.some((token) =>
      /^GIT_(?:DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|CONFIG(?:_[A-Z0-9_]+)?)=/u.test(
        token,
      ),
    );
    if (hasRepositoryEnvironmentOverride) return block("GIT_REPOSITORY");
    if (invocation.command === "cd") {
      const target = invocation.args.find(
        (argument) => !argument.startsWith("-"),
      );
      unresolvedCwd = !target || /[*?[\]`$~]/u.test(target);
      if (target && !unresolvedCwd) {
        currentCwd = path.resolve(currentCwd, target);
      }
      continue;
    }
    if (invocation.command === "eval") return block("OPAQUE_SHELL");
    if (hasActiveShellExpansion(invocation.command)) {
      return block("OPAQUE_SHELL");
    }
    if (
      (invocation.command === "." || invocation.command === "source") &&
      !invocation.args.some((argument) =>
        argument.endsWith(".config/bws/project.env"),
      )
    ) {
      return block("OPAQUE_SHELL");
    }
    const nestedShellCommand = shellChild(invocation);
    if (SHELLS.has(invocation.command) && !nestedShellCommand) {
      return block("OPAQUE_SHELL");
    }
    if (nestedShellCommand) {
      const nestedFinding = evaluateCommand(nestedShellCommand, {
        cwd: currentCwd,
        resolveBranch,
        resolveAlias,
      });
      if (!nestedFinding.allowed) return nestedFinding;
    }

    const bwsFinding = bwsPolicy(
      invocation,
      currentCwd,
      resolveBranch,
      resolveAlias,
    );
    if (bwsFinding && !bwsFinding.allowed) return bwsFinding;

    const git = parseGitInvocation(invocation, currentCwd);
    if (!git) continue;
    if (git.isInformationQuery) continue;
    const dynamicGitOperand =
      hasActiveShellExpansion(git.subcommand) ||
      (SAFETY_GOVERNED_GIT_COMMANDS.has(git.subcommand) &&
        git.args.some(hasActiveShellExpansion));
    if (dynamicGitOperand) return block("GIT_REPOSITORY");
    if (unresolvedCwd) return block("GIT_REPOSITORY");
    const branch = virtualBranches.get(git.cwd) ?? resolveBranch(git.cwd) ?? "";
    if (
      !branch &&
      MAIN_COMMIT_COMMANDS.has(git.subcommand) &&
      !git.args.includes("--abort")
    ) {
      return block("GIT_REPOSITORY");
    }
    if (
      (SAFETY_GOVERNED_GIT_COMMANDS.has(git.subcommand) &&
        hasAbbreviatedProtectedLongOption(git.args)) ||
      (git.subcommand === "fetch" && hasAbbreviatedFetchRefmap(git.args))
    ) {
      return block("GIT_REPOSITORY");
    }
    const bypassFlags =
      git.subcommand === "commit"
        ? new Set(["--no-verify", "-n"])
        : git.subcommand === "push"
          ? new Set(["--no-verify"])
          : new Set();
    if (
      git.bypassesHooks ||
      hasFlag(git.args, bypassFlags) ||
      (git.subcommand === "commit" && hasShortFlag(git.args, "n"))
    ) {
      return block("GIT_BYPASS");
    }
    if (
      git.usesExplicitRepository ||
      git.usesOpaqueConfig ||
      git.usesUnknownGlobalOption
    ) {
      return block("GIT_REPOSITORY");
    }
    if (git.definesAlias || resolveAlias(git.cwd, git.subcommand)) {
      return block("GIT_ALIAS");
    }

    const destructiveFinding = destructiveGitPolicy(git.subcommand, git.args);
    if (destructiveFinding) return destructiveFinding;
    if (git.subcommand === "config" && mutatesGitConfig(git.args)) {
      return block("GIT_REPOSITORY");
    }
    if (git.subcommand === "worktree") {
      const worktreeFinding = worktreePolicy(git.args);
      if (worktreeFinding) return worktreeFinding;
    }
    if (
      branch === "main" &&
      MAIN_COMMIT_COMMANDS.has(git.subcommand) &&
      !git.args.includes("--abort")
    ) {
      return block("GIT_COMMIT_MAIN");
    }
    if (git.subcommand === "push") {
      if (
        hasLongFlag(git.args, "--force") ||
        hasLongFlag(git.args, "--force-with-lease") ||
        hasLongFlag(git.args, "--force-if-includes") ||
        hasLongFlag(git.args, "--mirror") ||
        hasShortFlag(git.args, "f") ||
        git.args.some((argument) => argument.startsWith("+"))
      ) {
        return block("GIT_FORCE_PUSH");
      }
      if (
        hasLongFlag(git.args, "--delete") ||
        hasShortFlag(git.args, "d") ||
        git.args.some((argument) => argument.startsWith(":"))
      ) {
        return block("GIT_DESTRUCTIVE");
      }
      if (hasLongFlag(git.args, "--prune")) return block("GIT_DESTRUCTIVE");
      if (
        hasLongFlag(git.args, "--all") ||
        hasLongFlag(git.args, "--branches")
      ) {
        return block("GIT_PUSH_MAIN");
      }
      if (pushPositionals(git.args).length < 2) return block("GIT_PUSH_MAIN");
      if (pushTargetsMain(git.args, branch)) return block("GIT_PUSH_MAIN");
    }
    if (git.subcommand === "send-pack") {
      if (
        hasLongFlag(git.args, "--force") ||
        hasShortFlag(git.args, "f") ||
        git.args.some((argument) => argument.startsWith("+"))
      ) {
        return block("GIT_FORCE_PUSH");
      }
      return block("GIT_PUSH_MAIN");
    }
    if (git.subcommand === "switch") {
      if (git.args.includes("-")) return block("GIT_REPOSITORY");
      const nextBranch = switchTarget(git.args);
      if (nextBranch) {
        virtualBranches.set(git.cwd, nextBranch);
      }
    }
  }
  return { allowed: true, code: null, reason: null };
}

export function invalidEventFinding() {
  return block("INVALID_EVENT");
}
