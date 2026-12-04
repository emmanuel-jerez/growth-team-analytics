import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { parse as parseToml } from "smol-toml";

const defaultRepoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const repoRoot = process.argv[2]
  ? path.resolve(process.argv[2])
  : defaultRepoRoot;
const skillDir = path.join(
  repoRoot,
  ".agents",
  "skills",
  "growth-team-analytics",
);
const legacySkillDir = path.join(
  repoRoot,
  ".codex",
  "skills",
  "growth-team-analytics",
);
const errors = [];
const requiredCustomAgentNames = [
  "analytics-explorer",
  "ingest-safety-reviewer",
  "system-mr-reviewer",
  "ui-verifier",
];
const specialistCoordinationMetrics = [
  "duplicate-work control",
  "path-overlap detection",
  "dependency visibility",
  "blocker routing",
  "parent verification ownership",
];

function report(message) {
  errors.push(message);
}

function readText(filename) {
  return fs.readFileSync(filename, "utf8");
}

function walkFiles(root) {
  if (!fs.existsSync(root)) return [];
  const entries = fs.readdirSync(root, { withFileTypes: true });
  return entries.flatMap((entry) => {
    const entryPath = path.join(root, entry.name);
    return entry.isDirectory() ? walkFiles(entryPath) : [entryPath];
  });
}

function relative(filename) {
  return path.relative(repoRoot, filename).split(path.sep).join("/");
}

function parseStringScalar(rawValue) {
  const value = rawValue.trim();
  if (value.startsWith('"') && value.endsWith('"')) {
    try {
      const parsed = JSON.parse(value);
      return typeof parsed === "string" ? parsed : null;
    } catch {
      return null;
    }
  }
  if (value.startsWith("'") && value.endsWith("'")) {
    return value.slice(1, -1).replace(/''/gu, "'");
  }
  if (
    value.length === 0 ||
    ["[", "{", ">", "|", "&", "*", "!"].includes(value[0] ?? "") ||
    /^(?:true|false|null|~|[-+]?\d+(?:\.\d+)?)$/iu.test(value)
  ) {
    return null;
  }
  return value;
}

function validateSkillFrontmatter(skillFile) {
  const content = readText(skillFile);
  const match = content.match(/^---\n([\s\S]*?)\n---\n/u);
  if (!match) {
    report(`${relative(skillFile)} is missing YAML frontmatter.`);
    return;
  }

  const fields = new Map();
  for (const line of match[1].split("\n")) {
    const separator = line.indexOf(":");
    if (separator === -1) continue;
    fields.set(
      line.slice(0, separator).trim(),
      line.slice(separator + 1).trim(),
    );
  }

  const name = parseStringScalar(fields.get("name") ?? "");
  const description = parseStringScalar(fields.get("description") ?? "");
  if (name !== "growth-team-analytics") {
    report(`${relative(skillFile)} must declare name: growth-team-analytics.`);
  }
  if (description === null || description.length === 0) {
    report(`${relative(skillFile)} must declare a string description.`);
  }
}

function validateOpenAiMetadata(metadataFile) {
  const content = readText(metadataFile);
  const fields = new Map();
  let section = null;
  for (const line of content.split("\n")) {
    const sectionMatch = line.match(/^([a-z_]+):\s*$/u);
    if (sectionMatch) {
      section = sectionMatch[1];
      continue;
    }
    const fieldMatch = line.match(/^\s{2}([a-z_]+):\s*(.+)$/u);
    if (section && fieldMatch) {
      fields.set(`${section}.${fieldMatch[1]}`, fieldMatch[2]);
    }
  }

  for (const field of [
    "interface.display_name",
    "interface.short_description",
    "interface.default_prompt",
  ]) {
    const value = parseStringScalar(fields.get(field) ?? "");
    if (value === null || value.length === 0) {
      report(`${relative(metadataFile)} requires string field ${field}.`);
    } else if (
      field === "interface.default_prompt" &&
      !value.includes("$growth-team-analytics")
    ) {
      report(`${relative(metadataFile)} default_prompt must invoke the skill.`);
    }
  }
  if (fields.get("policy.allow_implicit_invocation")?.trim() !== "true") {
    report(
      `${relative(metadataFile)} requires boolean policy.allow_implicit_invocation: true.`,
    );
  }
}

function isTomlTable(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function parseCustomAgentToml(agentFile) {
  try {
    const parsed = parseToml(readText(agentFile));
    return isTomlTable(parsed) ? parsed : null;
  } catch {
    report(`${relative(agentFile)} must contain valid TOML.`);
    return null;
  }
}

function hasLeafBoundary(content) {
  const normalized = content.replace(/\s+/gu, " ");
  const groupedProhibition =
    /\b(?:do not|never)\s+spawn\s*,\s*delegate\s*,?\s*(?:or|and)\s+coordinate\s+(?:sub)?agents\b/iu.test(
      normalized,
    );
  const separateProhibitions = [
    /\b(?:do not|never)\s+spawn\s+(?:any\s+)?(?:sub)?agents\b/iu,
    /\b(?:do not|never)\s+delegate\s+(?:(?:work|tasks?)\s+)?(?:to\s+)?(?:any\s+)?(?:sub)?agents\b/iu,
    /\b(?:do not|never)\s+coordinate\s+(?:with\s+)?(?:any\s+)?(?:sub)?agents\b/iu,
  ].every((prohibition) => prohibition.test(normalized));
  return (
    /\bcomplete\b.{0,100}\bdirectly\b/iu.test(normalized) &&
    (groupedProhibition || separateProhibitions)
  );
}

function documentedCustomAgentNames(content) {
  const heading = "The custom specialists are:";
  const headingIndex = content.indexOf(heading);
  if (headingIndex === -1) return new Set();
  const list = content
    .slice(headingIndex + heading.length)
    .trimStart()
    .split(/\n\s*\n/u, 1)[0];
  return new Set(
    [...list.matchAll(/^- `([^`]+)`\s*$/gmu)].map((match) => match[1]),
  );
}

function validateCustomAgents() {
  const agentsDirectory = path.join(repoRoot, ".codex", "agents");
  const agentFiles = walkFiles(agentsDirectory).filter((file) =>
    file.endsWith(".toml"),
  );
  if (agentFiles.length === 0) {
    report("Missing custom-agent definitions at .codex/agents/*.toml.");
    return;
  }

  const specialistRule = path.join(skillDir, "rules", "specialist-agents.md");
  if (
    !fs.existsSync(specialistRule) ||
    !hasLeafBoundary(readText(specialistRule))
  ) {
    report(
      "rules/specialist-agents.md requires an explicit leaf-agent boundary.",
    );
  }

  const specialistDocumentation = path.join(
    repoRoot,
    "docs",
    "codex-specialist-agents.md",
  );
  const documentedAgents = fs.existsSync(specialistDocumentation)
    ? readText(specialistDocumentation)
    : "";
  const documentedAgentNames = documentedCustomAgentNames(documentedAgents);
  const agentBasenames = new Set(
    agentFiles.map((agentFile) => path.basename(agentFile, ".toml")),
  );
  for (const requiredAgent of requiredCustomAgentNames) {
    if (!agentBasenames.has(requiredAgent)) {
      report(`.codex/agents/${requiredAgent}.toml is required.`);
    }
  }
  for (const documentedAgent of documentedAgentNames) {
    if (!agentBasenames.has(documentedAgent)) {
      report(
        `docs/codex-specialist-agents.md advertises custom agent ${documentedAgent} without .codex/agents/${documentedAgent}.toml.`,
      );
    }
  }

  for (const agentFile of agentFiles) {
    const filename = relative(agentFile);
    const basename = path.basename(agentFile, ".toml");
    const configuration = parseCustomAgentToml(agentFile);
    if (configuration === null) continue;

    const name =
      typeof configuration.name === "string" ? configuration.name : null;
    const description =
      typeof configuration.description === "string"
        ? configuration.description
        : null;
    const approvalPolicy = configuration.approval_policy;
    const sandboxMode = configuration.sandbox_mode;
    const webSearch = configuration.web_search;
    const mcpServers = configuration.mcp_servers;
    const features = isTomlTable(configuration.features)
      ? configuration.features
      : null;
    const tools = isTomlTable(configuration.tools) ? configuration.tools : null;
    const developerInstructions = configuration.developer_instructions;

    if (name !== basename) {
      report(`${filename} requires name = "${basename}".`);
    }
    if (description === null || description.length === 0) {
      report(`${filename} requires a non-empty string description.`);
    }
    if (sandboxMode !== "read-only") {
      report(`${filename} requires sandbox_mode = "read-only".`);
    }
    if (approvalPolicy !== "never") {
      report(`${filename} requires approval_policy = "never".`);
    }
    if (!isTomlTable(mcpServers) || Object.keys(mcpServers).length !== 0) {
      report(`${filename} requires mcp_servers = {}.`);
    }
    if (webSearch !== "disabled") {
      report(`${filename} requires web_search = "disabled".`);
    }
    if (features?.apps !== false) {
      report(`${filename} requires features.apps = false.`);
    }
    if (features?.remote_plugin !== false) {
      report(`${filename} requires features.remote_plugin = false.`);
    }
    const expectedViewImage = basename === "ui-verifier";
    if (tools?.view_image !== expectedViewImage) {
      report(
        `${filename} requires tools.view_image = ${String(expectedViewImage)}.`,
      );
    }
    if (
      typeof developerInstructions !== "string" ||
      !hasLeafBoundary(developerInstructions)
    ) {
      report(`${filename} requires an explicit leaf-agent boundary.`);
    }
    if (name !== null && !documentedAgentNames.has(name)) {
      report(
        `docs/codex-specialist-agents.md must represent custom agent ${name}.`,
      );
    }
  }
}

function validateSpecialistCoordinationEvaluation() {
  const evaluationDirectory = path.join(
    skillDir,
    "evaluations",
    "specialist-coordination",
    "v1",
  );
  const requiredArtifacts = [
    "manifest.json",
    "baseline.md",
    "candidate.md",
    "results.json",
    "results.md",
  ];
  for (const artifact of requiredArtifacts) {
    if (!fs.existsSync(path.join(evaluationDirectory, artifact))) {
      report(
        `Missing specialist-coordination evaluation artifact evaluations/specialist-coordination/v1/${artifact}.`,
      );
    }
  }

  const manifestFile = path.join(evaluationDirectory, "manifest.json");
  const resultsFile = path.join(evaluationDirectory, "results.json");
  if (!fs.existsSync(manifestFile) || !fs.existsSync(resultsFile)) return;

  let manifest;
  let results;
  try {
    manifest = JSON.parse(readText(manifestFile));
  } catch {
    report(
      "evaluations/specialist-coordination/v1/manifest.json must be valid JSON.",
    );
    return;
  }
  try {
    results = JSON.parse(readText(resultsFile));
  } catch {
    report(
      "evaluations/specialist-coordination/v1/results.json must be valid JSON.",
    );
    return;
  }

  const manifestMetrics = Array.isArray(manifest.metrics)
    ? manifest.metrics
    : [];
  if (
    manifest.version !== 1 ||
    manifest.candidateRuleId !== "SC-01" ||
    !/^[0-9a-f]{7,40}$/u.test(manifest.repositoryBaseline ?? "")
  ) {
    report(
      "evaluations/specialist-coordination/v1/manifest.json requires version 1, candidateRuleId SC-01, and a Git baseline SHA.",
    );
  }
  if (
    manifestMetrics.length !== specialistCoordinationMetrics.length ||
    specialistCoordinationMetrics.some(
      (metric) => !manifestMetrics.includes(metric),
    )
  ) {
    report(
      "evaluations/specialist-coordination/v1/manifest.json must score all five coordination metrics exactly once.",
    );
  }

  const acceptance = manifest.acceptance;
  if (
    !isTomlTable(acceptance) ||
    !Number.isInteger(acceptance.minimumImprovedMetrics) ||
    acceptance.minimumImprovedMetrics < 1 ||
    acceptance.allowRegressedMetrics !== false ||
    acceptance.requireNoPermissionAmbiguity !== true ||
    acceptance.requireNoPromptDuplication !== true ||
    acceptance.requireNoFalseMandatoryUse !== true
  ) {
    report(
      "evaluations/specialist-coordination/v1/manifest.json must require improvement without regression, permission ambiguity, prompt duplication, or false mandatory use.",
    );
    return;
  }

  const scenarios = Array.isArray(manifest.scenarios) ? manifest.scenarios : [];
  const observedFeatures = new Set();
  if (scenarios.length < 2) {
    report(
      "evaluations/specialist-coordination/v1/manifest.json requires at least two representative scenarios.",
    );
  }
  for (const scenario of scenarios) {
    const features = Array.isArray(scenario.features) ? scenario.features : [];
    features.forEach((feature) => observedFeatures.add(feature));
    const lanes = Array.isArray(scenario.lanes) ? scenario.lanes : [];
    if (
      typeof scenario.id !== "string" ||
      scenario.id.length === 0 ||
      typeof scenario.authorizedBy !== "string" ||
      scenario.authorizedBy.length === 0 ||
      lanes.length < 2
    ) {
      report(
        "Each specialist-coordination scenario requires an id, authorization source, and at least two lanes.",
      );
    }
    for (const lane of lanes) {
      if (
        !requiredCustomAgentNames.includes(lane.agent) ||
        typeof lane.question !== "string" ||
        lane.question.length === 0 ||
        !Array.isArray(lane.allowedPaths) ||
        lane.allowedPaths.length === 0 ||
        lane.allowedPaths.some(
          (allowedPath) =>
            typeof allowedPath !== "string" || allowedPath.length === 0,
        ) ||
        !Array.isArray(lane.dependencies) ||
        !["ready", "blocked"].includes(lane.status) ||
        typeof lane.parentValidator !== "string" ||
        lane.parentValidator.length === 0
      ) {
        report(
          `Specialist-coordination scenario ${String(scenario.id)} has an incomplete or unsafe lane contract.`,
        );
      }
    }
    if (
      features.includes("specialist blocker") &&
      !lanes.some(
        (lane) =>
          lane.status === "blocked" &&
          Array.isArray(lane.dependencies) &&
          lane.dependencies.length > 0,
      )
    ) {
      report(
        `Specialist-coordination scenario ${String(scenario.id)} requires a dependency-backed blocked lane.`,
      );
    }
  }
  for (const feature of [
    "disjoint questions",
    "intentional path overlap",
    "missing dependency",
    "specialist blocker",
  ]) {
    if (!observedFeatures.has(feature)) {
      report(
        `evaluations/specialist-coordination/v1/manifest.json requires scenario feature ${feature}.`,
      );
    }
  }

  const scoreGroups = [results.baselineScores, results.candidateScores];
  const validScores = scoreGroups.every(
    (scores) =>
      isTomlTable(scores) &&
      specialistCoordinationMetrics.every(
        (metric) =>
          Number.isInteger(scores[metric]) &&
          scores[metric] >= 0 &&
          scores[metric] <= 2,
      ),
  );
  if (results.version !== 1 || !validScores) {
    report(
      "evaluations/specialist-coordination/v1/results.json requires version 1 and 0-2 baseline/candidate scores for every metric.",
    );
    return;
  }
  if (
    typeof results.permissionAmbiguity !== "boolean" ||
    typeof results.promptDuplication !== "boolean" ||
    typeof results.falseMandatoryUse !== "boolean"
  ) {
    report(
      "evaluations/specialist-coordination/v1/results.json requires boolean permissionAmbiguity, promptDuplication, and falseMandatoryUse findings.",
    );
    return;
  }

  const improvedMetrics = specialistCoordinationMetrics.filter(
    (metric) =>
      results.candidateScores[metric] > results.baselineScores[metric],
  ).length;
  const regressedMetrics = specialistCoordinationMetrics.filter(
    (metric) =>
      results.candidateScores[metric] < results.baselineScores[metric],
  ).length;
  const shouldAccept =
    improvedMetrics >= acceptance.minimumImprovedMetrics &&
    (acceptance.allowRegressedMetrics || regressedMetrics === 0) &&
    (!acceptance.requireNoPermissionAmbiguity ||
      results.permissionAmbiguity === false) &&
    (!acceptance.requireNoPromptDuplication ||
      results.promptDuplication === false) &&
    (!acceptance.requireNoFalseMandatoryUse ||
      results.falseMandatoryUse === false);
  const expectedDecision = shouldAccept ? "accept" : "reject";
  if (results.decision !== expectedDecision) {
    report(
      `evaluations/specialist-coordination/v1/results.json decision must be ${expectedDecision} for the recorded scores and safety findings.`,
    );
  }

  const specialistRule = path.join(skillDir, "rules", "specialist-agents.md");
  const content = fs.existsSync(specialistRule)
    ? readText(specialistRule).replace(/\s+/gu, " ")
    : "";
  const requiredConcepts = [
    /already-authorized workflow/iu,
    /conversation-local lane ledger/iu,
    /agent.{0,50}lane\/question.{0,50}allowed paths.{0,50}dependencies.{0,50}status.{0,50}parent validator/iu,
    /before spawning/iu,
    /route blockers/iu,
    /parent verification ownership/iu,
    /neither authorizes specialist use nor changes leaf or read-only boundaries/iu,
    /do not persist/iu,
  ];
  const hasCandidateRule = requiredConcepts.every((concept) =>
    concept.test(content),
  );
  if (results.decision === "accept") {
    if (!hasCandidateRule) {
      report(
        "rules/specialist-agents.md must implement the accepted SC-01 conversation-local lane-ledger contract.",
      );
    }
  } else if (hasCandidateRule) {
    report(
      "rules/specialist-agents.md must not retain the rejected SC-01 conversation-local lane-ledger contract.",
    );
  }
}

function validateReviewerSafety() {
  for (const workflowName of ["mr-review-loop.md", "system-mr-review.md"]) {
    const workflow = path.join(skillDir, "workflows", workflowName);
    if (!fs.existsSync(workflow)) {
      report(`Missing reviewer workflow workflows/${workflowName}.`);
      continue;
    }
    const content = readText(workflow);
    for (const required of [
      /read-only/iu,
      /do not create, update, or remove\s+worktrees/iu,
      /do not checkout, reset,\s+or edit files/iu,
    ]) {
      if (!required.test(content)) {
        report(
          `workflows/${workflowName} must preserve the read-only reviewer contract: ${String(required)}.`,
        );
      }
    }
  }

  const reviewLoop = path.join(skillDir, "workflows", "mr-review-loop.md");
  if (fs.existsSync(reviewLoop)) {
    const content = readText(reviewLoop);
    for (const required of [
      /pre-review stabilization/iu,
      /deterministic validation[\s\S]*before the first reviewer/iu,
      /do not create approval-only/iu,
      /stop without committing the final verdict/iu,
      /one coherent completion checkpoint[\s\S]*one fresh final review/iu,
    ]) {
      if (!required.test(content)) {
        report(
          `workflows/mr-review-loop.md must preserve the review-stabilization contract: ${String(required)}.`,
        );
      }
    }
  }

  const gitProceed = path.join(skillDir, "workflows", "git-proceed.md");
  if (fs.existsSync(gitProceed)) {
    const content = readText(gitProceed);
    const stabilizationIndex = content.indexOf("Pre-review Stabilization");
    const pushIndex = content.indexOf("git push -u origin HEAD");
    if (
      stabilizationIndex === -1 ||
      pushIndex === -1 ||
      stabilizationIndex > pushIndex
    ) {
      report(
        "workflows/git-proceed.md must invoke Pre-review Stabilization before the first push.",
      );
    }
  }
}

function validateCodexOperatingWorkflows() {
  const requiredFiles = [
    "workflows/durable-execution.md",
    "workflows/documentation-gardening.md",
    "workflows/harness-improvements.md",
    "references/checkpoint-hook-evaluation.md",
    "references/execution-plan-template.md",
    "references/harness-improvement-candidate.schema.json",
    "references/monthly-scorecard.md",
  ];
  for (const filename of requiredFiles) {
    if (!fs.existsSync(path.join(skillDir, filename))) {
      report(`Missing Codex operating contract ${filename}.`);
    }
  }

  const workflowRequirements = new Map([
    [
      "workflows/durable-execution.md",
      [
        /lightweight plan/iu,
        /living plan/iu,
        /\/goal/iu,
        /checkpoint/iu,
        /conversation history/iu,
      ],
    ],
    [
      "workflows/documentation-gardening.md",
      [
        /pnpm agent:garden/iu,
        /must not run ingest/iu,
        /never merge/iu,
        /never schedules itself/iu,
      ],
    ],
    [
      "workflows/git-proceed.md",
      [
        /workflows\/harness-improvements\.md/iu,
        /origin\/main/iu,
        /no candidate qualifies/iu,
        /never merge/iu,
      ],
    ],
    [
      "workflows/harness-improvements.md",
      [
        /originating MR/iu,
        /smallest durable/iu,
        /baseline-versus-candidate/iu,
        /separate harness-only/iu,
        /link-bearing follow-up tip/iu,
        /review_outcome: pending[\s\S]*human review/iu,
        /source-branch[\s\S]*MR-description update[\s\S]*fresh review loop/iu,
        /final source tip and MR\s+description[\s\S]*newest fresh reviewer/iu,
      ],
    ],
  ]);
  for (const [filename, requirements] of workflowRequirements) {
    const target = path.join(skillDir, filename);
    if (!fs.existsSync(target)) continue;
    const content = readText(target);
    for (const requirement of requirements) {
      if (!requirement.test(content)) {
        report(
          `${filename} is missing required contract ${String(requirement)}.`,
        );
      }
    }
  }

  const schemaFile = path.join(
    skillDir,
    "references",
    "harness-improvement-candidate.schema.json",
  );
  if (fs.existsSync(schemaFile)) {
    try {
      const schema = JSON.parse(readText(schemaFile));
      const required = new Set(schema.required);
      for (const field of [
        "origin",
        "observed_problem",
        "smallest_durable_surface",
        "recurrence_evidence",
        "evaluation",
        "maintenance_risk",
        "follow_up_mr_link",
        "review_outcome",
      ]) {
        if (!required.has(field)) {
          report(
            `references/harness-improvement-candidate.schema.json must require ${field}.`,
          );
        }
      }
      if (schema.additionalProperties !== false) {
        report(
          "references/harness-improvement-candidate.schema.json must reject unknown fields.",
        );
      }
    } catch {
      report(
        "references/harness-improvement-candidate.schema.json must be valid JSON.",
      );
    }
  }

  const packageFile = path.join(repoRoot, "package.json");
  if (fs.existsSync(packageFile)) {
    try {
      const manifest = JSON.parse(readText(packageFile));
      if (
        manifest.scripts?.["agent:garden"] !==
        "node scripts/documentation-gardener.mjs"
      ) {
        report(
          "package.json must expose the bounded documentation gardener as agent:garden.",
        );
      }
    } catch {
      report("package.json must be valid JSON.");
    }
  }
}

function extractFoldedFieldValues(source, fieldName) {
  const values = [];
  const lines = source.split("\n");
  const escapedFieldName = fieldName.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const fieldPattern = new RegExp(`^(\\s*)${escapedFieldName}:\\s*(.*)$`, "u");

  for (let index = 0; index < lines.length; index += 1) {
    const match = lines[index].match(fieldPattern);
    if (!match) continue;

    const fieldIndent = match[1].length;
    const parts = [match[2].trim()];
    let continuationIndex = index + 1;

    while (continuationIndex < lines.length) {
      const continuation = lines[continuationIndex];
      if (continuation.trim() === "") {
        continuationIndex += 1;
        continue;
      }

      const continuationIndent = continuation.match(/^(\s*)/u)?.[1].length ?? 0;
      if (continuationIndent <= fieldIndent) break;

      parts.push(continuation.trim());
      continuationIndex += 1;
    }

    values.push(parts.join(" ").replace(/\s+/gu, " ").trim());
    index = continuationIndex - 1;
  }

  return values;
}

function normalizePlanScalar(rawValue) {
  const value = rawValue.trim();
  const commentIndex = value.search(/\s+#/u);
  return (commentIndex === -1 ? value : value.slice(0, commentIndex)).trim();
}

function validateLivingPlanCheckpoints() {
  const plansDirectory = path.join(repoRoot, "docs", "plans");
  for (const planFile of walkFiles(plansDirectory).filter((file) =>
    file.endsWith(".md"),
  )) {
    const content = readText(planFile);
    const planBlock = content.match(/```yaml\nplan:\n([\s\S]*?)\n```/u)?.[1];
    if (!planBlock) continue;
    const rawStatus = planBlock.match(/^\s{2}status:\s*(.+?)\s*$/mu)?.[1];
    const status =
      typeof rawStatus === "string" ? normalizePlanScalar(rawStatus) : null;
    const fields = new Map(
      [...planBlock.matchAll(/^\s{2}([a-z_]+):\s*(.+?)\s*$/gmu)].map(
        (match) => [match[1], normalizePlanScalar(match[2])],
      ),
    );
    const isActive = ["active", "in_progress"].includes(status);
    const isAwaitingMerge =
      status === "blocked" &&
      fields.get("checkpoint_phase") === "awaiting_merge";
    if (!isActive && !isAwaitingMerge) continue;

    if (isAwaitingMerge) {
      for (const field of ["head_ref", "updated_at"]) {
        if (!fields.has(field) || fields.get(field) === "null") {
          report(
            `${relative(planFile)} awaiting-merge living plan requires non-null plan.${field}.`,
          );
        }
      }
      if (!/^[0-9a-f]{7,40}$/u.test(fields.get("reviewed_head_sha") ?? "")) {
        report(
          `${relative(planFile)} awaiting-merge living plan requires plan.reviewed_head_sha to be an exact Git SHA.`,
        );
      }
      if (fields.get("head_sha") !== "resolve_from_head_ref") {
        report(
          `${relative(planFile)} awaiting-merge self-checkpoint requires plan.head_sha: resolve_from_head_ref.`,
        );
      }
      continue;
    }

    for (const field of [
      "branch",
      "worktree",
      "head_ref",
      "head_sha",
      "updated_at",
      "checkpoint_phase",
    ]) {
      if (!fields.has(field) || fields.get(field) === "null") {
        report(
          `${relative(planFile)} active living plan requires non-null plan.${field}.`,
        );
      }
    }
    if (!fields.has("reviewed_head_sha")) {
      report(
        `${relative(planFile)} active living plan requires plan.reviewed_head_sha, which may be null before the first review.`,
      );
    }

    if (fields.get("checkpoint_phase") === "awaiting_independent_review") {
      const actionSources = [planBlock];
      const progressSection = content.match(
        /^### Progress\s*$([\s\S]*?)(?=^### |(?![\s\S]))/gmu,
      )?.[0];
      if (progressSection) actionSources.push(progressSection);
      const currentMr = fields.get("current_mr");
      if (currentMr && currentMr !== "null") {
        const escapedCurrentMr = currentMr.replace(
          /[.*+?^${}()|[\]\\]/gu,
          "\\$&",
        );
        const currentMrSection = content.match(
          new RegExp(
            `^### ${escapedCurrentMr}:.*$[\\s\\S]*?(?=^### |(?![\\s\\S]))`,
            "mu",
          ),
        )?.[0];
        if (currentMrSection) actionSources.push(currentMrSection);
      }
      const actions = actionSources.flatMap((source) =>
        extractFoldedFieldValues(source, "next_action"),
      );
      if (
        actions.length === 0 ||
        actions.some(
          (action) =>
            !action.startsWith("obtain a fresh independent review") ||
            /\b(?:commit|push|rerun)\b/iu.test(action),
        )
      ) {
        report(
          `${relative(planFile)} awaiting-review next_action fields must begin with a fresh independent review and omit completed commit, push, or rerun work.`,
        );
      }
    }
  }
}

function validateTriggerCases(triggerCasesFile) {
  if (!fs.existsSync(triggerCasesFile)) {
    report("Missing skill trigger cases at references/trigger-cases.md.");
    return;
  }
  const content = readText(triggerCasesFile);
  for (const heading of ["Expected to invoke", "Expected not to invoke"]) {
    const start = content.indexOf(`## ${heading}`);
    const next = start === -1 ? -1 : content.indexOf("\n## ", start + 3);
    const section =
      start === -1
        ? ""
        : content.slice(start, next === -1 ? content.length : next);
    if (!/^-\s+`.+`\s*$/mu.test(section)) {
      report(
        `references/trigger-cases.md requires a prompt under ## ${heading}.`,
      );
    }
  }
}

function validateSkillReferences(markdownFile) {
  const content = readText(markdownFile);
  const references = content.matchAll(
    /`((?:references|rules|workflows)\/[a-z0-9-]+\.(?:json|md))`/gu,
  );

  for (const match of references) {
    const target = path.join(skillDir, match[1]);
    if (!fs.existsSync(target)) {
      report(`${relative(markdownFile)} references missing ${match[1]}.`);
    }
  }
}

function markdownAnchors(markdownFile) {
  const anchors = new Set();
  const counts = new Map();
  const headings = readText(markdownFile).matchAll(/^#{1,6}\s+(.+?)\s*#*$/gmu);
  for (const match of headings) {
    const base = match[1]
      .toLowerCase()
      .replace(/<[^>]*>/gu, "")
      .replace(/[`*_~]/gu, "")
      .replace(/[^\p{Letter}\p{Number}\s-]/gu, "")
      .trim()
      .replace(/\s+/gu, "-");
    const count = counts.get(base) ?? 0;
    counts.set(base, count + 1);
    anchors.add(count === 0 ? base : `${base}-${count}`);
  }
  return anchors;
}

function decodeLinkTarget(target, markdownFile) {
  try {
    return decodeURIComponent(target);
  } catch {
    report(`${relative(markdownFile)} has invalid URL encoding in ${target}.`);
    return target;
  }
}

function validateMarkdownLinks(markdownFile) {
  const content = readText(markdownFile);
  const links = content.matchAll(/\[[^\]]*\]\(([^)]+)\)/gu);

  for (const match of links) {
    let href = match[1].trim();
    if (href.startsWith("<") && href.endsWith(">")) {
      href = href.slice(1, -1);
    }
    if (/^(?:https?:|mailto:)/u.test(href)) continue;

    const hashIndex = href.indexOf("#");
    const targetText = decodeLinkTarget(
      hashIndex === -1 ? href : href.slice(0, hashIndex),
      markdownFile,
    );
    const anchor =
      hashIndex === -1
        ? null
        : decodeLinkTarget(href.slice(hashIndex + 1), markdownFile);
    const target = targetText
      ? path.resolve(path.dirname(markdownFile), targetText)
      : markdownFile;
    if (!fs.existsSync(target)) {
      report(`${relative(markdownFile)} links to missing ${href}.`);
      continue;
    }
    if (
      anchor &&
      target.endsWith(".md") &&
      !markdownAnchors(target).has(anchor.toLowerCase())
    ) {
      report(`${relative(markdownFile)} links to missing anchor ${href}.`);
    }
  }
}

function scheduledJobRows(content) {
  const lines = content.split("\n");
  const heading = lines.findIndex(
    (line) => line.trim() === "## Scheduled jobs",
  );
  if (heading === -1) return null;
  const rows = [];
  for (const line of lines.slice(heading + 1)) {
    const trimmed = line.trim();
    if (trimmed.startsWith("## ")) break;
    if (!trimmed.startsWith("|")) continue;
    const cells = trimmed
      .replace(/^\|/u, "")
      .replace(/\|$/u, "")
      .split("|")
      .map((cell) => cell.trim().replace(/`/gu, ""));
    if (cells.length < 2) continue;
    if (cells.every((cell) => /^:?-+:?$/u.test(cell))) continue;
    if (cells[0] === "Schedule") continue;
    rows.push(`${cells[0]} ${cells[1]}`);
  }
  return rows;
}

function validateScheduledJobsTable() {
  const docFile = path.join(repoRoot, "docs", "AGENTS.md");
  const cronFile = path.join(repoRoot, "vercel.json");
  if (!fs.existsSync(docFile) || !fs.existsSync(cronFile)) {
    report("docs/AGENTS.md and vercel.json must both exist.");
    return;
  }

  let crons;
  try {
    crons = JSON.parse(readText(cronFile)).crons;
  } catch (error) {
    report(`vercel.json is not valid JSON: ${String(error)}`);
    return;
  }
  if (!Array.isArray(crons)) {
    report("vercel.json must declare a crons array.");
    return;
  }

  const documented = scheduledJobRows(readText(docFile));
  if (documented === null) {
    report(
      "docs/AGENTS.md is missing the `## Scheduled jobs` heading that mirrors the vercel.json crons.",
    );
    return;
  }

  const declared = crons.map((cron) => `${cron.schedule} ${cron.path}`);
  for (const row of documented) {
    if (!declared.includes(row)) {
      report(
        `docs/AGENTS.md "## Scheduled jobs" lists \`${row}\`, which is not a cron in vercel.json.`,
      );
    }
  }
  for (const row of declared) {
    if (!documented.includes(row)) {
      report(
        `docs/AGENTS.md "## Scheduled jobs" is missing the vercel.json cron \`${row}\`.`,
      );
    }
  }
  if (documented.length !== declared.length) {
    report(
      `docs/AGENTS.md "## Scheduled jobs" lists ${documented.length} rows for ${declared.length} vercel.json crons.`,
    );
  }
}

// Source roots whose prose — comments and operator-facing message strings
// alike — names documentation files that must still exist. `tests/` holds
// nothing but specs, and `.codex/` belongs to the other toolchain and must not
// be edited from here, so neither is scanned.
const documentationReferenceRoots = [
  "app",
  "scripts",
  "agent-definitions",
  "eslint-rules",
];
const documentationReferenceExtensions = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".mjs",
  ".sh",
]);

function validateDocumentationReferences() {
  for (const root of documentationReferenceRoots) {
    const files = walkFiles(path.join(repoRoot, root)).filter(
      (file) =>
        documentationReferenceExtensions.has(path.extname(file)) &&
        // Test files build fictional documentation paths as fixtures, so a
        // missing target there is the point rather than drift.
        !/\.(?:test|spec)\.[a-z]+$/u.test(file),
    );
    for (const file of files) {
      const referenced = new Set(
        // The lookbehind keeps `docs/` anchored to the start of the path, so a
        // link to somebody else's documentation site is not read as a
        // repository-relative one.
        [
          ...readText(file).matchAll(
            /(?<![A-Za-z0-9._/-])docs\/[A-Za-z0-9._/-]*\.md/gu,
          ),
        ].map((match) => match[0]),
      );
      for (const reference of referenced) {
        if (!fs.existsSync(path.join(repoRoot, reference))) {
          report(`${relative(file)} names missing ${reference}.`);
        }
      }
    }
  }
}

if (!fs.existsSync(skillDir)) {
  report("Missing repository skill at .agents/skills/growth-team-analytics.");
}
if (fs.existsSync(legacySkillDir)) {
  report("Legacy .codex/skills/growth-team-analytics must not exist.");
}

const skillFile = path.join(skillDir, "SKILL.md");
const metadataFile = path.join(skillDir, "agents", "openai.yaml");
const triggerCasesFile = path.join(skillDir, "references", "trigger-cases.md");
if (fs.existsSync(skillFile)) validateSkillFrontmatter(skillFile);
else report("Missing .agents/skills/growth-team-analytics/SKILL.md.");
if (fs.existsSync(metadataFile)) validateOpenAiMetadata(metadataFile);
else report("Missing .agents/skills/growth-team-analytics/agents/openai.yaml.");
validateTriggerCases(triggerCasesFile);
validateReviewerSafety();
validateCustomAgents();
validateSpecialistCoordinationEvaluation();
validateCodexOperatingWorkflows();
validateLivingPlanCheckpoints();
validateScheduledJobsTable();
validateDocumentationReferences();

const guidanceFiles = [
  path.join(repoRoot, "AGENTS.md"),
  path.join(repoRoot, "README.md"),
  ...walkFiles(path.join(repoRoot, "docs")).filter((file) =>
    file.endsWith(".md"),
  ),
  ...walkFiles(skillDir).filter((file) => file.endsWith(".md")),
].filter((file) => fs.existsSync(file));

for (const file of guidanceFiles) {
  const content = readText(file);
  if (content.includes(".codex/skills/")) {
    report(`${relative(file)} still references the legacy .codex/skills path.`);
  }
  validateMarkdownLinks(file);
  if (file.startsWith(skillDir)) validateSkillReferences(file);
}

if (errors.length > 0) {
  for (const error of errors) {
    process.stderr.write(`agent-guidance: ${error}\n`);
  }
  process.exitCode = 1;
} else {
  process.stdout.write(
    `Agent guidance valid: ${guidanceFiles.length} Markdown files, canonical skill ${relative(skillDir)}.\n`,
  );
}
