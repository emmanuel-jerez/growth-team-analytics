// PreToolUse guard for Bash tool calls. Prevents Bitwarden Secrets Manager
// output from reaching the agent transcript, where injected secret values
// would be stored in plain text:
//   - `bws run` prints `export NAME='value'` lines for every injected secret
//     in some invocation shapes (it also pre-expands $VARS in its command
//     argument, which is how this leak was hit in practice)
//   - `bws secret get/list` prints secret values by design
// Any such invocation must redirect stdout to a file; piping into a filter
// (grep etc.) is blocked because a wrong filter is exactly the failure mode
// that leaked. stderr-only redirects (`2>&1`, `2>file`, `>&2`) do not count:
// the Bash tool captures stderr into the transcript too. Command
// substitution around bws is blocked outright — `$(bws ...)` output lands in
// the transcript through whatever consumes it. Exit code 2 blocks the tool
// call and feeds stderr to Claude.
//
// This is a deterministic backstop, not a security boundary: token-level
// matching can be evaded with exotic quoting, and it may over-block shell
// text that merely mentions bws (heredocs, echoed payloads — put those in
// files). Over-blocking is the accepted failure direction (same philosophy
// as git-guard.mjs).
import console from "node:console";
import process from "node:process";

let raw = "";
process.stdin.setEncoding("utf8");
for await (const chunk of process.stdin) {
  raw += chunk;
}

let input;
try {
  input = JSON.parse(raw);
} catch {
  process.exit(0);
}

if (input.tool_name !== "Bash") {
  process.exit(0);
}
const command = input.tool_input?.command;
if (typeof command !== "string") {
  process.exit(0);
}

function block(message) {
  console.error(message);
  process.exit(2);
}

const SAFE_PATTERN =
  "Run it as: bws run -- /path/to/wrapper-script > /path/to/logfile 2>&1 " +
  "— then read the logfile with a secret-filtering grep. Never pipe or " +
  "substitute bws output, and never let it print to the transcript.";

// Subcommands whose stdout can contain secret values.
const guardedSubcommands = new Set(["run", "secret"]);

// Commands that dump a whole file to stdout; chained with a bws invocation
// they defeat the redirect requirement one step later.
const WHOLE_FILE_READERS = new Set(["cat", "head", "tail", "less", "more"]);

// Redirect tokens that only touch stderr; these do NOT satisfy the
// stdout-to-file requirement (the Bash tool captures stderr as well).
function isStderrOnlyRedirect(token) {
  return /^2>/.test(token) || token === ">&2" || token === "1>&2";
}

function isStdoutRedirectOperator(token) {
  return (
    token === ">" ||
    token === ">>" ||
    token === "1>" ||
    token === "1>>" ||
    token === "&>" ||
    token === "&>>"
  );
}

// Quoted text can never be a live redirect (`bash -c 'x > /tmp/log'`
// redirects the child shell, not bws stdout), so quoted spans are masked
// with a placeholder before the redirect/pipe scan. A quoted redirect
// TARGET (`> "$S/out.log"`) still satisfies the check because the mask
// itself is a valid file-target token.
// Inside double quotes bash treats `\"` as an escaped literal, so the
// closing-quote search must skip backslash pairs — otherwise a JSON body
// like `-d "{\"a\": \"b > c\"}"` ends the mask early and its tail is
// scanned as live shell text. Inside single quotes backslash is literal.
function findClosingQuote(text, start, quote) {
  let i = start;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\\" && quote === '"') {
      i += 2;
      continue;
    }
    if (ch === quote) return i;
    i += 1;
  }
  return -1;
}

// Single left-to-right pass so mixed quote types cannot interleave: an
// apostrophe inside a double-quoted argument must not pair with the opening
// quote of a later single-quoted argument (two sequential regexes had
// exactly that bug, exposing fake redirects and hiding real pipes).
function maskQuotedSpans(text) {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "'" || ch === '"') {
      const close = findClosingQuote(text, i + 1, ch);
      if (close === -1) {
        out += text.slice(i);
        break;
      }
      out += "__QUOTED__";
      i = close + 1;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

// A plausible file target: not another descriptor (`&1`), not process
// substitution (`>(tee ...)`), and not purely numeric — `... 2 > 1` must
// not read as a redirect.
function isFileTarget(target) {
  if (typeof target !== "string") return false;
  const stripped = target.replace(/^["']+|["')]+$/g, "");
  return (
    stripped !== "" &&
    !stripped.startsWith("&") &&
    !stripped.startsWith(">") &&
    !stripped.startsWith("(") &&
    /[^0-9]/.test(stripped)
  );
}

function hasStdoutFileRedirect(tokens) {
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (isStderrOnlyRedirect(token)) {
      continue;
    }
    if (isStdoutRedirectOperator(token)) {
      if (isFileTarget(tokens[i + 1])) return true;
      continue;
    }
    const attached = token.match(/^(?:1?>>?|&>>?)(.+)$/);
    if (attached !== null && isFileTarget(attached[1])) {
      return true;
    }
  }
  return false;
}

// Backslash-newline continuations are one logical line to the shell;
// collapse them before any scan so a line-continued invocation cannot split
// the bws token away from its subcommand.
const logicalCommand = command.replace(/\\\r?\n/g, " ");

// Command and process substitution ship bws output into the transcript
// through whatever consumes it (`echo $(bws secret get X)`,
// `cat <(bws secret get X)`). Checked on the RAW command so quoting cannot
// hide it ("$(bws ...)" still executes inside double quotes). Substring
// check, over-block ok.
if (/(?:\$\(|<\(|>\(|`)\s*bws\b/.test(logicalCommand)) {
  block(
    `Blocked by .claude/hooks/bws-guard.mjs: never use command or process substitution around bws — the substituted secret value ends up in the transcript. ${SAFE_PATTERN}`,
  );
}

// A quoted bws invocation handed to an interpreter (`bash -c "bws run ..."`,
// `eval 'bws secret get X'`) executes for real but would be hidden by the
// quote mask below. Quote-aware scan of the raw logical command: for each
// quoted span containing a guarded bws invocation, block when the unquoted
// prefix of the same segment names an interpreter/launcher. Quoted MENTIONS
// after non-launcher commands (`echo 'bws run ...'`) stay allowed.
// Over-block ok: this also blocks `bash -c 'bws run ... > file'`, whose
// safe form is the wrapper script anyway.
const LAUNCHER_TOKEN =
  /\b(?:bash|sh|zsh|dash|ksh|fish|eval|exec|xargs|env|sudo|doas|nohup|timeout|setsid|watch|node|tsx|deno|bun|python3?|perl|ruby)\b/;
const GUARDED_INVOCATION = /\bbws\b[\s\S]*\b(?:run|secret)\b/;

function hasInterpreterWrappedBws(text) {
  let i = 0;
  let segmentStart = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === ";" || ch === "&" || ch === "|" || ch === "\n") {
      segmentStart = i + 1;
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const close = findClosingQuote(text, i + 1, ch);
      const spanEnd = close === -1 ? text.length : close;
      const span = text.slice(i + 1, spanEnd);
      if (
        GUARDED_INVOCATION.test(span) &&
        LAUNCHER_TOKEN.test(text.slice(segmentStart, i))
      ) {
        return true;
      }
      i = spanEnd + 1;
      continue;
    }
    i += 1;
  }
  return false;
}

if (hasInterpreterWrappedBws(logicalCommand)) {
  block(
    `Blocked by .claude/hooks/bws-guard.mjs: never execute bws through a quoted interpreter command (bash -c, eval, xargs, ...) — the guard cannot see inside the quotes, and bws output would reach the transcript. Put the inner script in a wrapper file instead. ${SAFE_PATTERN}`,
  );
}

// Mask quotes BEFORE splitting so a separator inside a quoted argument
// (`bws run --shell /bin/bash -- 'a; b' > log 2>&1`) cannot split the bws
// invocation away from its redirect. Then split on command separators —
// including a lone `&` (background), which otherwise leaves bws sharing a
// segment with a later command whose redirect would wrongly satisfy the
// check. The lookarounds keep `2>&1`, `&>`, and `>&2` intact (`&&` is
// consumed by the first alternative). Single pipes intentionally do NOT
// split: a pipe downstream of bws is itself the leak vector and must stay
// inside the inspected segment.
const segments = maskQuotedSpans(logicalCommand).split(
  /&&|\|\||;|\n|(?<![>&])&(?![&>])/,
);

let sawGuardedBws = false;
let sawWholeFileReader = false;

for (const segment of segments) {
  const tokens = segment
    .trim()
    .split(/\s+/)
    .map((token) => token.replace(/^[({]+|[)}]+$/g, ""));

  const firstToken = tokens[0] ?? "";
  if (WHOLE_FILE_READERS.has(firstToken)) {
    sawWholeFileReader = true;
  }

  const bwsIndex = tokens.findIndex(
    (token) => token === "bws" || token.endsWith("/bws"),
  );
  if (bwsIndex === -1) {
    continue;
  }
  // Guard when ANY later token names a guarded subcommand, so documented
  // global flags before the subcommand (`bws -o json secret list`,
  // `bws --access-token X run ...`) cannot defeat detection. Over-block ok.
  const afterTokens = tokens.slice(bwsIndex + 1);
  const subcommand = afterTokens.find((token) => guardedSubcommands.has(token));
  if (subcommand === undefined) {
    continue;
  }

  // The segment is already quote-masked, so a `>` or `|` that lived inside
  // a quoted argument can neither satisfy the redirect requirement nor
  // trigger the pipe block.
  const afterBws = segment.slice(segment.indexOf("bws"));
  const scanTokens = afterBws.trim().split(/\s+/);
  if (afterBws.includes("|")) {
    block(
      `Blocked by .claude/hooks/bws-guard.mjs: never pipe \`bws ${subcommand}\` output — a wrong filter dumps injected secrets into the transcript. ${SAFE_PATTERN}`,
    );
  }
  if (!hasStdoutFileRedirect(scanTokens)) {
    block(
      `Blocked by .claude/hooks/bws-guard.mjs: \`bws ${subcommand}\` stdout must be redirected to a file (stderr-only redirects like 2>&1 alone do not count), never printed to the transcript. ${SAFE_PATTERN}`,
    );
  }
  sawGuardedBws = true;
}

// "Redirect, then cat the log" in the same call dumps the whole log —
// secrets included — into the transcript anyway. Filtered readback (grep)
// stays allowed, matching the docs. Over-block ok: any whole-file reader
// chained with a bws invocation is blocked, whatever file it reads.
if (sawGuardedBws && sawWholeFileReader) {
  block(
    `Blocked by .claude/hooks/bws-guard.mjs: never read a file back with cat/head/tail in the same command as a bws invocation — the whole logfile, secrets included, would land in the transcript. Read the logfile in a separate step with a secret-filtering grep. ${SAFE_PATTERN}`,
  );
}

process.exit(0);
