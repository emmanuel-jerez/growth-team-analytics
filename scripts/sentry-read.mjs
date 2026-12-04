// Read-only Sentry Web API client for local debugging.
//
// Prints issue lists, issue detail, and the latest event's stacktrace for the
// `beautyco/growth-analytics` project. Contains no secrets: the token is read
// from `SENTRY_READ_TOKEN`, which lives in Bitwarden Secrets Manager and is
// injected at runtime by `bws run --`.
//
// Claude Code agents must not let `bws run` write to the transcript (see
// `.claude/hooks/bws-guard.mjs`). Run it as:
//   bws run -- node scripts/sentry-read.mjs issues > /path/to/log 2>&1
// then read the log back with a secret-filtering grep.
import { argv, env, exit, stderr, stdout } from "node:process";
import { fileURLToPath } from "node:url";

const SENTRY_ORG = "beautyco";
const SENTRY_PROJECT = "growth-analytics";
// Sentry is region-partitioned: org-scoped endpoints must be called on the
// org's own region host, not the bare sentry.io domain. Override if the org
// is ever migrated off the US region.
const DEFAULT_API_HOST = "https://us.sentry.io";
const DEFAULT_QUERY = "is:unresolved";
const DEFAULT_PERIOD = "24h";
const DEFAULT_LIMIT = 25;
const MAX_FRAMES = 12;

const USAGE = `Usage: node scripts/sentry-read.mjs <command> [options]

Commands:
  issues                 List project issues (default: unresolved, last 24h)
  issue <id>             Show one issue by numeric id or short id
  event <id>             Show the latest event for an issue, with stacktrace

Options:
  --query=<search>       Sentry search query (default: "${DEFAULT_QUERY}")
  --period=<window>      Only issues last seen within this window, e.g. 1h,
                         24h, 7d, 2w (default: "${DEFAULT_PERIOD}")
  --limit=<n>            Max issues to list (default: ${DEFAULT_LIMIT})
  --json                 Emit raw JSON instead of the formatted summary

Environment:
  SENTRY_READ_TOKEN      Required. Internal integration token with event:read
                         and project:read (organization auth tokens cannot
                         carry those scopes).
  SENTRY_API_HOST        Optional API host (default: ${DEFAULT_API_HOST}).
`;

function fail(message) {
  stderr.write(`${message}\n`);
  exit(1);
}

export function isPeriod(value) {
  return /^\d+[hdwm]$/.test(value);
}

// Short ids are the human-facing codes Sentry prints (GROWTH-ANALYTICS-F);
// numeric ids are what the issue endpoints accept.
export function isShortId(value) {
  return /^[A-Za-z][A-Za-z0-9_-]*$/.test(value);
}

export function parseArguments(rawArguments) {
  const positional = [];
  const options = { json: false };

  for (const argument of rawArguments) {
    if (!argument.startsWith("--")) {
      positional.push(argument);
      continue;
    }
    if (argument === "--json") {
      options.json = true;
      continue;
    }
    const match = argument.match(/^--([a-z]+)=(.*)$/);
    if (match === null) {
      fail(`Unknown option "${argument}".\n\n${USAGE}`);
    }
    options[match[1]] = match[2];
  }

  return { command: positional[0], target: positional[1], options };
}

function readToken() {
  const token = env["SENTRY_READ_TOKEN"];
  if (token === undefined || token.trim() === "") {
    fail(
      "SENTRY_READ_TOKEN is not set. Run this through `bws run --` so the " +
        "token is injected from Bitwarden Secrets Manager.",
    );
  }
  return token;
}

async function requestSentry(path, token) {
  const host = env["SENTRY_API_HOST"] ?? DEFAULT_API_HOST;
  const url = `${host}/api/0${path}`;
  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    },
  });

  if (!response.ok) {
    // The body can echo request context, so surface status only. A 403 here
    // usually means the token is an organization auth token: those carry a
    // fixed CI/sourcemap scope set that cannot include event:read. Use an
    // internal integration token instead (see docs/secrets.md).
    fail(
      `Sentry API ${response.status} ${response.statusText} for ${path}. ` +
        "Check that SENTRY_READ_TOKEN has event:read and project:read scopes " +
        "and that SENTRY_API_HOST matches the org's region.",
    );
  }

  return response.json();
}

// The issue endpoints take numeric ids only — passing a short id 404s. Sentry
// exposes a separate org-level lookup that maps one to the other, so accept
// both forms and resolve when needed.
async function resolveIssueId(target, token) {
  if (!isShortId(target)) {
    return target;
  }
  const lookup = await requestSentry(
    `/organizations/${SENTRY_ORG}/shortids/${encodeURIComponent(target)}/`,
    token,
  );
  const groupId = lookup.groupId ?? lookup.group?.id;
  if (typeof groupId !== "string") {
    fail(`Could not resolve short id "${target}" to an issue.`);
  }
  return groupId;
}

export function formatIssueLine(issue) {
  const shortId = issue.shortId ?? issue.id;
  const level = issue.level ?? "unknown";
  const events = issue.count ?? "?";
  const users = issue.userCount ?? "?";
  return [
    `ISSUE ${shortId} [${level}] ${issue.title ?? "(untitled)"}`,
    `  id: ${issue.id}  events: ${events}  users: ${users}`,
    `  culprit: ${issue.culprit ?? "(none)"}`,
    `  lastSeen: ${issue.lastSeen ?? "(unknown)"}  firstSeen: ${issue.firstSeen ?? "(unknown)"}`,
    `  link: ${issue.permalink ?? "(none)"}`,
  ].join("\n");
}

export function collectStacktraceFrames(event) {
  const entries = Array.isArray(event.entries) ? event.entries : [];
  const exceptionEntry = entries.find((entry) => entry.type === "exception");
  const values = exceptionEntry?.data?.values;
  if (!Array.isArray(values) || values.length === 0) {
    return [];
  }

  // Sentry orders chained exceptions oldest-cause-first; the last value is
  // the one that surfaced.
  const primary = values[values.length - 1];
  const frames = primary?.stacktrace?.frames;
  if (!Array.isArray(frames)) {
    return [];
  }

  // Frames arrive caller-first; the crash site is the last frame, so show the
  // tail and label it innermost-last.
  return frames.slice(-MAX_FRAMES).map((frame) => {
    const location = `${frame.filename ?? frame.module ?? "?"}:${frame.lineNo ?? "?"}`;
    const marker = frame.inApp === true ? "*" : " ";
    return `  ${marker} ${frame.function ?? "(anonymous)"} at ${location}`;
  });
}

function formatEvent(event) {
  const lines = [
    `EVENT ${event.id ?? "(unknown)"}`,
    `  message: ${event.title ?? event.message ?? "(none)"}`,
    `  dateCreated: ${event.dateCreated ?? "(unknown)"}`,
  ];

  const tags = Array.isArray(event.tags) ? event.tags : [];
  for (const tag of tags) {
    if (["environment", "release", "url", "transaction"].includes(tag.key)) {
      lines.push(`  ${tag.key}: ${tag.value}`);
    }
  }

  const frames = collectStacktraceFrames(event);
  if (frames.length > 0) {
    lines.push(`  stacktrace (innermost last, * = in-app):`);
    lines.push(...frames);
  } else {
    lines.push("  stacktrace: (none on this event)");
  }

  return lines.join("\n");
}

async function runIssues(options, token) {
  const baseQuery = options.query ?? DEFAULT_QUERY;
  const period = options.period ?? DEFAULT_PERIOD;
  const limit = options.limit ?? String(DEFAULT_LIMIT);

  if (!isPeriod(period)) {
    fail(`Invalid --period "${period}". Use a form like 1h, 24h, 7d, 2w.`);
  }

  // The window goes in the search query, not statsPeriod: that parameter only
  // accepts "", "24h", and "14d" (anything else is a 400), and it merely sizes
  // the sparkline series, which this script never renders. `statsPeriod=`
  // disables that series outright.
  const query = `${baseQuery} lastSeen:-${period}`;
  const search = new URLSearchParams({
    query,
    statsPeriod: "",
    limit,
  });
  const issues = await requestSentry(
    `/projects/${SENTRY_ORG}/${SENTRY_PROJECT}/issues/?${search.toString()}`,
    token,
  );

  if (options.json) {
    stdout.write(`${JSON.stringify(issues, null, 2)}\n`);
    return;
  }

  if (!Array.isArray(issues) || issues.length === 0) {
    stdout.write(`No issues matching "${query}" in the last ${period}.\n`);
    return;
  }

  stdout.write(
    `${issues.length} issue(s) matching "${query}" in the last ${period}:\n\n`,
  );
  stdout.write(`${issues.map(formatIssueLine).join("\n\n")}\n`);
}

async function runIssue(target, options, token) {
  if (target === undefined) {
    fail(`Missing issue id.\n\n${USAGE}`);
  }
  const issueId = await resolveIssueId(target, token);
  const issue = await requestSentry(`/issues/${issueId}/`, token);
  stdout.write(
    options.json
      ? `${JSON.stringify(issue, null, 2)}\n`
      : `${formatIssueLine(issue)}\n`,
  );
}

async function runEvent(target, options, token) {
  if (target === undefined) {
    fail(`Missing issue id.\n\n${USAGE}`);
  }
  const issueId = await resolveIssueId(target, token);
  const event = await requestSentry(`/issues/${issueId}/events/latest/`, token);
  stdout.write(
    options.json
      ? `${JSON.stringify(event, null, 2)}\n`
      : `${formatEvent(event)}\n`,
  );
}

async function main() {
  const { command, target, options } = parseArguments(argv.slice(2));

  if (command === undefined || command === "help" || command === "--help") {
    stdout.write(USAGE);
    exit(0);
  }

  const token = readToken();

  switch (command) {
    case "issues":
      await runIssues(options, token);
      break;
    case "issue":
      await runIssue(target, options, token);
      break;
    case "event":
      await runEvent(target, options, token);
      break;
    default:
      fail(`Unknown command "${command}".\n\n${USAGE}`);
  }
}

// Only act as a CLI when invoked directly, so the unit tests can import the
// pure helpers above without firing a live API call.
if (argv[1] !== undefined && fileURLToPath(import.meta.url) === argv[1]) {
  await main();
}
