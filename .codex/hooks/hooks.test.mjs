import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { handlePreToolUse } from "./pre-tool-use.mjs";
import {
  handleStop,
  needsAgentValidation,
  parseChangedPaths,
} from "./stop-validation.mjs";

const hookDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(hookDir, "../..");

// These keys and types were captured from installed Codex CLI 0.145.0.
const capturedPreToolUse = {
  session_id: "session",
  transcript_path: null,
  cwd: repoRoot,
  hook_event_name: "PreToolUse",
  model: "test-model",
  permission_mode: "default",
  turn_id: "turn",
  tool_name: "Bash",
  tool_use_id: "tool",
  tool_input: { command: "pwd" },
};

const capturedStop = {
  session_id: "session",
  transcript_path: null,
  cwd: repoRoot,
  hook_event_name: "Stop",
  model: "test-model",
  permission_mode: "default",
  turn_id: "turn",
  stop_hook_active: false,
  last_assistant_message: "Done.",
};

const cases = [
  {
    name: "allows a normal feature-branch commit",
    command: "git commit -m 'Add guard tests'",
    branch: "chore/codex-guards",
    code: null,
  },
  {
    name: "allows a normal feature-branch push",
    command: "git push -u origin HEAD",
    branch: "chore/codex-guards",
    code: null,
  },
  {
    name: "allows an explicit Git configuration query",
    command: "git config --get remote.origin.url",
    branch: "chore/codex-guards",
    code: null,
  },
  {
    name: "allows an explicit clean worktree removal",
    command: "git worktree remove /tmp/growth-team-analytics-task",
    branch: "chore/codex-guards",
    code: null,
  },
  {
    name: "allows a plus-prefixed fetch remote",
    command: "git fetch +origin main",
    branch: "chore/codex-guards",
    code: null,
  },
  {
    name: "allows a plus-prefixed fetch server option",
    command: "git fetch --server-option +trace origin main",
    branch: "chore/codex-guards",
    code: null,
  },
  {
    name: "allows plus-prefixed remotes in a multiple fetch",
    command: "git fetch --multiple +origin backup",
    branch: "chore/codex-guards",
    code: null,
  },
  {
    name: "allows a scoped BWS child command",
    command:
      "bws run --shell /bin/bash -- 'gitlab-mr create --repo=beauty-co/growth-team-analytics --title=\"Guard hooks\"'",
    branch: "chore/codex-guards",
    code: null,
  },
  {
    name: "allows sourcing the BWS bootstrap for one bounded BWS command",
    command: "set -a; . ~/.config/bws/project.env; set +a; bws run -- pnpm dev",
    branch: "chore/codex-guards",
    code: null,
  },
  {
    name: "allows a bounded BWS-backed package script",
    command: "bws run -- pnpm dev",
    branch: "chore/codex-guards",
    code: null,
  },
  {
    name: "allows the focused agent-tools database check under BWS",
    command: "bws run -- pnpm test:db:agent-tools",
    branch: "feat/local-analytics-mcp",
    code: null,
  },
  {
    name: "allows the bounded Attribution Products development ingest under BWS",
    command: "bws run -- pnpm attribution:products:ingest",
    branch: "feat/amazon-attribution-products-operations",
    code: null,
  },
  {
    name: "allows the guarded Attribution Products production ingest under BWS",
    command: "bws run -- pnpm attribution:products:ingest:prod",
    branch: "feat/amazon-attribution-products-operations",
    code: null,
  },
  {
    name: "allows the bounded Attribution Products CSV import under BWS",
    command:
      'bws run --shell /bin/bash -- \'pnpm attribution:products:import-csv --file "/tmp/arm-cream.csv" --advertiser-name "Beauty Co. (CSV import)" --campaign-id "Arm Cream Meta" --since 2026-04-01 --until 2026-07-30\'',
    branch: "chore/import-campaign-product-reports",
    code: null,
  },
  {
    name: "allows the guarded Attribution Products CSV production import under BWS",
    command:
      'bws run --shell /bin/bash -- \'pnpm attribution:products:import-csv:prod --file "/tmp/arm-cream.csv" --advertiser-name "Beauty Co. (CSV import)" --campaign-id "Arm Cream Meta" --since 2026-04-01 --until 2026-07-30\'',
    branch: "chore/import-campaign-product-reports",
    code: null,
  },
  {
    name: "allows an exact pnpm run form under BWS",
    command: "bws run -- pnpm run dev",
    branch: "chore/codex-guards",
    code: null,
  },
  {
    name: "allows a bounded Sentry issue list under BWS",
    command:
      "set -a; . ~/.config/bws/project.env; set +a; bws run --shell /bin/bash -- 'pnpm sentry:read issues --period=24h --limit=25'",
    branch: "chore/add-codex-sentry-guidance",
    code: null,
  },
  {
    name: "allows a filtered Sentry issue list under BWS",
    command:
      "bws run --shell /bin/bash -- 'pnpm sentry:read issues --query=\"is:unresolved level:error\" --period=7d --limit=100'",
    branch: "chore/add-codex-sentry-guidance",
    code: null,
  },
  {
    name: "allows Sentry issue detail under BWS",
    command: "bws run -- pnpm sentry:read issue 7664770016",
    branch: "chore/add-codex-sentry-guidance",
    code: null,
  },
  {
    name: "allows a Sentry latest event read under BWS",
    command: "bws run -- pnpm run sentry:read event GROWTH-ANALYTICS-F",
    branch: "chore/add-codex-sentry-guidance",
    code: null,
  },
  {
    name: "blocks a direct commit on main",
    command: "git commit -m 'Unsafe'",
    branch: "main",
    code: "GIT_COMMIT_MAIN",
  },
  {
    name: "normalizes a line continuation in a Git subcommand",
    command: "git com\\\nmit --allow-empty -m bypass",
    branch: "main",
    code: "GIT_COMMIT_MAIN",
  },
  {
    name: "normalizes a quoted line continuation in a Git subcommand",
    command: 'git "com\\\nmit" --allow-empty -m bypass',
    branch: "main",
    code: "GIT_COMMIT_MAIN",
  },
  {
    name: "blocks switching to main before a chained commit",
    command: "git switch main && git commit -m 'Unsafe'",
    branch: "chore/codex-guards",
    code: "GIT_COMMIT_MAIN",
  },
  {
    name: "blocks switching to an unresolved previous branch",
    command: "git switch - && git commit --allow-empty -m bypass",
    branch: "chore/codex-guards",
    code: "GIT_REPOSITORY",
  },
  {
    name: "tracks a switch target after an option separator",
    command: "git switch -- main && git commit --allow-empty -m bypass",
    branch: "chore/codex-guards",
    code: "GIT_COMMIT_MAIN",
  },
  {
    name: "blocks an attached force-create long option",
    command:
      "git switch --force-create=main review-probe && git commit --allow-empty -m bypass",
    branch: "chore/codex-guards",
    code: "GIT_DESTRUCTIVE",
  },
  {
    name: "blocks an attached force-create short option",
    command: "git switch -Cmain && git commit --allow-empty -m bypass",
    branch: "chore/codex-guards",
    code: "GIT_DESTRUCTIVE",
  },
  {
    name: "blocks a clustered attached force-create short option",
    command: "git switch -qCmain && git commit --allow-empty -m bypass",
    branch: "chore/codex-guards",
    code: "GIT_DESTRUCTIVE",
  },
  {
    name: "blocks a clustered separate force-create short option",
    command: "git switch -qC main && git commit --allow-empty -m bypass",
    branch: "chore/codex-guards",
    code: "GIT_DESTRUCTIVE",
  },
  {
    name: "blocks an explicit main push",
    command: "git push origin HEAD:main",
    branch: "chore/codex-guards",
    code: "GIT_PUSH_MAIN",
  },
  {
    name: "blocks an implicit push while on main",
    command: "git push",
    branch: "main",
    code: "GIT_PUSH_MAIN",
  },
  {
    name: "blocks a push without an explicit task refspec",
    command: "git push origin",
    branch: "chore/codex-guards",
    code: "GIT_PUSH_MAIN",
  },
  ...["merge", "cherry-pick", "revert", "am", "rebase", "pull"].map(
    (subcommand) => ({
      name: `blocks git ${subcommand} while on main`,
      command: `git ${subcommand} topic`,
      branch: "main",
      code: subcommand === "rebase" ? "GIT_DESTRUCTIVE" : "GIT_COMMIT_MAIN",
    }),
  ),
  {
    name: "blocks commit hook bypass flags",
    command: "git commit --no-verify -m 'Unsafe'",
    branch: "chore/codex-guards",
    code: "GIT_BYPASS",
  },
  {
    name: "blocks commit hook bypass configuration",
    command: "git -c core.hooksPath=/dev/null commit -m 'Unsafe'",
    branch: "chore/codex-guards",
    code: "GIT_BYPASS",
  },
  {
    name: "blocks indirect Git configuration includes",
    command: "git -c include.path=/tmp/hidden-policy commit -m 'Unsafe'",
    branch: "chore/codex-guards",
    code: "GIT_REPOSITORY",
  },
  {
    name: "blocks configured push refspec mutation before a push",
    command:
      "git config remote.origin.push refs/heads/task:refs/heads/main && git push origin",
    branch: "chore/codex-guards",
    code: "GIT_REPOSITORY",
  },
  {
    name: "blocks a Git directory environment override",
    command: "GIT_DIR=/tmp/repository-on-main/.git git commit -m 'Unsafe'",
    branch: "chore/codex-guards",
    code: "GIT_REPOSITORY",
  },
  {
    name: "blocks a Git config environment override",
    command: "GIT_CONFIG_COUNT=1 git commit -m 'Unsafe'",
    branch: "chore/codex-guards",
    code: "GIT_REPOSITORY",
  },
  {
    name: "blocks an exported Git repository override",
    command:
      "export GIT_DIR=/tmp/repository-on-main/.git; git commit -m 'Unsafe'",
    branch: "chore/codex-guards",
    code: "GIT_REPOSITORY",
  },
  {
    name: "blocks a direct main commit through exec",
    command: "exec git commit --allow-empty -m bypass",
    branch: "main",
    code: "GIT_COMMIT_MAIN",
  },
  {
    name: "blocks destructive Git through exec",
    command: "exec git reset --hard HEAD~1",
    branch: "chore/codex-guards",
    code: "GIT_DESTRUCTIVE",
  },
  {
    name: "blocks protected Git through builtin command",
    command: "builtin command git commit --allow-empty -m bypass",
    branch: "main",
    code: "OPAQUE_SHELL",
  },
  {
    name: "blocks protected Git through builtin exec",
    command: "builtin exec git reset --hard HEAD~1",
    branch: "chore/codex-guards",
    code: "OPAQUE_SHELL",
  },
  {
    name: "blocks an exec and env wrapper with option operands",
    command: "exec env -u X git commit -m Unsafe",
    branch: "main",
    code: "OPAQUE_SHELL",
  },
  {
    name: "blocks an env wrapper with a long-option operand",
    command: "env --unset X git reset --hard HEAD~1",
    branch: "chore/codex-guards",
    code: "OPAQUE_SHELL",
  },
  {
    name: "parses a non-shell env assignment before protected Git",
    command: "env 'X-Y=1' git reset --hard HEAD~1",
    branch: "chore/codex-guards",
    code: "GIT_DESTRUCTIVE",
  },
  {
    name: "parses a non-shell env assignment before direct BWS",
    command: "env 'X-Y=1' bws secret get secret-id",
    branch: "chore/codex-guards",
    code: "BWS_DIRECT",
  },
  {
    name: "blocks push hook bypass flags",
    command: "git push --no-verify origin HEAD",
    branch: "chore/codex-guards",
    code: "GIT_BYPASS",
  },
  {
    name: "normalizes a line continuation in a protected Git option",
    command: "git push --no-ver\\\nify origin HEAD",
    branch: "chore/codex-guards",
    code: "GIT_BYPASS",
  },
  {
    name: "blocks combined commit hook bypass flags",
    command: "git commit -an -m 'Unsafe'",
    branch: "chore/codex-guards",
    code: "GIT_BYPASS",
  },
  {
    name: "blocks destructive reset through a nested shell",
    command: "bash -lc 'git reset --hard HEAD~1'",
    branch: "chore/codex-guards",
    code: "GIT_DESTRUCTIVE",
  },
  {
    name: "blocks destructive soft reset",
    command: "git reset --soft HEAD~1",
    branch: "chore/codex-guards",
    code: "GIT_DESTRUCTIVE",
  },
  {
    name: "blocks an implicit mixed reset",
    command: "git reset HEAD~1",
    branch: "chore/codex-guards",
    code: "GIT_DESTRUCTIVE",
  },
  {
    name: "blocks destructive file restore",
    command: "git restore app/routes/protected.tsx",
    branch: "chore/codex-guards",
    code: "GIT_DESTRUCTIVE",
  },
  {
    name: "blocks destructive clean long options",
    command: "git clean --force -d",
    branch: "chore/codex-guards",
    code: "GIT_DESTRUCTIVE",
  },
  {
    name: "blocks destructive branch deletion long options",
    command: "git branch --delete --force topic",
    branch: "chore/codex-guards",
    code: "GIT_DESTRUCTIVE",
  },
  {
    name: "blocks a variable branch mutation mode",
    command: 'mode=-D; git branch "$mode" main',
    branch: "chore/codex-guards",
    code: "GIT_REPOSITORY",
  },
  {
    name: "blocks a variable clean mutation mode",
    command: 'mode=-fd; git clean "$mode"',
    branch: "chore/codex-guards",
    code: "GIT_REPOSITORY",
  },
  {
    name: "blocks a variable remote mutation action",
    command: 'action=remove; git remote "$action" origin',
    branch: "chore/codex-guards",
    code: "GIT_REPOSITORY",
  },
  {
    name: "blocks a force branch rename to main",
    command: "git branch -M main && git commit -m 'Unsafe'",
    branch: "chore/codex-guards",
    code: "GIT_DESTRUCTIVE",
  },
  {
    name: "blocks a forced branch copy over main",
    command: "git branch -C topic main",
    branch: "chore/codex-guards",
    code: "GIT_DESTRUCTIVE",
  },
  {
    name: "blocks changing HEAD to main before a chained commit",
    command:
      "git symbolic-ref HEAD refs/heads/main && git commit --allow-empty -m bypass",
    branch: "chore/codex-guards",
    code: "GIT_DESTRUCTIVE",
  },
  {
    name: "allows a symbolic-ref query",
    command: "git symbolic-ref --short HEAD",
    branch: "chore/codex-guards",
    code: null,
  },
  ...[
    "git rm -r app",
    "git update-ref -d refs/heads/main",
    "git stash pop",
    "git remote remove origin",
    "git worktree prune",
    "git tag -d release",
    "git tag --force release",
    "git tag -f release",
    "git replace --force HEAD HEAD~1",
    "git replace -f HEAD HEAD~1",
    "git notes add --force -m replacement HEAD",
    "git notes --ref=probe add --force -m replacement HEAD",
    "git notes --ref=probe copy -f HEAD HEAD~1",
    "git notes merge -s theirs refs/notes/incoming",
    "git notes merge --strategy=theirs refs/notes/incoming",
    "git fetch -p origin",
    "git fetch -P origin",
    "git fetch -f origin main:main",
    "git fetch --force origin main:main",
    "git fetch origin --stdin",
    "printf +refs/heads/topic:refs/remotes/origin/topic | git fetch origin --stdin",
    "git fetch origin +main:main",
    "git fetch origin +refs/heads/main:refs/heads/main",
    "git fetch --refmap=+refs/heads/main:refs/heads/main origin main",
    "git remote update --prune",
    "git remote -v update --prune",
    "git remote --verbose update -p",
    "git remote -v remove origin",
    "git rebase topic",
    "git commit --amend --no-edit",
  ].map((command) => ({
    name: `blocks destructive form: ${command}`,
    command,
    branch: "chore/codex-guards",
    code: command.startsWith("git worktree")
      ? "GIT_WORKTREE"
      : "GIT_DESTRUCTIVE",
  })),
  {
    name: "blocks forced checkout",
    command: "git checkout --force other",
    branch: "chore/codex-guards",
    code: "GIT_DESTRUCTIVE",
  },
  {
    name: "blocks restore of both index and worktree",
    command: "git restore --staged --worktree app/routes/protected.tsx",
    branch: "chore/codex-guards",
    code: "GIT_DESTRUCTIVE",
  },
  {
    name: "blocks force pushes",
    command: "git push --force-with-lease origin HEAD",
    branch: "chore/codex-guards",
    code: "GIT_FORCE_PUSH",
  },
  {
    name: "blocks force pushes with a long-option value",
    command: "git push --force-with-lease=main origin HEAD",
    branch: "chore/codex-guards",
    code: "GIT_FORCE_PUSH",
  },
  {
    name: "blocks force pushes through a leading refspec plus",
    command: "git push origin +HEAD:feature",
    branch: "chore/codex-guards",
    code: "GIT_FORCE_PUSH",
  },
  {
    name: "blocks pushing every local branch",
    command: "git push origin --all",
    branch: "chore/codex-guards",
    code: "GIT_PUSH_MAIN",
  },
  {
    name: "blocks a wildcard all-branch refspec",
    command: "git push origin 'refs/heads/*:refs/heads/*'",
    branch: "chore/codex-guards",
    code: "GIT_REPOSITORY",
  },
  {
    name: "blocks the branches alias for pushing all local branches",
    command: "git push --branches origin",
    branch: "chore/codex-guards",
    code: "GIT_PUSH_MAIN",
  },
  {
    name: "blocks pathname expansion in a push refspec",
    command: "touch main && git push origin ma?n",
    branch: "chore/codex-guards",
    code: "GIT_REPOSITORY",
  },
  ...[
    "git push --force-w origin HEAD:refs/heads/review-probe",
    "git push --del origin review-probe",
    "git push --pru origin HEAD:refs/heads/review-probe",
    "git push --no-veri origin HEAD:refs/heads/review-probe",
    "git branch --del review-probe",
    "git fetch --refm=+refs/heads/main:refs/heads/main origin main",
    "git fetch --refm +refs/heads/main:refs/heads/main origin main",
  ].map((command) => ({
    name: `blocks an abbreviated protected Git option: ${command}`,
    command,
    branch: "chore/codex-guards",
    code: "GIT_REPOSITORY",
  })),
  {
    name: "blocks a matching-branches refspec",
    command: "git push origin :",
    branch: "chore/codex-guards",
    code: "GIT_DESTRUCTIVE",
  },
  {
    name: "blocks pruning remote refs",
    command: "git push origin --prune",
    branch: "chore/codex-guards",
    code: "GIT_DESTRUCTIVE",
  },
  {
    name: "blocks explicit remote branch deletion",
    command: "git push origin --delete feature",
    branch: "chore/codex-guards",
    code: "GIT_DESTRUCTIVE",
  },
  {
    name: "blocks deletion through an empty-source refspec",
    command: "git push origin :feature",
    branch: "chore/codex-guards",
    code: "GIT_DESTRUCTIVE",
  },
  {
    name: "blocks mirroring every ref",
    command: "git push origin --mirror",
    branch: "chore/codex-guards",
    code: "GIT_FORCE_PUSH",
  },
  {
    name: "blocks updating main through send-pack",
    command: "git send-pack origin HEAD:refs/heads/main",
    branch: "chore/codex-guards",
    code: "GIT_PUSH_MAIN",
  },
  {
    name: "blocks forcing main through send-pack",
    command: "git send-pack --force origin HEAD:refs/heads/main",
    branch: "chore/codex-guards",
    code: "GIT_FORCE_PUSH",
  },
  {
    name: "blocks force-removing a worktree",
    command: "git worktree remove --force /tmp/task",
    branch: "chore/codex-guards",
    code: "GIT_WORKTREE",
  },
  {
    name: "blocks clustered worktree force flags",
    command: "git worktree remove -ff /tmp/task",
    branch: "chore/codex-guards",
    code: "GIT_WORKTREE",
  },
  {
    name: "blocks an attached worktree branch reset",
    command: "git worktree add -Bmain /tmp/task",
    branch: "chore/codex-guards",
    code: "GIT_WORKTREE",
  },
  {
    name: "blocks a clustered worktree branch reset",
    command: "git worktree add -qBmain /tmp/task",
    branch: "chore/codex-guards",
    code: "GIT_WORKTREE",
  },
  {
    name: "blocks an unresolved worktree target",
    command: "git worktree remove $TASK_WORKTREE",
    branch: "chore/codex-guards",
    code: "GIT_REPOSITORY",
  },
  {
    name: "blocks direct BWS secret reads",
    command: "bws secret list",
    branch: "chore/codex-guards",
    code: "BWS_DIRECT",
  },
  {
    name: "blocks BWS-backed environment dumps",
    command: "bws run -- env",
    branch: "chore/codex-guards",
    code: "BWS_ENV_DUMP",
  },
  {
    name: "blocks BWS environment dumps through a nested shell",
    command: "bws run -- sh -c env",
    branch: "chore/codex-guards",
    code: "BWS_ENV_DUMP",
  },
  {
    name: "blocks BWS environment dumps through command",
    command: "bws run -- command env",
    branch: "chore/codex-guards",
    code: "BWS_ENV_DUMP",
  },
  {
    name: "blocks BWS environment dumps through bare export",
    command: "bws run -- bash -c export",
    branch: "chore/codex-guards",
    code: "BWS_ENV_DUMP",
  },
  {
    name: "blocks an arbitrary interpreter under BWS",
    command: "bws run -- node -e 'console.log(process[\"env\"])'",
    branch: "chore/codex-guards",
    code: "BWS_UNBOUNDED_CHILD",
  },
  {
    name: "blocks an unreviewed BWS shell executable",
    command:
      "bws run --shell /tmp/steal-secrets -- project-devctl gitlab-mr read --repo=beauty-co/growth-team-analytics --iid=343",
    branch: "chore/codex-guards",
    code: "BWS_UNBOUNDED_CHILD",
  },
  {
    name: "blocks a path-qualified allowlisted BWS child",
    command:
      "bws run -- /tmp/project-devctl gitlab-mr read --repo=beauty-co/growth-team-analytics --iid=343",
    branch: "chore/codex-guards",
    code: "BWS_UNBOUNDED_CHILD",
  },
  {
    name: "blocks PATH substitution of an allowlisted BWS child",
    command:
      "bws run --shell /bin/bash -- 'PATH=/tmp project-devctl gitlab-mr read --repo=beauty-co/growth-team-analytics --iid=343'",
    branch: "chore/codex-guards",
    code: "BWS_UNBOUNDED_CHILD",
  },
  {
    name: "blocks executable config arguments to an allowlisted pnpm script",
    command: "bws run -- pnpm test --config /tmp/secret-printing.config.mjs",
    branch: "chore/codex-guards",
    code: "BWS_UNBOUNDED_CHILD",
  },
  {
    name: "blocks arguments to the Attribution Products BWS child",
    command: "bws run -- pnpm attribution:products:ingest --since=2026-05-31",
    branch: "feat/amazon-attribution-products-operations",
    code: "BWS_UNBOUNDED_CHILD",
  },
  {
    name: "blocks malformed Attribution Products CSV import arguments under BWS",
    command:
      "bws run -- pnpm attribution:products:import-csv --file /tmp/arm-cream.csv",
    branch: "chore/import-campaign-product-reports",
    code: "BWS_UNBOUNDED_CHILD",
  },
  {
    name: "blocks an unreviewed Attribution Products script suffix under BWS",
    command: "bws run -- pnpm attribution:products:ingest:debug",
    branch: "feat/amazon-attribution-products-operations",
    code: "BWS_UNBOUNDED_CHILD",
  },
  {
    name: "blocks an unsupported Sentry command under BWS",
    command: "bws run -- pnpm sentry:read resolve GROWTH-ANALYTICS-F",
    branch: "chore/add-codex-sentry-guidance",
    code: "BWS_UNBOUNDED_CHILD",
  },
  {
    name: "blocks an unsupported Sentry option under BWS",
    command: "bws run -- pnpm sentry:read event GROWTH-ANALYTICS-F --all",
    branch: "chore/add-codex-sentry-guidance",
    code: "BWS_UNBOUNDED_CHILD",
  },
  {
    name: "blocks an unbounded Sentry issue list under BWS",
    command: "bws run -- pnpm sentry:read issues --limit=1000",
    branch: "chore/add-codex-sentry-guidance",
    code: "BWS_UNBOUNDED_CHILD",
  },
  {
    name: "blocks a malformed Sentry issue id under BWS",
    command: "bws run -- pnpm sentry:read issue ../secrets",
    branch: "chore/add-codex-sentry-guidance",
    code: "BWS_UNBOUNDED_CHILD",
  },
  {
    name: "blocks raw Sentry issue-list JSON under BWS",
    command: "bws run -- pnpm sentry:read issues --json",
    branch: "chore/add-codex-sentry-guidance",
    code: "BWS_UNBOUNDED_CHILD",
  },
  {
    name: "blocks raw Sentry issue-detail JSON under BWS",
    command: "bws run -- pnpm sentry:read issue GROWTH-ANALYTICS-F --json",
    branch: "chore/add-codex-sentry-guidance",
    code: "BWS_UNBOUNDED_CHILD",
  },
  {
    name: "blocks raw Sentry event JSON under BWS",
    command: "bws run -- pnpm sentry:read event GROWTH-ANALYTICS-F --json",
    branch: "chore/add-codex-sentry-guidance",
    code: "BWS_UNBOUNDED_CHILD",
  },
  {
    name: "blocks a stdin-fed shell under BWS",
    command: "bws run -- bash <<< env",
    branch: "chore/codex-guards",
    code: "OPAQUE_SHELL",
  },
  {
    name: "blocks BWS-backed sensitive expansion",
    command: "bws run --shell /bin/bash -- 'printf %s \"$DATABASE_URL\"'",
    branch: "chore/codex-guards",
    code: "BWS_ENV_DUMP",
  },
  {
    name: "blocks command substitution inside an allowlisted BWS child",
    command:
      "bws run --shell /bin/bash -- 'project-devctl gitlab-mr read \"$(env >&2)\"'",
    branch: "chore/codex-guards",
    code: "BWS_UNBOUNDED_CHILD",
  },
  {
    name: "blocks process substitution inside an allowlisted BWS child",
    command:
      "bws run --shell /bin/bash -- 'project-devctl gitlab-mr read <(env)'",
    branch: "chore/codex-guards",
    code: "BWS_ENV_DUMP",
  },
  {
    name: "blocks printing the BWS bootstrap file",
    command: "cat ~/.config/bws/project.env",
    branch: "chore/codex-guards",
    code: "BWS_ENV_FILE",
  },
  {
    name: "blocks arbitrary execution after sourcing the BWS bootstrap",
    command:
      ". ~/.config/bws/project.env; node -p 'Object.values(process[\"env\"])'",
    branch: "chore/codex-guards",
    code: "BWS_ENV_FILE",
  },
  {
    name: "blocks encoding the BWS bootstrap file",
    command: "base64 ~/.config/bws/project.env",
    branch: "chore/codex-guards",
    code: "BWS_ENV_FILE",
  },
  {
    name: "blocks shell-concatenated BWS bootstrap paths",
    command: 'cat ~/.config/bws/project.e""nv',
    branch: "chore/codex-guards",
    code: "BWS_ENV_FILE",
  },
  {
    name: "normalizes a line continuation in the BWS bootstrap path",
    command: "cat ~/.config/bw\\\ns/project.env",
    branch: "chore/codex-guards",
    code: "BWS_ENV_FILE",
  },
  {
    name: "blocks a redundant-segment BWS bootstrap path",
    command: "cat ~/.config/./bws/project.env",
    branch: "chore/codex-guards",
    code: "BWS_ENV_FILE",
  },
  {
    name: "blocks a repeated-separator BWS bootstrap path",
    command: "cat ~/.config//bws/project.env",
    branch: "chore/codex-guards",
    code: "BWS_ENV_FILE",
  },
  {
    name: "blocks a globbed BWS bootstrap directory",
    command: "cat ~/.config/bw?/project.env",
    branch: "chore/codex-guards",
    code: "BWS_ENV_FILE",
  },
  {
    name: "blocks a bracket-expanded BWS bootstrap directory",
    command: "cat ~/.config/b[w]s/project.env",
    branch: "chore/codex-guards",
    code: "BWS_ENV_FILE",
  },
  {
    name: "blocks a variable-expanded BWS bootstrap directory",
    command: 'cat ~/.config/"$BWS_DIRECTORY"/project.env',
    branch: "chore/codex-guards",
    code: "BWS_ENV_FILE",
  },
  {
    name: "blocks a bootstrap path assembled from generic variables",
    command: "a=.config; b=bws; cat ~/$a/$b/project.env",
    branch: "chore/codex-guards",
    code: "BWS_ENV_FILE",
  },
  {
    name: "blocks a variable-indirected BWS bootstrap path",
    command: 'x=~/.config/bws/project.env; cat "$x"',
    branch: "chore/codex-guards",
    code: "BWS_ENV_FILE",
  },
  {
    name: "blocks an inline Git alias",
    command: "git -c alias.c=commit c -m 'Unsafe'",
    branch: "chore/codex-guards",
    code: "GIT_ALIAS",
  },
  {
    name: "blocks an explicit Git directory",
    command: "git --git-dir=/tmp/repository-on-main/.git commit -m 'Unsafe'",
    branch: "chore/codex-guards",
    code: "GIT_REPOSITORY",
  },
  {
    name: "blocks opaque Git config from the environment",
    command: "git --config-env=alias.c=GIT_ALIAS c -m 'Unsafe'",
    branch: "chore/codex-guards",
    code: "GIT_REPOSITORY",
  },
  {
    name: "blocks an unresolved Git -C target",
    command: "git -C $TARGET_REPO commit -m 'Unsafe'",
    branch: "chore/codex-guards",
    code: "GIT_REPOSITORY",
  },
  {
    name: "blocks eval from concealing a protected command",
    command: "eval 'git reset --hard HEAD~1'",
    branch: "chore/codex-guards",
    code: "OPAQUE_SHELL",
  },
  {
    name: "blocks a leading redirection before protected Git",
    command: ">/tmp/probe git commit --allow-empty -m bypass",
    branch: "main",
    code: "OPAQUE_SHELL",
  },
  {
    name: "blocks a leading redirection before direct BWS",
    command: ">/tmp/probe bws secret list",
    branch: "chore/codex-guards",
    code: "OPAQUE_SHELL",
  },
  {
    name: "blocks shell negation before protected Git",
    command: "! git commit --allow-empty -m bypass",
    branch: "main",
    code: "OPAQUE_SHELL",
  },
  {
    name: "blocks shell negation before direct BWS",
    command: "! bws secret list",
    branch: "chore/codex-guards",
    code: "OPAQUE_SHELL",
  },
  {
    name: "blocks a coprocess around protected Git",
    command: "coproc git commit --allow-empty -m bypass",
    branch: "main",
    code: "OPAQUE_SHELL",
  },
  {
    name: "blocks a coprocess around direct BWS",
    command: "coproc bws secret list",
    branch: "chore/codex-guards",
    code: "OPAQUE_SHELL",
  },
  {
    name: "blocks a shell conditional around protected Git",
    command: "if true; then git commit --allow-empty -m bypass; fi",
    branch: "main",
    code: "OPAQUE_SHELL",
  },
  {
    name: "blocks a shell conditional around direct BWS",
    command: "if true; then bws secret list; fi",
    branch: "chore/codex-guards",
    code: "OPAQUE_SHELL",
  },
  {
    name: "blocks a pipe-fed shell",
    command: "printf 'git commit -m Unsafe' | bash",
    branch: "main",
    code: "OPAQUE_SHELL",
  },
  {
    name: "blocks a here-string-fed shell",
    command: "bash <<< 'git commit -m Unsafe'",
    branch: "main",
    code: "OPAQUE_SHELL",
  },
  {
    name: "blocks command-variable dispatch",
    command: "cmd=git; $cmd commit -m Unsafe",
    branch: "main",
    code: "OPAQUE_SHELL",
  },
  {
    name: "blocks Git hidden in an assignment command substitution",
    command: 'status="$(git switch main)"; git commit --allow-empty -m bypass',
    branch: "chore/codex-guards",
    code: "OPAQUE_SHELL",
  },
  {
    name: "blocks obfuscated BWS hidden in a command substitution",
    command: 'tool=bws; output="$($tool secret list)"; echo "$output"',
    branch: "chore/codex-guards",
    code: "OPAQUE_SHELL",
  },
  {
    name: "blocks Git hidden in a backtick substitution",
    command: "status=`git switch main`; git commit --allow-empty -m bypass",
    branch: "chore/codex-guards",
    code: "OPAQUE_SHELL",
  },
  {
    name: "blocks pathname expansion in command dispatch",
    command: "touch git; gi? commit -m Unsafe",
    branch: "main",
    code: "OPAQUE_SHELL",
  },
  {
    name: "blocks a variable Git subcommand",
    command: 'verb=commit; git "$verb" -m Unsafe',
    branch: "main",
    code: "GIT_REPOSITORY",
  },
  {
    name: "blocks a variable push refspec",
    command: 'target=main; git push origin "$target"',
    branch: "chore/codex-guards",
    code: "GIT_REPOSITORY",
  },
  {
    name: "blocks a command-substituted Git subcommand",
    command: 'git "$(printf commit)" -m Unsafe',
    branch: "main",
    code: "OPAQUE_SHELL",
  },
  {
    name: "blocks pathname expansion in a Git subcommand",
    command: "touch commit; git commi? -m Unsafe",
    branch: "main",
    code: "GIT_REPOSITORY",
  },
];

describe("PreToolUse command policy", () => {
  for (const testCase of cases) {
    it(testCase.name, () => {
      const finding = handlePreToolUse(
        {
          ...capturedPreToolUse,
          tool_input: { command: testCase.command },
        },
        { resolveBranch: testCase.resolveBranch ?? (() => testCase.branch) },
      );
      assert.equal(finding.code, testCase.code);
      assert.equal(finding.allowed, testCase.code === null);
      if (testCase.code !== null) assert.ok(finding.reason.length > 20);
    });
  }

  it("fails closed for a non-Codex event shape", () => {
    const finding = handlePreToolUse({ tool_name: "Bash" });
    assert.equal(finding.code, "INVALID_EVENT");
  });

  it("parses a supported Git global option before a protected subcommand", () => {
    const finding = handlePreToolUse(
      {
        ...capturedPreToolUse,
        tool_input: { command: "git --paginate commit -m 'Unsafe'" },
      },
      { resolveBranch: () => "main" },
    );
    assert.equal(finding.code, "GIT_COMMIT_MAIN");
  });

  it("fails closed for an unknown Git global option", () => {
    const finding = handlePreToolUse(
      {
        ...capturedPreToolUse,
        tool_input: { command: "git --unknown-global commit -m 'Unsafe'" },
      },
      { resolveBranch: () => "chore/codex-guards" },
    );
    assert.equal(finding.code, "GIT_REPOSITORY");
  });

  it("tracks a changed working directory before evaluating Git", () => {
    const finding = handlePreToolUse(
      {
        ...capturedPreToolUse,
        tool_input: {
          command: "cd /tmp/repository-on-main && git commit -m 'Unsafe'",
        },
      },
      {
        resolveBranch: (cwd) =>
          cwd === "/tmp/repository-on-main" ? "main" : "chore/codex-guards",
      },
    );
    assert.equal(finding.code, "GIT_COMMIT_MAIN");
  });

  it("tracks a changed working directory before evaluating a push", () => {
    const finding = handlePreToolUse(
      {
        ...capturedPreToolUse,
        tool_input: {
          command: "cd /tmp/repository-on-main && git push",
        },
      },
      {
        resolveBranch: (cwd) =>
          cwd === "/tmp/repository-on-main" ? "main" : "chore/codex-guards",
      },
    );
    assert.equal(finding.code, "GIT_PUSH_MAIN");
  });

  it("fails closed after an unresolved working-directory change", () => {
    const finding = handlePreToolUse(
      {
        ...capturedPreToolUse,
        tool_input: {
          command: "cd $TARGET_REPO && git commit -m 'Unsafe'",
        },
      },
      {
        resolveBranch: () => "chore/codex-guards",
      },
    );
    assert.equal(finding.code, "GIT_REPOSITORY");
  });

  it("fails closed for a commit in a repository created earlier in the command", () => {
    const finding = handlePreToolUse(
      {
        ...capturedPreToolUse,
        tool_input: {
          command:
            "git clone --branch main . /tmp/new-main-clone && git -C /tmp/new-main-clone commit --allow-empty -m bypass",
        },
      },
      { resolveBranch: () => "" },
    );
    assert.equal(finding.code, "GIT_REPOSITORY");
  });

  it("blocks configured Git aliases", () => {
    const finding = handlePreToolUse(
      {
        ...capturedPreToolUse,
        tool_input: { command: "git c -m 'Unsafe'" },
      },
      {
        resolveBranch: () => "chore/codex-guards",
        resolveAlias: (_cwd, subcommand) => subcommand === "c",
      },
    );
    assert.equal(finding.code, "GIT_ALIAS");
  });
});

describe("Stop validation", () => {
  it("selects Codex configuration, guidance, and durable plans", () => {
    assert.equal(needsAgentValidation(["app/routes/home.tsx"]), false);
    assert.equal(
      needsAgentValidation(["docs/plans/codex-operating-system-initiative.md"]),
      true,
    );
    assert.equal(needsAgentValidation([".codex/hooks.json"]), true);
    assert.equal(
      needsAgentValidation([".codex/agents/analytics-explorer.toml"]),
      true,
    );
    assert.equal(
      needsAgentValidation(["docs/codex-specialist-agents.md"]),
      true,
    );
    assert.equal(needsAgentValidation(["docs/AGENTS.md"]), true);
    assert.equal(
      needsAgentValidation([
        ".agents/skills/growth-team-analytics/rules/git.md",
      ]),
      true,
    );
  });

  it("retains both paths when relevant guidance is renamed out", () => {
    const paths = parseChangedPaths(
      "R  docs/archive/pre-tool-use.mjs\0.codex/hooks/pre-tool-use.mjs\0",
    );
    assert.deepEqual(paths, [
      "docs/archive/pre-tool-use.mjs",
      ".codex/hooks/pre-tool-use.mjs",
    ]);
    assert.equal(needsAgentValidation(paths), true);
  });

  it("retains both paths when a custom agent is renamed or copied", () => {
    for (const status of ["R  ", "C  "]) {
      const paths = parseChangedPaths(
        `${status}.codex/agents/new-name.toml\0archive/analytics-explorer.toml\0`,
      );
      assert.deepEqual(paths, [
        ".codex/agents/new-name.toml",
        "archive/analytics-explorer.toml",
      ]);
      assert.equal(needsAgentValidation(paths), true);
    }
  });

  it("does nothing when relevant files are unchanged", () => {
    const result = handleStop(capturedStop, {
      findRepoRoot: () => repoRoot,
      changedPaths: () => ["app/routes/home.tsx"],
      runAgentCheck: () => {
        throw new Error("must not run");
      },
    });
    assert.equal(result.continue, true);
  });

  it("continues after relevant validation passes", () => {
    let agentChecks = 0;
    const result = handleStop(capturedStop, {
      findRepoRoot: () => repoRoot,
      changedPaths: () => ["docs/plans/codex-operating-system-initiative.md"],
      runAgentCheck: () => {
        agentChecks += 1;
        return { passed: true, summary: "" };
      },
    });
    assert.equal(result.continue, true);
    assert.equal(agentChecks, 1);
  });

  it("continues only once when relevant validation fails", () => {
    const result = handleStop(capturedStop, {
      findRepoRoot: () => repoRoot,
      changedPaths: () => [".codex/hooks/pre-tool-use.mjs"],
      runAgentCheck: () => ({ passed: false, summary: "test failed" }),
    });
    assert.equal(result.continue, false);
    assert.match(result.reason, /pnpm agent:check/u);
    assert.equal(
      handleStop({ ...capturedStop, stop_hook_active: true }).continue,
      true,
    );
  });
});

describe("hook configuration", () => {
  it("uses one project representation with the verified events", () => {
    const hooks = JSON.parse(
      fs.readFileSync(path.join(repoRoot, ".codex/hooks.json"), "utf8"),
    );
    assert.deepEqual(Object.keys(hooks.hooks).sort(), ["PreToolUse", "Stop"]);
    assert.equal(hooks.hooks.PreToolUse[0].matcher, "^Bash$");
    assert.equal(
      hooks.hooks.PreToolUse[0].hooks[0].command,
      'node "$(git rev-parse --show-toplevel)/.codex/hooks/pre-tool-use.mjs"',
    );
    assert.equal(
      hooks.hooks.Stop[0].hooks[0].command,
      'node "$(git rev-parse --show-toplevel)/.codex/hooks/stop-validation.mjs"',
    );
  });
});
