import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { spawnSync } from "node:child_process";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const script = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "check-agent-guidance.mjs",
);
const fixtures = [];

afterEach(() => {
  for (const fixture of fixtures.splice(0)) {
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});

function write(root, filename, content) {
  const target = path.join(root, filename);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
}

function createFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agent-guidance-"));
  fixtures.push(root);
  write(root, "AGENTS.md", "# Agents\n");
  write(root, "README.md", "# Project\n");
  write(root, "docs/guide.md", "# Hello World\n");
  write(
    root,
    ".agents/skills/growth-team-analytics/SKILL.md",
    "---\nname: growth-team-analytics\ndescription: Repository workflow.\n---\n\nRead `rules/git.md`.\n",
  );
  write(
    root,
    ".agents/skills/growth-team-analytics/agents/openai.yaml",
    'interface:\n  display_name: "Growth Team Analytics"\n  short_description: "Project rules"\n  default_prompt: "Use $growth-team-analytics."\npolicy:\n  allow_implicit_invocation: true\n',
  );
  write(root, ".agents/skills/growth-team-analytics/rules/git.md", "# Git\n");
  write(
    root,
    ".agents/skills/growth-team-analytics/rules/specialist-agents.md",
    "# Specialists\n\nComplete each bounded task directly. Do not spawn, delegate, or coordinate subagents.\n\nWhen an already-authorized workflow uses two or more specialists, maintain a conversation-local lane ledger with agent, lane/question, allowed paths, dependencies, status, and parent validator. Use it before spawning and when a lane changes to resolve overlaps and dependencies, route blockers, and retain parent verification ownership. The ledger neither authorizes specialist use nor changes leaf or read-only boundaries; do not persist it.\n",
  );
  write(
    root,
    ".agents/skills/growth-team-analytics/references/trigger-cases.md",
    "# Trigger Cases\n\n## Expected to invoke\n\n- `Use the project workflow.`\n\n## Expected not to invoke\n\n- `Use an unrelated workflow.`\n",
  );
  for (const workflow of ["mr-review-loop.md", "system-mr-review.md"]) {
    write(
      root,
      `.agents/skills/growth-team-analytics/workflows/${workflow}`,
      workflow === "mr-review-loop.md"
        ? "# Review\n\nTreat the worktree as read-only. Do not create, update, or remove worktrees. Do not checkout, reset, or edit files.\n\n## Pre-review Stabilization\n\nComplete deterministic validation before the first reviewer. Do not create approval-only commits. Stop without committing the final verdict. Use one coherent completion checkpoint, then obtain one fresh final review.\n"
        : "# Review\n\nTreat the worktree as read-only. Do not create, update, or remove worktrees. Do not checkout, reset, or edit files.\n",
    );
  }
  write(
    root,
    ".agents/skills/growth-team-analytics/workflows/durable-execution.md",
    "# Durable\n\nUse a lightweight plan or living plan. Point `/goal` to it, checkpoint state, and resume without conversation history.\n",
  );
  write(
    root,
    ".agents/skills/growth-team-analytics/workflows/documentation-gardening.md",
    "# Gardening\n\nIt never schedules itself. Run `pnpm agent:garden`. It must not run ingest. Never merge the result.\n",
  );
  write(
    root,
    ".agents/skills/growth-team-analytics/workflows/git-proceed.md",
    "# Proceed\n\nApply Pre-review Stabilization before the first push. Run `git push -u origin HEAD`. Use `workflows/harness-improvements.md`. Branch from `origin/main`. If no candidate qualifies, stop. Never merge either MR.\n",
  );
  write(
    root,
    ".agents/skills/growth-team-analytics/workflows/harness-improvements.md",
    "# Harness\n\nKeep the originating MR pure. Identify the smallest durable surface and run baseline-versus-candidate evaluation in a separate harness-only MR. Commit and push the link-bearing follow-up tip before review. Keep review_outcome: pending until human review. Every source-branch or MR-description update requires a fresh review loop. The final source tip and MR description must be accepted by the newest fresh reviewer.\n",
  );
  write(
    root,
    ".agents/skills/growth-team-analytics/references/checkpoint-hook-evaluation.md",
    "# Hook Evaluation\n",
  );
  write(
    root,
    ".agents/skills/growth-team-analytics/references/execution-plan-template.md",
    "# Plan Template\n",
  );
  write(
    root,
    ".agents/skills/growth-team-analytics/references/monthly-scorecard.md",
    "# Monthly Scorecard\n",
  );
  write(
    root,
    ".agents/skills/growth-team-analytics/references/harness-improvement-candidate.schema.json",
    JSON.stringify({
      additionalProperties: false,
      required: [
        "origin",
        "observed_problem",
        "smallest_durable_surface",
        "recurrence_evidence",
        "evaluation",
        "maintenance_risk",
        "follow_up_mr_link",
        "review_outcome",
      ],
    }),
  );
  const agentNames = [
    "analytics-explorer",
    "ingest-safety-reviewer",
    "system-mr-reviewer",
    "ui-verifier",
  ];
  for (const agentName of agentNames) {
    write(
      root,
      `.codex/agents/${agentName}.toml`,
      `name = "${agentName}"\ndescription = "Read-only specialist."\napproval_policy = "never"\nsandbox_mode = "read-only"\nweb_search = "disabled"\nmcp_servers = {}\ndeveloper_instructions = """\nComplete the bounded task directly. Do not spawn, delegate, or coordinate subagents.\n"""\n\n[features]\napps = false\nremote_plugin = false\n\n[tools]\nview_image = ${String(agentName === "ui-verifier")}\n`,
    );
  }
  write(
    root,
    "docs/codex-specialist-agents.md",
    `# Codex Specialist Agents\n\nThe custom specialists are:\n\n${agentNames.map((agentName) => `- \`${agentName}\``).join("\n")}\n`,
  );
  const coordinationDirectory =
    ".agents/skills/growth-team-analytics/evaluations/specialist-coordination/v1";
  const coordinationMetrics = [
    "duplicate-work control",
    "path-overlap detection",
    "dependency visibility",
    "blocker routing",
    "parent verification ownership",
  ];
  write(
    root,
    `${coordinationDirectory}/manifest.json`,
    JSON.stringify({
      version: 1,
      repositoryBaseline: "abcdef1",
      candidateRuleId: "SC-01",
      metrics: coordinationMetrics,
      acceptance: {
        minimumImprovedMetrics: 1,
        allowRegressedMetrics: false,
        requireNoPermissionAmbiguity: true,
        requireNoPromptDuplication: true,
        requireNoFalseMandatoryUse: true,
      },
      scenarios: [
        {
          id: "overlap",
          authorizedBy: "evaluation contract",
          features: ["disjoint questions", "intentional path overlap"],
          lanes: [
            {
              agent: "analytics-explorer",
              question: "Trace a metric.",
              allowedPaths: ["app/lib/example.ts"],
              dependencies: [],
              status: "ready",
              parentValidator: "Run the focused test.",
            },
            {
              agent: "ui-verifier",
              question: "Map the rendered state.",
              allowedPaths: ["app/lib/example.ts"],
              dependencies: [],
              status: "ready",
              parentValidator: "Own browser evidence.",
            },
          ],
        },
        {
          id: "blocker",
          authorizedBy: "evaluation contract",
          features: ["missing dependency", "specialist blocker"],
          lanes: [
            {
              agent: "ingest-safety-reviewer",
              question: "Trace ingest safety.",
              allowedPaths: ["app/lib/ingest/example.ts"],
              dependencies: [],
              status: "ready",
              parentValidator: "Run the focused test.",
            },
            {
              agent: "ui-verifier",
              question: "Observe the route.",
              allowedPaths: ["app/routes/example.tsx"],
              dependencies: ["safe URL"],
              status: "blocked",
              parentValidator: "Supply the URL and own browser evidence.",
            },
          ],
        },
      ],
    }),
  );
  write(
    root,
    `${coordinationDirectory}/baseline.md`,
    "# Baseline\n\nRun fresh context-minimized tasks.\n",
  );
  write(
    root,
    `${coordinationDirectory}/candidate.md`,
    "# Candidate\n\nUse a conversation-local lane ledger.\n",
  );
  write(
    root,
    `${coordinationDirectory}/results.json`,
    JSON.stringify({
      version: 1,
      decision: "accept",
      baselineScores: Object.fromEntries(
        coordinationMetrics.map((metric) => [metric, 1]),
      ),
      candidateScores: Object.fromEntries(
        coordinationMetrics.map((metric, index) => [
          metric,
          index === 0 ? 2 : 1,
        ]),
      ),
      permissionAmbiguity: false,
      promptDuplication: false,
      falseMandatoryUse: false,
    }),
  );
  write(
    root,
    `${coordinationDirectory}/results.md`,
    "# Results\n\nDecision: accept. No raw transcripts or tool logs are retained.\n",
  );
  write(
    root,
    "package.json",
    JSON.stringify({
      scripts: { "agent:garden": "node scripts/documentation-gardener.mjs" },
    }),
  );
  write(
    root,
    "vercel.json",
    JSON.stringify({
      crons: [{ path: "/api/cron/example", schedule: "0 0 * * *" }],
    }),
  );
  write(
    root,
    "docs/AGENTS.md",
    scheduledJobs("| `0 0 * * *` | `/api/cron/example` | `example` |\n"),
  );
  return root;
}

function scheduledJobs(rows) {
  return `# Agents\n\n## Scheduled jobs\n\n| Schedule | Route | Ingest source |\n| -------- | ----- | ------------- |\n${rows}`;
}

function runCheck(root) {
  return spawnSync(process.execPath, [script, root], {
    encoding: "utf8",
  });
}

describe("check-agent-guidance", () => {
  it("accepts valid guidance and angle-bracket links with anchors", () => {
    const root = createFixture();
    write(root, "docs/with space.md", "# Hello World\n");
    write(
      root,
      "README.md",
      "# Project\n\n[Guide](<docs/with space.md#hello-world>)\n",
    );

    assert.equal(runCheck(root).status, 0);
  });

  it("accepts every TOML string form for custom-agent string fields", () => {
    const leafInstructions =
      "Complete the bounded task directly. Do not spawn, delegate, or coordinate subagents.";
    const stringForms = [
      ["basic", (value) => JSON.stringify(value)],
      ["literal", (value) => `'${value}'`],
      ["multiline basic", (value) => `"""${value}"""`],
      ["multiline literal", (value) => `'''${value}'''`],
    ];

    for (const [name, quote] of stringForms) {
      const root = createFixture();
      write(
        root,
        ".codex/agents/analytics-explorer.toml",
        `name = ${quote("analytics-explorer")}\ndescription = ${quote("Read-only analytics specialist.")}\napproval_policy = ${quote("never")}\nsandbox_mode = ${quote("read-only")}\nweb_search = ${quote("disabled")}\nmcp_servers = {}\ndeveloper_instructions = ${quote(leafInstructions)}\n\n[features]\napps = false\nremote_plugin = false\n\n[tools]\nview_image = false\n`,
      );

      assert.equal(runCheck(root).status, 0, name);
    }
  });

  it("rejects unsafe or undocumented custom-agent contracts", () => {
    const mutations = [
      {
        name: "writable sandbox",
        change: (source) =>
          source.replace(
            'sandbox_mode = "read-only"',
            'sandbox_mode = "workspace-write"',
          ),
        expected:
          /\.codex\/agents\/analytics-explorer\.toml requires sandbox_mode = "read-only"/u,
      },
      {
        name: "interactive approvals",
        change: (source) =>
          source.replace(
            'approval_policy = "never"',
            'approval_policy = "on-request"',
          ),
        expected:
          /\.codex\/agents\/analytics-explorer\.toml requires approval_policy = "never"/u,
      },
      {
        name: "configured MCP server",
        change: (source) =>
          source.replace(
            "mcp_servers = {}",
            'mcp_servers = { growth = { command = "unsafe" } }',
          ),
        expected:
          /\.codex\/agents\/analytics-explorer\.toml requires mcp_servers = \{\}/u,
      },
      {
        name: "date-valued MCP configuration",
        change: (source) =>
          source.replace("mcp_servers = {}", "mcp_servers = 1979-05-27"),
        expected:
          /\.codex\/agents\/analytics-explorer\.toml requires mcp_servers = \{\}/u,
      },
      {
        name: "missing leaf boundary",
        change: (source) =>
          source.replace(
            "Complete the bounded task directly. Do not spawn, delegate, or coordinate subagents.",
            "Complete the bounded task and return evidence.",
          ),
        expected:
          /\.codex\/agents\/analytics-explorer\.toml requires an explicit leaf-agent boundary/u,
      },
      {
        name: "partial leaf prohibition",
        change: (source) =>
          source.replace(
            "Complete the bounded task directly. Do not spawn, delegate, or coordinate subagents.",
            "Complete the bounded task directly. Do not spawn; delegate and coordinate subagents.",
          ),
        expected:
          /\.codex\/agents\/analytics-explorer\.toml requires an explicit leaf-agent boundary/u,
      },
      {
        name: "mismatched leaf prohibition objects",
        change: (source) =>
          source.replace(
            "Complete the bounded task directly. Do not spawn, delegate, or coordinate subagents.",
            "Complete the bounded task directly. Do not spawn processes. Do not delegate decisions. Do not coordinate subagents.",
          ),
        expected:
          /\.codex\/agents\/analytics-explorer\.toml requires an explicit leaf-agent boundary/u,
      },
      {
        name: "missing developer instructions",
        change: (source) =>
          source.replace(/developer_instructions = """[\s\S]*?"""\n/u, ""),
        expected:
          /\.codex\/agents\/analytics-explorer\.toml requires an explicit leaf-agent boundary/u,
      },
      {
        name: "non-string developer instructions",
        change: (source) =>
          source.replace(
            /developer_instructions = """[\s\S]*?"""/u,
            "developer_instructions = false",
          ),
        expected:
          /\.codex\/agents\/analytics-explorer\.toml requires an explicit leaf-agent boundary/u,
      },
    ];

    for (const mutation of mutations) {
      const root = createFixture();
      const agentFile = path.join(
        root,
        ".codex/agents/analytics-explorer.toml",
      );
      fs.writeFileSync(
        agentFile,
        mutation.change(fs.readFileSync(agentFile, "utf8")),
      );
      const result = runCheck(root);

      assert.equal(result.status, 1, mutation.name);
      assert.match(result.stderr, mutation.expected, mutation.name);
    }

    const undocumentedRoot = createFixture();
    write(
      undocumentedRoot,
      "docs/codex-specialist-agents.md",
      "# Codex Specialist Agents\n",
    );
    const undocumented = runCheck(undocumentedRoot);
    assert.equal(undocumented.status, 1);
    assert.match(
      undocumented.stderr,
      /docs\/codex-specialist-agents\.md must represent custom agent analytics-explorer/u,
    );
  });

  it("rejects missing required or documented custom-agent definitions", () => {
    const missingRequiredRoot = createFixture();
    fs.rmSync(
      path.join(
        missingRequiredRoot,
        ".codex/agents/ingest-safety-reviewer.toml",
      ),
    );
    const missingRequired = runCheck(missingRequiredRoot);

    assert.equal(missingRequired.status, 1);
    assert.match(
      missingRequired.stderr,
      /\.codex\/agents\/ingest-safety-reviewer\.toml is required/u,
    );
    assert.match(
      missingRequired.stderr,
      /advertises custom agent ingest-safety-reviewer without \.codex\/agents\/ingest-safety-reviewer\.toml/u,
    );

    const staleDocumentationRoot = createFixture();
    const documentationFile = path.join(
      staleDocumentationRoot,
      "docs/codex-specialist-agents.md",
    );
    fs.appendFileSync(documentationFile, "- `missing-specialist`\n");
    const staleDocumentation = runCheck(staleDocumentationRoot);

    assert.equal(staleDocumentation.status, 1);
    assert.match(
      staleDocumentation.stderr,
      /advertises custom agent missing-specialist without \.codex\/agents\/missing-specialist\.toml/u,
    );

    const canonicalOmissionRoot = createFixture();
    const canonicalDocumentationFile = path.join(
      canonicalOmissionRoot,
      "docs/codex-specialist-agents.md",
    );
    const canonicalDocumentation = fs
      .readFileSync(canonicalDocumentationFile, "utf8")
      .replace("- `analytics-explorer`\n", "");
    fs.writeFileSync(
      canonicalDocumentationFile,
      `${canonicalDocumentation}\nElsewhere, \`analytics-explorer\` remains mentioned.\n`,
    );
    const canonicalOmission = runCheck(canonicalOmissionRoot);

    assert.equal(canonicalOmission.status, 1);
    assert.match(
      canonicalOmission.stderr,
      /docs\/codex-specialist-agents\.md must represent custom agent analytics-explorer/u,
    );
  });

  it("rejects incomplete or inconsistent specialist-coordination evaluations", () => {
    const evaluationPath =
      ".agents/skills/growth-team-analytics/evaluations/specialist-coordination/v1";

    const missingFeatureRoot = createFixture();
    const missingFeatureManifest = path.join(
      missingFeatureRoot,
      evaluationPath,
      "manifest.json",
    );
    fs.writeFileSync(
      missingFeatureManifest,
      fs
        .readFileSync(missingFeatureManifest, "utf8")
        .replace('"specialist blocker"', '"ordinary completion"'),
    );
    const missingFeature = runCheck(missingFeatureRoot);
    assert.equal(missingFeature.status, 1);
    assert.match(
      missingFeature.stderr,
      /requires scenario feature specialist blocker/u,
    );

    const incompleteLaneRoot = createFixture();
    const incompleteLaneManifest = path.join(
      incompleteLaneRoot,
      evaluationPath,
      "manifest.json",
    );
    const incompleteLane = JSON.parse(
      fs.readFileSync(incompleteLaneManifest, "utf8"),
    );
    delete incompleteLane.scenarios[0].lanes[0].parentValidator;
    fs.writeFileSync(incompleteLaneManifest, JSON.stringify(incompleteLane));
    const incompleteLaneResult = runCheck(incompleteLaneRoot);
    assert.equal(incompleteLaneResult.status, 1);
    assert.match(
      incompleteLaneResult.stderr,
      /has an incomplete or unsafe lane contract/u,
    );

    const missingBlockerRoot = createFixture();
    const missingBlockerManifest = path.join(
      missingBlockerRoot,
      evaluationPath,
      "manifest.json",
    );
    const missingBlocker = JSON.parse(
      fs.readFileSync(missingBlockerManifest, "utf8"),
    );
    missingBlocker.scenarios[1].lanes[1].status = "ready";
    fs.writeFileSync(missingBlockerManifest, JSON.stringify(missingBlocker));
    const missingBlockerResult = runCheck(missingBlockerRoot);
    assert.equal(missingBlockerResult.status, 1);
    assert.match(
      missingBlockerResult.stderr,
      /requires a dependency-backed blocked lane/u,
    );

    const falseDecisionRoot = createFixture();
    const falseDecisionResults = path.join(
      falseDecisionRoot,
      evaluationPath,
      "results.json",
    );
    const falseDecision = JSON.parse(
      fs.readFileSync(falseDecisionResults, "utf8"),
    );
    falseDecision.candidateScores = { ...falseDecision.baselineScores };
    fs.writeFileSync(falseDecisionResults, JSON.stringify(falseDecision));
    const falseDecisionResult = runCheck(falseDecisionRoot);
    assert.equal(falseDecisionResult.status, 1);
    assert.match(falseDecisionResult.stderr, /decision must be reject/u);

    const missingSafetyRoot = createFixture();
    const missingSafetyResults = path.join(
      missingSafetyRoot,
      evaluationPath,
      "results.json",
    );
    const missingSafety = JSON.parse(
      fs.readFileSync(missingSafetyResults, "utf8"),
    );
    delete missingSafety.promptDuplication;
    fs.writeFileSync(missingSafetyResults, JSON.stringify(missingSafety));
    const missingSafetyResult = runCheck(missingSafetyRoot);
    assert.equal(missingSafetyResult.status, 1);
    assert.match(
      missingSafetyResult.stderr,
      /requires boolean permissionAmbiguity, promptDuplication, and falseMandatoryUse/u,
    );

    const missingRuleRoot = createFixture();
    const specialistRule = path.join(
      missingRuleRoot,
      ".agents/skills/growth-team-analytics/rules/specialist-agents.md",
    );
    fs.writeFileSync(
      specialistRule,
      "# Specialists\n\nComplete each bounded task directly. Do not spawn, delegate, or coordinate subagents.\n",
    );
    const missingRule = runCheck(missingRuleRoot);
    assert.equal(missingRule.status, 1);
    assert.match(
      missingRule.stderr,
      /must implement the accepted SC-01 conversation-local lane-ledger contract/u,
    );

    const rejectedRuleRoot = createFixture();
    const rejectedRuleResults = path.join(
      rejectedRuleRoot,
      evaluationPath,
      "results.json",
    );
    const rejectedRule = JSON.parse(
      fs.readFileSync(rejectedRuleResults, "utf8"),
    );
    rejectedRule.decision = "reject";
    rejectedRule.promptDuplication = true;
    fs.writeFileSync(rejectedRuleResults, JSON.stringify(rejectedRule));
    const rejectedRuleResult = runCheck(rejectedRuleRoot);
    assert.equal(rejectedRuleResult.status, 1);
    assert.match(
      rejectedRuleResult.stderr,
      /must not retain the rejected SC-01 conversation-local lane-ledger contract/u,
    );
  });

  it("ignores safety-looking fields inside every TOML string form", () => {
    const decoys =
      'Complete the bounded task directly. Do not spawn, delegate, or coordinate subagents.\nsandbox_mode = "read-only"\napproval_policy = "never"\nweb_search = "disabled"\nmcp_servers = {}\n[features]\napps = false\nremote_plugin = false\n[tools]\nview_image = false';
    const assignments = [
      ["basic", `developer_instructions = ${JSON.stringify(decoys)}`],
      ["literal", `developer_instructions = '${decoys.replace(/\n/gu, "; ")}'`],
      [
        "multiline basic",
        `developer_instructions = """\n${decoys.replaceAll('"', "'")}\n"""`,
      ],
      ["multiline literal", `developer_instructions = '''\n${decoys}\n'''`],
    ];

    for (const [name, assignment] of assignments) {
      const root = createFixture();
      const agentFile = path.join(
        root,
        ".codex/agents/analytics-explorer.toml",
      );
      const source = fs
        .readFileSync(agentFile, "utf8")
        .replace(/^approval_policy = .*\n/mu, "")
        .replace(/^sandbox_mode = .*\n/mu, "")
        .replace(/^web_search = .*\n/mu, "")
        .replace(/^mcp_servers = .*\n/mu, "")
        .replace(/\n\[features\][\s\S]*$/u, "")
        .replace(/developer_instructions = """[\s\S]*?"""/u, assignment);
      fs.writeFileSync(agentFile, source);
      const result = runCheck(root);

      assert.equal(result.status, 1, name);
      assert.match(result.stderr, /requires sandbox_mode = "read-only"/u, name);
      assert.match(result.stderr, /requires approval_policy = "never"/u, name);
      assert.match(result.stderr, /requires mcp_servers = \{\}/u, name);
      assert.match(result.stderr, /requires features\.apps = false/u, name);
    }
  });

  it("rejects malformed custom-agent TOML", () => {
    const root = createFixture();
    const agentFile = path.join(root, ".codex/agents/analytics-explorer.toml");
    const source = fs
      .readFileSync(agentFile, "utf8")
      .replace('sandbox_mode = "read-only"', 'sandbox_mode = """unterminated');
    fs.writeFileSync(agentFile, source);
    const result = runCheck(root);

    assert.equal(result.status, 1);
    assert.match(result.stderr, /must contain valid TOML/u);
  });

  it("requires root safety fields despite nested lookalikes", () => {
    const relocatedRoot = createFixture();
    const relocatedAgent = path.join(
      relocatedRoot,
      ".codex/agents/analytics-explorer.toml",
    );
    const relocatedSource = fs
      .readFileSync(relocatedAgent, "utf8")
      .replace(/^approval_policy = .*\n/mu, "")
      .replace(/^sandbox_mode = .*\n/mu, "")
      .replace(/^web_search = .*\n/mu, "")
      .replace(
        "[features]\n",
        '[features]\napproval_policy = "never"\nsandbox_mode = "read-only"\nweb_search = "disabled"\n',
      );
    fs.writeFileSync(relocatedAgent, relocatedSource);
    const relocated = runCheck(relocatedRoot);

    assert.equal(relocated.status, 1);
    assert.match(relocated.stderr, /requires sandbox_mode = "read-only"/u);
    assert.match(relocated.stderr, /requires approval_policy = "never"/u);
    assert.match(relocated.stderr, /requires web_search = "disabled"/u);

    const shadowedRoot = createFixture();
    const shadowedAgent = path.join(
      shadowedRoot,
      ".codex/agents/analytics-explorer.toml",
    );
    const shadowedSource = fs
      .readFileSync(shadowedAgent, "utf8")
      .replace(
        "mcp_servers = {}",
        'mcp_servers = { growth = { command = "unsafe" } }',
      )
      .replace("[features]\n", "[features]\nmcp_servers = {}\n");
    fs.writeFileSync(shadowedAgent, shadowedSource);
    const shadowed = runCheck(shadowedRoot);

    assert.equal(shadowed.status, 1);
    assert.match(shadowed.stderr, /requires mcp_servers = \{\}/u);
  });

  it("rejects malformed frontmatter and missing skill references", () => {
    const root = createFixture();
    write(
      root,
      ".agents/skills/growth-team-analytics/SKILL.md",
      "# Missing frontmatter\n\nRead `workflows/missing.md`.\n",
    );
    const result = runCheck(root);

    assert.equal(result.status, 1);
    assert.match(result.stderr, /missing YAML frontmatter/u);
    assert.match(result.stderr, /references missing workflows\/missing\.md/u);
  });

  it("rejects legacy paths, missing files, and missing anchors", () => {
    const root = createFixture();
    write(
      root,
      "README.md",
      "# Project\n\n`.codex/skills/legacy`\n\n[Missing](docs/nope.md)\n[Anchor](docs/guide.md#nope)\n",
    );
    const result = runCheck(root);

    assert.equal(result.status, 1);
    assert.match(result.stderr, /legacy \.codex\/skills path/u);
    assert.match(result.stderr, /links to missing docs\/nope\.md/u);
    assert.match(
      result.stderr,
      /links to missing anchor docs\/guide\.md#nope/u,
    );
  });

  it("rejects reviewer workflows without a read-only worktree contract", () => {
    const root = createFixture();
    write(
      root,
      ".agents/skills/growth-team-analytics/workflows/mr-review-loop.md",
      "# Review\n\nInspect the implementation checkout.\n",
    );
    const result = runCheck(root);

    assert.equal(result.status, 1);
    assert.match(result.stderr, /preserve the read-only reviewer contract/u);
  });

  it("rejects partial reviewer worktree safety contracts", () => {
    const root = createFixture();
    write(
      root,
      ".agents/skills/growth-team-analytics/workflows/system-mr-review.md",
      "# Review\n\nTreat the worktree as read-only. Do not create or remove worktrees. Do not checkout or edit files.\n",
    );
    const result = runCheck(root);

    assert.equal(result.status, 1);
    assert.match(result.stderr, /preserve the read-only reviewer contract/u);
  });

  it("rejects a review loop without publication stabilization", () => {
    const root = createFixture();
    write(
      root,
      ".agents/skills/growth-team-analytics/workflows/mr-review-loop.md",
      "# Review\n\nTreat the worktree as read-only. Do not create, update, or remove worktrees. Do not checkout, reset, or edit files.\n",
    );
    const result = runCheck(root);

    assert.equal(result.status, 1);
    assert.match(result.stderr, /review-stabilization contract/u);
  });

  it("rejects git-proceed when stabilization follows publication", () => {
    const root = createFixture();
    write(
      root,
      ".agents/skills/growth-team-analytics/workflows/git-proceed.md",
      "# Proceed\n\nRun `git push -u origin HEAD`, then apply Pre-review Stabilization. Use `workflows/harness-improvements.md`. Branch from `origin/main`. If no candidate qualifies, stop. Never merge either MR.\n",
    );
    const result = runCheck(root);

    assert.equal(result.status, 1);
    assert.match(result.stderr, /before the first push/u);
  });

  it("rejects trigger cases without positive and negative prompts", () => {
    const root = createFixture();
    write(
      root,
      ".agents/skills/growth-team-analytics/references/trigger-cases.md",
      "# Trigger Cases\n",
    );
    const result = runCheck(root);

    assert.equal(result.status, 1);
    assert.match(
      result.stderr,
      /requires a prompt under ## Expected to invoke/u,
    );
    assert.match(
      result.stderr,
      /requires a prompt under ## Expected not to invoke/u,
    );
  });

  it("rejects an incomplete harness-improvement schema", () => {
    const root = createFixture();
    write(
      root,
      ".agents/skills/growth-team-analytics/references/harness-improvement-candidate.schema.json",
      JSON.stringify({ additionalProperties: true, required: ["origin"] }),
    );
    const result = runCheck(root);

    assert.equal(result.status, 1);
    assert.match(result.stderr, /must require observed_problem/u);
    assert.match(result.stderr, /must reject unknown fields/u);
  });

  it("rejects a harness workflow that can mutate the final reviewed tip", () => {
    const root = createFixture();
    write(
      root,
      ".agents/skills/growth-team-analytics/workflows/harness-improvements.md",
      "# Harness\n\nKeep the originating MR pure. Identify the smallest durable surface and run baseline-versus-candidate evaluation in a separate harness-only MR. Update the candidate after review.\n",
    );
    const result = runCheck(root);

    assert.equal(result.status, 1);
    assert.match(result.stderr, /link-bearing follow-up tip/u);
    assert.match(result.stderr, /review_outcome: pending/u);
    assert.match(result.stderr, /fresh review loop/u);
    assert.match(result.stderr, /final source tip/u);
  });

  it("rejects incomplete or stale active living-plan checkpoints", () => {
    const root = createFixture();
    write(
      root,
      "docs/plans/active.md",
      "# Active\n\n```yaml\nplan:\n  status: active\n  branch: feat/example\n  worktree: /tmp/example\n  head_ref: refs/heads/feat/example\n  head_sha: resolve_from_head_ref\n  reviewed_head_sha: abcdef1\n  updated_at: 2026-07-27T13:18:46-07:00\n  checkpoint_phase: awaiting_independent_review\n```\n\n### Progress\n\n```yaml\nnext_action: commit and push the fix, then obtain a fresh independent review\n```\n",
    );
    const result = runCheck(root);

    assert.equal(result.status, 1);
    assert.match(result.stderr, /awaiting-review next_action/u);

    write(
      root,
      "docs/plans/active.md",
      "# Active\n\n```yaml\nplan:\n  status: active\n  checkpoint_phase: implementing\n```\n",
    );
    const missingFields = runCheck(root);
    assert.equal(missingFields.status, 1);
    assert.match(missingFields.stderr, /requires non-null plan\.branch/u);
    assert.match(missingFields.stderr, /requires non-null plan\.head_sha/u);
    assert.match(missingFields.stderr, /requires non-null plan\.updated_at/u);
  });

  it("rejects stale work hidden on next_action continuation lines", () => {
    for (const [location, sections] of [
      [
        "current MR",
        "\n### MR-06: Example\n\n```yaml\nmr:\n  id: MR-06\n  next_action: obtain a fresh independent review of the final tip\n    after commit and push are complete\n```\n\n### Progress\n\n```yaml\nprogress:\n  MR-06: active\nnext_action: obtain a fresh independent review of the final tip\n```\n",
      ],
      [
        "Progress",
        "\n### MR-06: Example\n\n```yaml\nmr:\n  id: MR-06\n  next_action: obtain a fresh independent review of the final tip\n```\n\n### Progress\n\n```yaml\nprogress:\n  MR-06: active\nnext_action: obtain a fresh independent review of the final tip\n  after the agent can rerun and push the completed checks\n```\n",
      ],
    ]) {
      const root = createFixture();
      write(
        root,
        "docs/plans/active.md",
        `# Active\n\n\`\`\`yaml\nplan:\n  status: active\n  current_mr: MR-06\n  branch: feat/example\n  worktree: /tmp/example\n  head_ref: refs/heads/feat/example\n  head_sha: resolve_from_head_ref\n  reviewed_head_sha: abcdef1\n  updated_at: 2026-07-27T13:18:46-07:00\n  checkpoint_phase: awaiting_independent_review\n\`\`\`\n${sections}`,
      );
      const result = runCheck(root);

      assert.equal(result.status, 1, location);
      assert.match(result.stderr, /awaiting-review next_action/u, location);
    }
  });

  it("accepts active checkpoints before their first independent review", () => {
    for (const checkpointPhase of [
      "implementing",
      "awaiting_independent_review",
    ]) {
      const root = createFixture();
      const progress =
        checkpointPhase === "awaiting_independent_review"
          ? "\n### Progress\n\n```yaml\nprogress:\n  MR-06: active\nnext_action: obtain a fresh independent review of the first checkpoint\n```\n"
          : "";
      write(
        root,
        "docs/plans/active.md",
        `# Active\n\n\`\`\`yaml\nplan:\n  status: active\n  current_mr: MR-06\n  branch: feat/example\n  worktree: /tmp/example\n  head_ref: refs/heads/feat/example\n  head_sha: resolve_from_head_ref\n  reviewed_head_sha: null\n  updated_at: 2026-07-27T13:18:46-07:00\n  checkpoint_phase: ${checkpointPhase}\n\`\`\`\n${progress}`,
      );

      assert.equal(runCheck(root).status, 0, checkpointPhase);
    }
  });

  it("rejects exact SHAs in blocked awaiting-merge self-checkpoints", () => {
    const root = createFixture();
    const plan = (headSha) =>
      `# Awaiting merge\n\n\`\`\`yaml\nplan:\n  status: blocked\n  current_mr: null\n  branch: null\n  worktree: null\n  head_ref: feat/example\n  head_sha: ${headSha}\n  reviewed_head_sha: abcdef1\n  updated_at: 2026-08-03T16:00:00-07:00\n  checkpoint_phase: awaiting_merge\n\`\`\`\n`;

    write(root, "docs/plans/awaiting-merge.md", plan("abcdef1"));
    const exactSha = runCheck(root);
    assert.equal(exactSha.status, 1);
    assert.match(exactSha.stderr, /awaiting-merge self-checkpoint/u);

    write(root, "docs/plans/awaiting-merge.md", plan("resolve_from_head_ref"));
    assert.equal(runCheck(root).status, 0);

    write(
      root,
      "docs/plans/awaiting-merge.md",
      plan("abcdef1").replace("awaiting_merge", "external_dependency"),
    );
    assert.equal(runCheck(root).status, 0);

    for (const [field, invalidValue, expected] of [
      ["head_ref", "null", /requires non-null plan\.head_ref/u],
      ["updated_at", "null", /requires non-null plan\.updated_at/u],
      ["reviewed_head_sha", "null", /requires plan\.reviewed_head_sha/u],
      [
        "reviewed_head_sha",
        "resolve_from_head_ref",
        /requires plan\.reviewed_head_sha/u,
      ],
    ]) {
      write(
        root,
        "docs/plans/awaiting-merge.md",
        plan("resolve_from_head_ref").replace(
          new RegExp(`  ${field}: .+`, "u"),
          `  ${field}: ${invalidValue}`,
        ),
      );
      const invalidCheckpoint = runCheck(root);
      assert.equal(invalidCheckpoint.status, 1, `${field}: ${invalidValue}`);
      assert.match(
        invalidCheckpoint.stderr,
        expected,
        `${field}: ${invalidValue}`,
      );
    }

    for (const [field, expected] of [
      ["head_ref", /requires non-null plan\.head_ref/u],
      ["updated_at", /requires non-null plan\.updated_at/u],
      ["reviewed_head_sha", /requires plan\.reviewed_head_sha/u],
      ["head_sha", /awaiting-merge self-checkpoint/u],
    ]) {
      write(
        root,
        "docs/plans/awaiting-merge.md",
        plan("resolve_from_head_ref").replace(
          new RegExp(`  ${field}: .+\\n`, "u"),
          "",
        ),
      );
      const missingField = runCheck(root);
      assert.equal(missingField.status, 1, `missing ${field}`);
      assert.match(missingField.stderr, expected, `missing ${field}`);
    }
  });

  it("rejects incomplete active template checkpoints with inline comments", () => {
    const root = createFixture();
    write(
      root,
      "docs/plans/active.md",
      "# Active\n\n```yaml\nplan:\n  id: example\n  version: 1\n  status: active # proposed | active | blocked | complete\n  primary_consumer: codex\n  repository: growth-team-analytics\n  current_mr: null\n  completed_mrs: []\n  next_mr: MR-01\n  merge_order: [MR-01]\n  parallel_groups: []\n  branch: null\n  worktree: null\n  head_ref: null\n  head_sha: null # exact SHA, or resolve_from_head_ref for a self-checkpoint\n  reviewed_head_sha: null\n  updated_at: 2026-07-27T13:18:46-07:00\n  checkpoint_phase: implementing\n```\n",
    );
    const result = runCheck(root);

    assert.equal(result.status, 1);
    assert.match(result.stderr, /requires non-null plan\.branch/u);
    assert.match(result.stderr, /requires non-null plan\.head_sha/u);
  });

  it("rejects schema-invalid metadata scalar types", () => {
    const root = createFixture();
    write(
      root,
      ".agents/skills/growth-team-analytics/agents/openai.yaml",
      'interface:\n  display_name: []\n  short_description: "Project rules"\n  default_prompt: "Use $growth-team-analytics."\npolicy:\n  allow_implicit_invocation: "true"\n',
    );
    const result = runCheck(root);

    assert.equal(result.status, 1);
    assert.match(
      result.stderr,
      /requires string field interface\.display_name/u,
    );
    assert.match(
      result.stderr,
      /requires boolean policy\.allow_implicit_invocation: true/u,
    );
  });

  it("rejects a scheduled-jobs table that disagrees with vercel.json", () => {
    const root = createFixture();
    write(
      root,
      "docs/AGENTS.md",
      scheduledJobs(
        "| `0 0 * * *` | `/api/cron/renamed` | `example` |\n| `30 6 * * *` | `/api/cron/invented` | `other` |\n",
      ),
    );
    const result = runCheck(root);

    assert.equal(result.status, 1);
    assert.match(result.stderr, /lists `0 0 \* \* \* \/api\/cron\/renamed`/u);
    assert.match(result.stderr, /lists `30 6 \* \* \* \/api\/cron\/invented`/u);
    assert.match(
      result.stderr,
      /missing the vercel\.json cron `0 0 \* \* \* \/api\/cron\/example`/u,
    );
    assert.match(result.stderr, /lists 2 rows for 1 vercel\.json crons/u);
  });

  it("rejects a cron table that transposes a schedule", () => {
    const root = createFixture();
    write(
      root,
      "docs/AGENTS.md",
      scheduledJobs("| `0 12 * * *` | `/api/cron/example` | `example` |\n"),
    );
    const result = runCheck(root);

    assert.equal(result.status, 1);
    assert.match(result.stderr, /lists `0 12 \* \* \* \/api\/cron\/example`/u);
  });

  it("rejects agent orientation without a scheduled-jobs table", () => {
    const root = createFixture();
    write(root, "docs/AGENTS.md", "# Agents\n\n## Something else\n");
    const result = runCheck(root);

    assert.equal(result.status, 1);
    assert.match(result.stderr, /missing the `## Scheduled jobs` heading/u);
  });

  it("rejects source prose that names a documentation file which does not exist", () => {
    const root = createFixture();
    write(
      root,
      "app/lib/example.server.ts",
      "// See `docs/guide.md` and `docs/deleted-plan.md`.\nexport const example = 1;\n",
    );
    write(
      root,
      "scripts/example.sh",
      '#!/usr/bin/env bash\necho "see docs/missing-runbook.md"\n',
    );
    write(
      root,
      "agent-definitions/example.ts",
      "/**\n * Follows `docs/gone.md`.\n */\nexport const definition = 1;\n",
    );
    const result = runCheck(root);

    assert.equal(result.status, 1);
    assert.match(
      result.stderr,
      /app\/lib\/example\.server\.ts names missing docs\/deleted-plan\.md/u,
    );
    assert.match(
      result.stderr,
      /scripts\/example\.sh names missing docs\/missing-runbook\.md/u,
    );
    assert.match(
      result.stderr,
      /agent-definitions\/example\.ts names missing docs\/gone\.md/u,
    );
    assert.doesNotMatch(result.stderr, /names missing docs\/guide\.md/u);
  });

  it("ignores documentation paths belonging to another site", () => {
    const root = createFixture();
    write(
      root,
      "app/lib/external.server.ts",
      "// See https://claude.com/docs/claude-tag/setup.md and ../vendor/docs/api.md.\nexport const external = 1;\n",
    );

    assert.equal(runCheck(root).status, 0);
  });

  it("ignores fictional documentation paths inside test files", () => {
    const root = createFixture();
    write(
      root,
      "scripts/example.test.mjs",
      'write(root, "docs/nowhere.md", "# Fixture\\n");\n',
    );

    assert.equal(runCheck(root).status, 0);
  });
});
