# Docs And Plans

## Documentation

- Update user-facing docs when behavior, setup, scripts, examples, CLI help, or
  configuration guidance changes.
- Keep `docs/AGENTS.md` as the project/domain orientation for agents.
- Use `docs/` and `.agents/skills/growth-team-analytics/rules/` for project
  guidance.

## Plans

When creating implementation plans in chat or saved plan files:

- Optimize the plan for direct Codex execution, not for human presentation.
- Make repository paths, governing rules, initiative-specific invariants,
  dependencies, acceptance criteria, and verification commands explicit so a
  fresh Codex agent can act without reconstructing context.
- Prefer terse, structured instructions over narrative explanation. Include
  rationale only when it constrains implementation choices or prevents a known
  failure mode.
- Do not recommend models, model tiers, reasoning effort, or ChatGPT mappings.
- Include an **MR Breakdown** for any non-trivial implementation plan.
- Split larger work into logical GitLab merge requests by reviewer scope,
  dependency order, and conflict risk.
- For each proposed MR, state whether it can run in parallel, depends on another
  MR, or should merge first.
- Include a recommended merge order when there is more than one MR.
- For tiny single-scope changes, explicitly say that a single MR is
  recommended instead of inventing unnecessary splits.

### Plan Classification

Use a lightweight plan when the work is bounded to one MR, one execution task,
and no durable resume or cross-domain coordination is needed. Include:

- objective;
- governing repository rules and critical paths;
- requirements and initiative-specific invariants;
- acceptance criteria;
- verification commands and meaningful cases; and
- a single-MR breakdown with dependencies stated explicitly.

Start from the lightweight section of
`references/execution-plan-template.md`.

Use a living plan when the work spans multiple MRs, domains, agents, handoffs,
or context windows, or when risk requires durable decisions and evidence.
Structure it as a resumable Codex execution contract with:

- machine-readable initiative state: `id`, `version`, `status`,
  `primary_consumer: codex`, repository, current MR, completed MRs, next MR,
  merge order, and safe parallel groups;
- an executor contract for task startup, implementation, completion, and stop
  behavior;
- objective, scope exclusions, initiative-specific invariants, and source
  authority when current external contracts are load-bearing;
- an architecture or ownership map plus the MR dependency graph;
- one contract per MR containing status, dependencies, parallel constraints,
  objective, owned paths, prohibited paths, next action, required outputs,
  MR-specific invariants, verification, and explicit exit conditions; and
- mutable execution state for progress, surprises, decisions, verification
  evidence, unresolved risks, and final outcome.

Start from the living-plan section of
`references/execution-plan-template.md` and use
`workflows/durable-execution.md` for task goals, checkpoint timing, handoff,
resume, and prior-task import.

Use this minimum state shape and lifecycle vocabulary:

```yaml
plan:
  id: initiative-id
  version: 1
  status: proposed # proposed | active | blocked | complete
  primary_consumer: codex
  repository: repository-name
  current_mr: null
  completed_mrs: []
  next_mr: MR-01
  merge_order: [MR-01]
  parallel_groups: []
progress:
  MR-01: pending # pending | active | blocked | complete
next_action: start MR-01
```

The living plan has one implementation write owner and at most one
`current_mr`. Parallel groups describe dependency and file-ownership
eligibility for future tasks; they do not authorize simultaneous write-owning
MRs or concurrent mutation of the plan. If truly concurrent implementation is
required, give each MR a separate execution-state artifact and define one owner
for the initiative-level rollup before work begins.

Update the active MR, progress, next action, discoveries, decisions, and
verification evidence:

- when a living-plan task starts and completes;
- after a material discovery, decision, or verification result;
- before compaction, handoff, task switching, or loss of the current context;
  and
- whenever work becomes blocked or stops before normal completion.

The checkpoint must leave enough durable state for a fresh Codex task to resume
without conversation history.

When an MR's implementation and verification are complete and the branch is
ready to publish, checkpoint that MR as `complete` before creating the MR:

- set its MR contract and `progress` entry to `complete`;
- add its ID to `completed_mrs` and clear `current_mr`;
- point `next_mr` and `next_action` at the next remaining MR, when one exists;
  and
- do not leave the MR `active` merely because GitLab has not merged it yet.

The plan describes the result that the branch will contribute when merged. Put
post-merge or human-owned work in an explicit follow-up instead of keeping the
implemented MR active. If this is the final MR in the plan, delete the plan in
the same branch; the deletion lands when the final MR merges, so completed
initiative plans do not remain in `docs/plans/`.

Task goals point to the durable plan and state the outcome; they do not duplicate
the plan. Imported or resumed conversation is supporting context, not the
system of record.

### Context Compression

- Reference canonical repository rules by path instead of copying their full
  contents into the plan. Repeat only constraints unique to the initiative or
  needed to prevent a likely execution error.
- Give each requirement one operational home. Do not restate the same condition
  under outputs, invariants, verification, and exit criteria unless the
  repetition changes how Codex must act.
- Keep research sources and revalidation requirements scoped to the MRs that
  depend on them.
- Prefer explicit ownership, dependencies, state transitions, stop conditions,
  and evidence locations over explanatory prose.

When saving implementation plans as files:

- Save them under `docs/plans/`.
- Always use Markdown (`.md`) for durable plan artifacts.
- Keep plan content at requirements altitude: context, requirements, critical
  files/areas, and verification approach.
- Avoid micro-step implementation checklists unless a detail is load-bearing.

In chat, use the format requested by the current collaboration mode or user.
