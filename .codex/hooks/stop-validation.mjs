import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const REMEDIATION =
  "Codex configuration or agent guidance changed, but `pnpm agent:check` did not pass. Fix the reported issue and rerun the check before stopping.";

export function needsAgentValidation(changedPaths) {
  return changedPaths.some(
    (filename) =>
      filename === "AGENTS.md" ||
      filename.endsWith("/AGENTS.md") ||
      filename === ".codex/config.toml" ||
      filename === ".codex/hooks.json" ||
      filename.startsWith(".codex/hooks/") ||
      filename.startsWith(".codex/agents/") ||
      filename === "docs/codex-specialist-agents.md" ||
      filename.startsWith("docs/plans/") ||
      filename.startsWith(".agents/skills/growth-team-analytics/"),
  );
}

export function parseChangedPaths(statusOutput) {
  const paths = [];
  const entries = statusOutput.split("\0").filter(Boolean);
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    paths.push(entry.slice(3));
    const isRenameOrCopy =
      ["R", "C"].includes(entry[0]) || ["R", "C"].includes(entry[1]);
    if (isRenameOrCopy && entries[index + 1]) {
      paths.push(entries[index + 1]);
      index += 1;
    }
  }
  return paths;
}

function changedPaths(repoRoot) {
  const result = spawnSync(
    "git",
    ["-C", repoRoot, "status", "--porcelain=v1", "-z", "--untracked-files=all"],
    { encoding: "utf8", timeout: 5_000 },
  );
  if (result.status !== 0) throw new Error("Unable to inspect changed files.");
  return parseChangedPaths(result.stdout);
}

function findRepoRoot(cwd) {
  const result = spawnSync("git", ["-C", cwd, "rev-parse", "--show-toplevel"], {
    encoding: "utf8",
    timeout: 2_000,
  });
  if (result.status !== 0) throw new Error("Unable to find repository root.");
  return path.resolve(result.stdout.trim());
}

function runAgentCheck(repoRoot) {
  const result = spawnSync("pnpm", ["agent:check"], {
    cwd: repoRoot,
    encoding: "utf8",
    timeout: 110_000,
  });
  return {
    passed: result.status === 0,
    summary: [result.stdout, result.stderr]
      .filter(Boolean)
      .join("\n")
      .split("\n")
      .filter(Boolean)
      .slice(-8)
      .join("\n"),
  };
}

export function handleStop(input, dependencies = {}) {
  if (
    input?.hook_event_name !== "Stop" ||
    typeof input?.cwd !== "string" ||
    typeof input?.stop_hook_active !== "boolean"
  ) {
    return { continue: false, reason: REMEDIATION };
  }
  if (input.stop_hook_active) return { continue: true, reason: null };

  try {
    const repoRoot =
      dependencies.findRepoRoot?.(input.cwd) ?? findRepoRoot(input.cwd);
    const paths =
      dependencies.changedPaths?.(repoRoot) ?? changedPaths(repoRoot);
    if (!needsAgentValidation(paths)) {
      return { continue: true, reason: null };
    }
    const validation =
      dependencies.runAgentCheck?.(repoRoot) ?? runAgentCheck(repoRoot);
    if (validation.passed) return { continue: true, reason: null };
    const detail = validation.summary ? `\n\n${validation.summary}` : "";
    return { continue: false, reason: `${REMEDIATION}${detail}` };
  } catch {
    return { continue: false, reason: REMEDIATION };
  }
}

function main() {
  let result;
  try {
    const input = JSON.parse(fs.readFileSync(0, "utf8"));
    result = handleStop(input);
  } catch {
    result = { continue: false, reason: REMEDIATION };
  }
  if (!result.continue) {
    process.stdout.write(
      `${JSON.stringify({ decision: "block", reason: result.reason })}\n`,
    );
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
