import { sentryReactRouter } from "@sentry/react-router";
/// <reference types="vitest/config" />
import { reactRouter } from "@react-router/dev/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

const SENTRY_ORG = "beautyco";
const SENTRY_PROJECT = "growth-analytics";
const DEFAULT_SENTRY_TRACES_SAMPLE_RATE = 0.2;

function readSentryTracesSampleRate(value: string | undefined): number {
  if (value === undefined || value.trim() === "") {
    return DEFAULT_SENTRY_TRACES_SAMPLE_RATE;
  }

  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
    console.warn(
      `Ignoring invalid VITE_SENTRY_TRACES_SAMPLE_RATE="${value}". Expected a number from 0 to 1.`,
    );
    return DEFAULT_SENTRY_TRACES_SAMPLE_RATE;
  }

  return parsed;
}

export default defineConfig((config) => {
  const sentryAuthToken = process.env["SENTRY_AUTH_TOKEN"];
  const isSentryEnabled = process.env["VERCEL_ENV"] === "production";
  const isSentryBuildUploadEnabled =
    isSentryEnabled && sentryAuthToken !== undefined;
  const sentryTracesSampleRate = readSentryTracesSampleRate(
    process.env["VITE_SENTRY_TRACES_SAMPLE_RATE"],
  );

  return {
    // Any global added here must also be defined in vitest.render.config.ts.
    // The render project is referenced below by file path, so it does not
    // inherit this config. app/lib/observability/sentry.ts reads these at
    // module scope, so a missing define breaks render tests at import.
    define: {
      __SENTRY_ENABLED__: JSON.stringify(isSentryEnabled),
      __SENTRY_TRACES_SAMPLE_RATE__: JSON.stringify(sentryTracesSampleRate),
    },

    plugins: [
      tailwindcss(),
      reactRouter(),
      ...(isSentryBuildUploadEnabled
        ? [
            sentryReactRouter(
              {
                org: SENTRY_ORG,
                project: SENTRY_PROJECT,
                telemetry: false,
                authToken: sentryAuthToken,
              },
              config,
            ),
          ]
        : []),
    ],

    resolve: {
      tsconfigPaths: true,
    },

    test: {
      globals: true,
      // Unit and render run as Vitest projects under this root config so one
      // `vitest run --coverage` produces a single merged report. Coverage must
      // stay at this root level: Vitest does not support per-project coverage.
      // Db (vitest.db.config.ts) and e2e (Playwright) suites stay separate.
      projects: [
        {
          // Inherits this file's plugins and `define` globals — the same
          // config unit tests always ran under.
          extends: true,
          test: {
            name: "unit",
            include: [
              "app/**/*.test.{ts,tsx}",
              "agent-definitions/**/*.test.ts",
              // Widened from scripts/analytics-mcp so tests for build-time
              // guard scripts run too; a test placed beside one of them
              // otherwise matches nothing and passes silently.
              "scripts/**/*.test.ts",
              ".claude/hooks/**/*.test.mjs",
            ],
            exclude: [
              "app/**/*.db.test.{ts,tsx}",
              "app/**/*.render.test.{ts,tsx}",
            ],
          },
        },
        // Referenced by path, so it keeps its own environment and `define`
        // globals and does not inherit this config (see the comment there).
        "./vitest.render.config.ts",
      ],
      coverage: {
        provider: "v8",
        reporter: ["text", "json", "html"],
        reportsDirectory: "coverage",
        // `agent-definitions/**` and `scripts/analytics-mcp/**` are in the
        // report because both have real vitest suites; leaving them out kept
        // that tested code invisible to the floors below. Other tested tooling
        // under `scripts/` — `db-test-entry-point-checks.ts` and the `.mjs`
        // guard scripts — is the same kind of blind spot and is a deliberate
        // follow-up, not a principled exclusion.
        include: [
          "app/**/*.{ts,tsx}",
          "agent-definitions/**/*.ts",
          "scripts/analytics-mcp/**/*.ts",
        ],
        exclude: [
          "app/**/*.test.{ts,tsx}",
          "app/**/*.types.ts",
          "app/routes.ts",
          "app/routeTree.gen.ts",
          "agent-definitions/**/*.test.ts",
          "agent-definitions/**/*.types.ts",
          "scripts/analytics-mcp/**/*.test.ts",
        ],
        thresholds: {
          // Ratchet floors. Every number below is the actual measured on
          // `origin/main` at 7a96c9d, truncated to an integer and then
          // dropped 3 points: a uniform slack band, so a floor never trips on
          // rounding or a one-line refactor but any real decay does trip it.
          // The band is size-blind, and on the smallest trees 3 points is
          // roughly one item: `app/lib/admin/**` is 28/28 functions, so one
          // uncovered new function trips its 97 floor and blocks the push.
          // That is the ratchet working, but if it proves too sharp, Vitest
          // also accepts negative thresholds as max-uncovered counts, which
          // would express the same intent size-independently.
          // Re-derive with the temporary-100%-threshold technique (set a glob
          // to 100 and read the actual back out of vitest's ERROR lines)
          // whenever you raise them, and derive from `origin/main` at that
          // moment — unrelated merges move these numbers.
          //
          // The global floor is measured across every included file,
          // glob-matched ones included; a glob entry adds a second, narrower
          // floor rather than carving its files out of the global number.
          branches: 65,
          functions: 71,
          lines: 74,
          statements: 72,
          "app/components/**": {
            branches: 75,
            functions: 88,
            lines: 88,
            statements: 87,
          },
          "app/routes/**": {
            branches: 71,
            functions: 82,
            lines: 82,
            statements: 80,
          },
          "app/lib/attribution/**": {
            branches: 50,
            functions: 70,
            lines: 65,
            statements: 60,
          },
          "app/lib/ingest/**": {
            branches: 55,
            functions: 55,
            lines: 65,
            statements: 65,
          },
          "app/lib/intelligems-url-testing/**": {
            branches: 58,
            functions: 70,
            lines: 71,
            statements: 69,
          },
          "app/lib/meta-url-coverage/**": {
            branches: 66,
            functions: 62,
            lines: 69,
            statements: 68,
          },
          "app/lib/cro-split-tests/**": {
            branches: 47,
            functions: 54,
            lines: 52,
            statements: 50,
          },
          "app/lib/agent-tools/**": {
            branches: 65,
            functions: 70,
            lines: 65,
            statements: 67,
          },
          "app/lib/admin/**": {
            branches: 91,
            functions: 97,
            lines: 95,
            statements: 94,
          },
          // Both trees read low for three distinct reasons, and only the
          // first is "untested by choice". `agent-definitions/deploy.ts`,
          // `sync.ts`, and `audit.ts` are genuinely untested at 0%, the
          // accepted category that also covers `app/lib/db/seed.ts`; each is a
          // CLI shell whose logic sits in a tested pure module beside it.
          // `analytics-mcp/server.ts` reads 5.4% but is driven end-to-end by
          // six cases in `stdio.integration.test.ts`, which spawns it as a
          // subprocess, so its coverage is real but unattributable — the same
          // artifact as `app/entry.server.tsx` under Playwright. Third, real
          // client code is undertested: `analytics-mcp/endpoint-client.ts` and
          // `agent-definitions/anthropic-client.ts` are both well below the
          // rest. That third reason is what makes these floors guard genuine
          // headroom rather than just fencing off bootstrap files. Exclude
          // those four entry points before judging the rest, and re-measure
          // rather than trusting a percentage quoted in a comment — the ones
          // that used to live here went stale.
          "agent-definitions/**": {
            branches: 58,
            functions: 55,
            lines: 57,
            statements: 57,
          },
          "scripts/analytics-mcp/**": {
            branches: 35,
            functions: 18,
            lines: 33,
            statements: 32,
          },
        },
      },
    },

    optimizeDeps: {
      exclude: ["@sentry/react-router"],
    },
  };
});
