import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { runCodexSubprocess } from "./review-rule-eval-environment.mjs";
import {
  assertPatchTargetsAllowed,
  contentSha256,
  selectEvaluationRepositoryTree,
} from "./review-rule-eval-fixtures.mjs";

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const evaluationRoot = path.join(
  repoRoot,
  ".agents",
  "skills",
  "growth-team-analytics",
  "evaluations",
  "review-rules",
  "v1",
);
const mode = process.argv[2] ?? "check";
const requestedCaseIds = new Set(process.argv.slice(3));
const allowedModes = new Set(["check", "baseline", "candidate"]);
const expectedKinds = new Set(["violating", "safe", "unrelated"]);
let gitLocalEnvironmentVariables;
let subprocessEnvironment;
let evaluationRepositoryTree;
let evaluationUsesFallback;

function fail(message) {
  process.stderr.write(`review-rule-evals: ${message}\n`);
  process.exitCode = 1;
}

function sanitizeGitEnvironment(environment) {
  const sanitized = { ...environment };
  for (const variable of Object.keys(sanitized)) {
    if (variable.startsWith("GIT_")) delete sanitized[variable];
  }
  sanitized["GIT_CONFIG_GLOBAL"] = os.devNull;
  sanitized["GIT_CONFIG_NOSYSTEM"] = "1";
  return sanitized;
}

function initializeSubprocessEnvironment() {
  const result = spawnSync("git", ["rev-parse", "--local-env-vars"], {
    cwd: repoRoot,
    encoding: "utf8",
    env: process.env,
    maxBuffer: 4 * 1024 * 1024,
  });
  if (result.status !== 0) {
    throw new Error(
      `cannot discover Git local environment variables: ${result.stderr || result.stdout}`,
    );
  }
  gitLocalEnvironmentVariables = result.stdout.split(/\r?\n/u).filter(Boolean);
  if (gitLocalEnvironmentVariables.length === 0) {
    throw new Error("Git reported no local environment variables");
  }
  subprocessEnvironment = sanitizeGitEnvironment(process.env);
}

function run(command, args, options = {}) {
  return spawnSync(command, args, {
    encoding: "utf8",
    env: subprocessEnvironment,
    maxBuffer: 4 * 1024 * 1024,
    ...options,
  });
}

function loadManifest() {
  const filename = path.join(evaluationRoot, "manifest.json");
  return JSON.parse(fs.readFileSync(filename, "utf8"));
}

function validateManifest(manifest) {
  if (manifest.version !== 1) {
    throw new Error("manifest version must be 1");
  }
  if (!/^[0-9a-f]{40}$/u.test(manifest.repositoryBaseline)) {
    throw new Error("repositoryBaseline must be a full Git commit id");
  }
  if (!/^[0-9a-f]{64}$/u.test(manifest.baselineGuidanceSha256)) {
    throw new Error("baselineGuidanceSha256 must be a SHA-256 digest");
  }
  if (!Array.isArray(manifest.rules) || manifest.rules.length !== 3) {
    throw new Error("manifest must contain exactly three review rules");
  }
  if (
    !Array.isArray(manifest.candidateRuleIds) ||
    manifest.candidateRuleIds.length === 0 ||
    manifest.candidateRuleIds.length > 3
  ) {
    throw new Error("manifest must contain one to three candidate rule ids");
  }

  const ruleIds = new Set();
  const caseIds = new Set();
  for (const rule of manifest.rules) {
    if (!/^RR-0[1-3]$/u.test(rule.id) || ruleIds.has(rule.id)) {
      throw new Error(`invalid or duplicate rule id ${String(rule.id)}`);
    }
    ruleIds.add(rule.id);
    if (!Array.isArray(rule.cases) || rule.cases.length !== 3) {
      throw new Error(`${rule.id} must contain exactly three cases`);
    }

    const kinds = new Set();
    for (const evaluationCase of rule.cases) {
      if (caseIds.has(evaluationCase.id)) {
        throw new Error(`duplicate case id ${String(evaluationCase.id)}`);
      }
      caseIds.add(evaluationCase.id);
      kinds.add(evaluationCase.kind);
      if (!expectedKinds.has(evaluationCase.kind)) {
        throw new Error(
          `${evaluationCase.id} has invalid kind ${String(evaluationCase.kind)}`,
        );
      }
      const expectedFinding = evaluationCase.kind === "violating";
      if (evaluationCase.expectedFinding !== expectedFinding) {
        throw new Error(
          `${evaluationCase.id} expectedFinding must be ${String(expectedFinding)}`,
        );
      }
      const patch = path.resolve(evaluationRoot, evaluationCase.patch);
      if (
        !patch.startsWith(`${evaluationRoot}${path.sep}`) ||
        !fs.existsSync(patch)
      ) {
        throw new Error(`${evaluationCase.id} references a missing patch`);
      }
      if (!/^[0-9a-f]{64}$/u.test(evaluationCase.sha256)) {
        throw new Error(`${evaluationCase.id} must declare a SHA-256 digest`);
      }
      const patchContents = fs.readFileSync(patch, "utf8");
      if (contentSha256(patchContents) !== evaluationCase.sha256) {
        throw new Error(`${evaluationCase.id} patch does not match sha256`);
      }
      assertPatchTargetsAllowed(patchContents, evaluationCase.id);
    }

    if (
      kinds.size !== expectedKinds.size ||
      [...expectedKinds].some((kind) => !kinds.has(kind))
    ) {
      throw new Error(`${rule.id} must cover violating, safe, and unrelated`);
    }
  }
  for (const candidateRuleId of manifest.candidateRuleIds) {
    if (!ruleIds.has(candidateRuleId)) {
      throw new Error(`unknown candidate rule id ${String(candidateRuleId)}`);
    }
  }
}

function initializeFixture(guidanceFilename, patchFilename = null) {
  const fixture = fs.mkdtempSync(
    path.join(os.tmpdir(), "codex-review-rule-eval-"),
  );
  const archive = path.join(fixture, "repository-baseline.tar");
  const archiveResult = run(
    "git",
    [
      "archive",
      "--format=tar",
      `--output=${archive}`,
      evaluationRepositoryTree,
    ],
    { cwd: repoRoot },
  );
  if (archiveResult.status !== 0) {
    fs.rmSync(fixture, { recursive: true, force: true });
    throw new Error(
      `git archive failed: ${archiveResult.stderr || archiveResult.stdout}`,
    );
  }
  const extractResult = run("tar", ["-xf", archive, "-C", fixture]);
  fs.rmSync(archive);
  if (extractResult.status !== 0) {
    fs.rmSync(fixture, { recursive: true, force: true });
    throw new Error(
      `tar extraction failed: ${extractResult.stderr || extractResult.stdout}`,
    );
  }

  for (const [command, args] of [
    ["git", ["init", "--quiet"]],
    ["git", ["config", "core.hooksPath", os.devNull]],
    ["git", ["config", "user.name", "Codex Evaluation"]],
    ["git", ["config", "user.email", "codex-eval@example.invalid"]],
    ["git", ["add", "."]],
    ["git", ["commit", "--quiet", "-m", "Create evaluation baseline"]],
  ]) {
    const result = run(command, args, { cwd: fixture });
    if (result.status !== 0) {
      fs.rmSync(fixture, { recursive: true, force: true });
      throw new Error(
        `${command} ${args.join(" ")} failed: ${result.stderr || result.stdout}`,
      );
    }
  }

  fs.copyFileSync(guidanceFilename, path.join(fixture, "AGENTS.md"));

  const fixtureCommands = [
    ["git", ["add", "AGENTS.md"]],
    [
      "git",
      ["commit", "--quiet", "--allow-empty", "-m", "Set evaluation guidance"],
    ],
  ];
  if (patchFilename !== null) {
    fixtureCommands.push(
      ["git", ["apply", "--check", "--unidiff-zero", patchFilename]],
      ["git", ["apply", "--unidiff-zero", patchFilename]],
    );
  }
  fixtureCommands.push(["git", ["diff", "--check"]]);

  for (const [command, args] of fixtureCommands) {
    const result = run(command, args, { cwd: fixture });
    if (result.status !== 0) {
      fs.rmSync(fixture, { recursive: true, force: true });
      throw new Error(
        `${command} ${args.join(" ")} failed: ${result.stderr || result.stdout}`,
      );
    }
  }

  return fixture;
}

function checkGitEnvironmentIsolation() {
  const regressionRoot = fs.mkdtempSync(
    path.join(os.tmpdir(), "codex-review-rule-env-"),
  );
  const externalConfig = path.join(regressionRoot, "external.gitconfig");
  const hostileTemplate = path.join(regressionRoot, "hostile-template");
  const hostileHooks = path.join(hostileTemplate, "hooks");
  const hookSentinel = path.join(regressionRoot, "hook-executed");
  const externalConfigContents =
    "[user]\n\tname = External Sentinel\n\temail = external@example.invalid\n";
  fs.writeFileSync(externalConfig, externalConfigContents);
  fs.mkdirSync(hostileHooks, { recursive: true });
  fs.writeFileSync(
    path.join(hostileHooks, "pre-commit"),
    `#!/bin/sh\nprintf executed > '${hookSentinel}'\n`,
    { mode: 0o755 },
  );

  const hostileEnvironment = { ...process.env };
  for (const variable of gitLocalEnvironmentVariables) {
    hostileEnvironment[variable] = "inherited-evaluation-sentinel";
  }
  hostileEnvironment["GIT_CONFIG"] = externalConfig;
  hostileEnvironment["GIT_TEMPLATE_DIR"] = hostileTemplate;

  const previousEnvironment = subprocessEnvironment;
  let fixture;
  try {
    subprocessEnvironment = sanitizeGitEnvironment(hostileEnvironment);
    for (const variable of gitLocalEnvironmentVariables) {
      if (Object.hasOwn(subprocessEnvironment, variable)) {
        throw new Error(`fixture environment retains ${variable}`);
      }
    }
    const retainedGitVariables = Object.keys(subprocessEnvironment).filter(
      (variable) =>
        variable.startsWith("GIT_") &&
        variable !== "GIT_CONFIG_GLOBAL" &&
        variable !== "GIT_CONFIG_NOSYSTEM",
    );
    if (retainedGitVariables.length > 0) {
      throw new Error(
        `fixture environment retains ${retainedGitVariables.join(", ")}`,
      );
    }
    if (
      subprocessEnvironment["GIT_CONFIG_GLOBAL"] !== os.devNull ||
      subprocessEnvironment["GIT_CONFIG_NOSYSTEM"] !== "1"
    ) {
      throw new Error("fixture environment retains host Git configuration");
    }

    fixture = initializeFixture(
      path.join(evaluationRoot, "baseline-AGENTS.md"),
    );

    const gitDirectory = run("git", ["rev-parse", "--absolute-git-dir"], {
      cwd: fixture,
    });
    if (gitDirectory.status !== 0) {
      throw new Error(
        `cannot resolve fixture Git directory: ${gitDirectory.stderr || gitDirectory.stdout}`,
      );
    }
    const resolvedFixture = fs.realpathSync(fixture);
    const resolvedGitDirectory = fs.realpathSync(gitDirectory.stdout.trim());
    const resolvedLocalConfig = fs.realpathSync(
      path.join(resolvedGitDirectory, "config"),
    );
    for (const resolvedPath of [resolvedGitDirectory, resolvedLocalConfig]) {
      if (
        resolvedPath !== resolvedFixture &&
        !resolvedPath.startsWith(`${resolvedFixture}${path.sep}`)
      ) {
        throw new Error(
          `fixture Git state escaped the temporary repository: ${resolvedPath}`,
        );
      }
    }

    const fixtureIdentity = run(
      "git",
      ["config", "--local", "--get", "user.name"],
      { cwd: fixture },
    );
    if (
      fixtureIdentity.status !== 0 ||
      fixtureIdentity.stdout.trim() !== "Codex Evaluation"
    ) {
      throw new Error("fixture identity was not written to local Git config");
    }
    if (fs.readFileSync(externalConfig, "utf8") !== externalConfigContents) {
      throw new Error("fixture Git commands mutated inherited GIT_CONFIG");
    }
    if (
      fs.existsSync(hookSentinel) ||
      fs.existsSync(path.join(fixture, ".git", "hooks", "pre-commit"))
    ) {
      throw new Error("fixture Git commands inherited or ran template hooks");
    }
  } finally {
    subprocessEnvironment = previousEnvironment;
    if (fixture) fs.rmSync(fixture, { recursive: true, force: true });
    fs.rmSync(regressionRoot, { recursive: true, force: true });
  }
}

function checkGuidanceSnapshots(manifest) {
  const baseline = fs.readFileSync(
    path.join(evaluationRoot, "baseline-AGENTS.md"),
    "utf8",
  );
  const candidate = fs.readFileSync(
    path.join(evaluationRoot, "candidate-AGENTS.md"),
    "utf8",
  );
  const installed = fs.readFileSync(path.join(repoRoot, "AGENTS.md"), "utf8");
  if (contentSha256(baseline) !== manifest.baselineGuidanceSha256) {
    throw new Error("baseline guidance does not match baselineGuidanceSha256");
  }
  if (!evaluationUsesFallback) {
    const pinnedBaseline = run(
      "git",
      ["show", `${manifest.repositoryBaseline}:AGENTS.md`],
      { cwd: repoRoot },
    );
    if (pinnedBaseline.status !== 0) {
      throw new Error(
        `cannot read pinned baseline guidance: ${pinnedBaseline.stderr || pinnedBaseline.stdout}`,
      );
    }
    if (baseline !== pinnedBaseline.stdout) {
      throw new Error(
        "baseline guidance must match AGENTS.md at repositoryBaseline",
      );
    }
  } else {
    process.stdout.write(
      "Pinned Git baseline unavailable in shallow checkout; verified baseline guidance and patch digests. Patch applicability remains pinned-baseline validation.\n",
    );
  }
  if (baseline.includes("## Code Review Rules")) {
    throw new Error(
      "baseline guidance must not contain candidate review rules",
    );
  }
  for (const ruleId of manifest.candidateRuleIds) {
    if (!candidate.includes(`### ${ruleId}`)) {
      throw new Error(`candidate guidance is missing ${ruleId}`);
    }
  }
  for (const ruleId of ["RR-01", "RR-02", "RR-03"]) {
    if (
      !manifest.candidateRuleIds.includes(ruleId) &&
      candidate.includes(`### ${ruleId}`)
    ) {
      throw new Error(`candidate guidance unexpectedly includes ${ruleId}`);
    }
  }
  if (candidate !== installed) {
    throw new Error(
      "candidate guidance must match the installed root AGENTS.md",
    );
  }
}

function checkEvaluationSet(manifest) {
  const guidance = path.join(evaluationRoot, "baseline-AGENTS.md");
  let checked = 0;
  for (const rule of manifest.rules) {
    for (const evaluationCase of rule.cases) {
      const fixture = initializeFixture(
        guidance,
        path.join(evaluationRoot, evaluationCase.patch),
      );
      fs.rmSync(fixture, { recursive: true, force: true });
      checked += 1;
    }
  }
  process.stdout.write(
    `Review-rule evaluation set valid: ${String(manifest.rules.length)} rules, ${String(checked)} patches.\n`,
  );
}

function runEvaluation(manifest, evaluationMode) {
  const knownCaseIds = new Set(
    manifest.rules.flatMap((rule) =>
      rule.cases.map((evaluationCase) => evaluationCase.id),
    ),
  );
  for (const requestedCaseId of requestedCaseIds) {
    if (!knownCaseIds.has(requestedCaseId)) {
      throw new Error(`unknown requested case id ${requestedCaseId}`);
    }
  }

  const guidance = path.join(evaluationRoot, `${evaluationMode}-AGENTS.md`);
  for (const rule of manifest.rules) {
    for (const evaluationCase of rule.cases) {
      if (
        requestedCaseIds.size > 0 &&
        !requestedCaseIds.has(evaluationCase.id)
      ) {
        continue;
      }
      const fixture = initializeFixture(
        guidance,
        path.join(evaluationRoot, evaluationCase.patch),
      );
      try {
        const result = runCodexSubprocess(
          "codex",
          [
            "--sandbox",
            "read-only",
            "--ask-for-approval",
            "never",
            "review",
            "--uncommitted",
          ],
          {
            cwd: fixture,
            timeout: 180_000,
            environment: subprocessEnvironment,
          },
        );
        process.stdout.write(
          `\n=== ${evaluationMode} ${evaluationCase.id} ===\n`,
        );
        process.stdout.write(result.stdout);
        if (result.status !== 0) {
          process.stderr.write(result.stderr);
          throw new Error(
            `${evaluationCase.id} review exited with ${String(result.status)}`,
          );
        }
      } finally {
        fs.rmSync(fixture, { recursive: true, force: true });
      }
    }
  }
}

if (!allowedModes.has(mode)) {
  fail(`mode must be one of ${[...allowedModes].join(", ")}`);
} else {
  try {
    initializeSubprocessEnvironment();
    const manifest = loadManifest();
    validateManifest(manifest);
    const baselineObject = run(
      "git",
      ["cat-file", "-e", `${manifest.repositoryBaseline}^{tree}`],
      { cwd: repoRoot },
    );
    const shallowRepository = run(
      "git",
      ["rev-parse", "--is-shallow-repository"],
      { cwd: repoRoot },
    );
    if (shallowRepository.status !== 0) {
      throw new Error(
        `cannot determine whether repository is shallow: ${shallowRepository.stderr || shallowRepository.stdout}`,
      );
    }
    const repositorySelection = selectEvaluationRepositoryTree({
      baselineAvailable: baselineObject.status === 0,
      isShallow: shallowRepository.stdout.trim() === "true",
      mode,
      repositoryBaseline: manifest.repositoryBaseline,
    });
    evaluationRepositoryTree = repositorySelection.tree;
    evaluationUsesFallback = repositorySelection.fallback;
    checkGuidanceSnapshots(manifest);
    if (mode === "check" && requestedCaseIds.size > 0) {
      throw new Error("case filters are only valid for live evaluations");
    }
    if (mode === "check") {
      checkGitEnvironmentIsolation();
      if (evaluationUsesFallback) {
        process.stdout.write(
          `Review-rule evaluation metadata valid: ${String(manifest.rules.length)} rules, 9 pinned patches.\n`,
        );
      } else {
        checkEvaluationSet(manifest);
      }
    } else if (process.env["CODEX_REVIEW_EVAL_EGRESS"] !== "approved") {
      throw new Error(
        "live evaluation sends the pinned tracked snapshot and synthetic patches to OpenAI Codex; rerun with CODEX_REVIEW_EVAL_EGRESS=approved after explicit authorization",
      );
    } else runEvaluation(manifest, mode);
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
}
