import fs from "node:fs";
import process from "node:process";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { evaluateCommand, invalidEventFinding } from "./command-policy.mjs";

function resolveBranch(cwd) {
  const result = spawnSync("git", ["-C", cwd, "branch", "--show-current"], {
    encoding: "utf8",
    timeout: 2_000,
  });
  return result.status === 0 ? result.stdout.trim() : "";
}

function resolveAlias(cwd, subcommand) {
  if (!subcommand) return false;
  const result = spawnSync(
    "git",
    ["-C", cwd, "config", "--get", `alias.${subcommand}`],
    {
      encoding: "utf8",
      timeout: 2_000,
    },
  );
  return result.status === 0 && result.stdout.trim().length > 0;
}

export function handlePreToolUse(input, dependencies = {}) {
  if (
    input?.hook_event_name !== "PreToolUse" ||
    input?.tool_name !== "Bash" ||
    typeof input?.tool_input?.command !== "string" ||
    typeof input?.cwd !== "string"
  ) {
    return invalidEventFinding();
  }

  return evaluateCommand(input.tool_input.command, {
    cwd: input.cwd,
    resolveBranch: dependencies.resolveBranch ?? resolveBranch,
    resolveAlias: dependencies.resolveAlias ?? resolveAlias,
  });
}

function denyOutput(finding) {
  return {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: finding.reason,
    },
  };
}

function main() {
  try {
    const input = JSON.parse(fs.readFileSync(0, "utf8"));
    const finding = handlePreToolUse(input);
    if (!finding.allowed) {
      process.stdout.write(`${JSON.stringify(denyOutput(finding))}\n`);
    }
  } catch {
    process.stdout.write(
      `${JSON.stringify(denyOutput(invalidEventFinding()))}\n`,
    );
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
