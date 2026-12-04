import assert from "node:assert/strict";
import test from "node:test";

import {
  collectStacktraceFrames,
  formatIssueLine,
  isPeriod,
  isShortId,
  parseArguments,
} from "./sentry-read.mjs";

test("parseArguments splits positionals from options", () => {
  const parsed = parseArguments(["event", "123", "--json", "--limit=5"]);
  assert.equal(parsed.command, "event");
  assert.equal(parsed.target, "123");
  assert.equal(parsed.options.json, true);
  assert.equal(parsed.options.limit, "5");
});

test("parseArguments defaults json to false and leaves options unset", () => {
  const parsed = parseArguments(["issues"]);
  assert.equal(parsed.command, "issues");
  assert.equal(parsed.target, undefined);
  assert.equal(parsed.options.json, false);
  assert.equal(parsed.options.period, undefined);
});

test("parseArguments keeps values containing an equals sign intact", () => {
  const parsed = parseArguments(["issues", "--query=is:unresolved os:=mac"]);
  assert.equal(parsed.options.query, "is:unresolved os:=mac");
});

test("isPeriod accepts Sentry-style windows and rejects junk", () => {
  for (const value of ["1h", "24h", "7d", "2w", "3m"]) {
    assert.equal(isPeriod(value), true, `${value} should be a valid period`);
  }
  // "14" has no unit and "24hh" has two; both would reach the API as a 400.
  for (const value of ["", "24", "24hh", "d7", "last-week"]) {
    assert.equal(isPeriod(value), false, `${value} should be rejected`);
  }
});

test("isShortId distinguishes short ids from numeric issue ids", () => {
  assert.equal(isShortId("GROWTH-ANALYTICS-F"), true);
  // Numeric ids must not be sent to the short-id lookup endpoint.
  assert.equal(isShortId("7664770016"), false);
});

test("collectStacktraceFrames marks in-app frames and keeps the crash site", () => {
  const frames = collectStacktraceFrames({
    entries: [
      { type: "breadcrumbs", data: { values: [] } },
      {
        type: "exception",
        data: {
          values: [
            {
              stacktrace: {
                frames: [
                  { function: "outer", filename: "vendor.js", lineNo: 1 },
                  {
                    function: "crash",
                    filename: "app/thing.tsx",
                    lineNo: 42,
                    inApp: true,
                  },
                ],
              },
            },
          ],
        },
      },
    ],
  });

  assert.equal(frames.length, 2);
  assert.match(frames[0], /outer at vendor\.js:1/);
  // Innermost frame last, in-app marked with an asterisk.
  assert.match(frames[1], /^ {2}\* crash at app\/thing\.tsx:42$/);
});

test("collectStacktraceFrames uses the surfaced exception, not its cause", () => {
  const frames = collectStacktraceFrames({
    entries: [
      {
        type: "exception",
        data: {
          values: [
            { stacktrace: { frames: [{ function: "cause", lineNo: 1 }] } },
            { stacktrace: { frames: [{ function: "surfaced", lineNo: 2 }] } },
          ],
        },
      },
    ],
  });

  assert.equal(frames.length, 1);
  assert.match(frames[0], /surfaced/);
});

test("collectStacktraceFrames tolerates events with no stacktrace", () => {
  assert.deepEqual(collectStacktraceFrames({}), []);
  assert.deepEqual(collectStacktraceFrames({ entries: [] }), []);
  assert.deepEqual(
    collectStacktraceFrames({
      entries: [{ type: "exception", data: { values: [] } }],
    }),
    [],
  );
});

test("formatIssueLine reports missing fields without printing undefined", () => {
  const line = formatIssueLine({ id: "1" });
  assert.match(line, /ISSUE 1 \[unknown\] \(untitled\)/);
  assert.match(line, /culprit: \(none\)/);
  assert.doesNotMatch(line, /undefined/);
});
