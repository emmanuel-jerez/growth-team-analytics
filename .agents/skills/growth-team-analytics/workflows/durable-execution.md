# Durable Execution

Use this workflow when work needs a saved plan, spans handoffs or compaction,
or must resume without relying on conversation history.

## Select The Smallest Contract

- Use a lightweight plan for one bounded MR, one execution owner, and no durable
  cross-domain coordination.
- Use a living plan for multiple MRs, multiple domains, high-risk work,
  dependencies outside the current task, or work likely to cross a context
  window.
- Start from `references/execution-plan-template.md`. Delete unused template
  sections instead of leaving placeholders that look like active requirements.
- Keep one living plan under `docs/plans/` as the system of record. Conversation,
  imported task history, `/goal`, issue text, and MR descriptions may point to
  it but do not replace it.

## Start Or Resume

1. Load `AGENTS.md`, `docs/AGENTS.md`, this skill, and the routed rules.
2. Read the entire durable plan without relying on a prior task summary.
3. Verify the current branch, worktree, dependency state, and external facts
   that the plan marks as load-bearing.
4. Confirm that at most one MR is active and that the current task owns its
   writable paths.
5. Set the active MR or execution step, status, and `next_action` before making
   implementation edits.
6. If `/goal` is available, keep its objective short and point it at the plan,
   for example: `Execute MR-03 from docs/plans/example.md through its exit
conditions.` The plan carries the detail and evidence.

When prior-task import or chat resume is available, use it only to recover
helpful context. Reconcile every imported claim against the checked-in plan,
repository state, and current official contracts before acting.

## Checkpoint Protocol

Checkpoint after a material discovery or decision, verification result, task
switch, compaction warning, handoff, block, or normal completion.

Update the plan in one coherent edit:

1. current status, active MR or step, and exact `next_action`;
2. completed outputs and remaining acceptance criteria;
3. discoveries with evidence and impact;
4. decisions with rationale and rejected alternatives when they constrain
   later work;
5. verification commands with pass, fail, or not-run status;
6. unresolved risks, dependencies, and the minimum unblock condition; and
7. branch, worktree, commit, and MR identifiers needed to resume safely.

For a checkpoint commit that cannot contain its own Git object ID, set
`head_sha: resolve_from_head_ref`, include the exact `head_ref`, and record the
last reviewed or implementation SHA separately. A resume must resolve the ref
and compare it with the checked-out branch before acting.

Keep checkpoint evidence bounded and secret-free. Record conclusions and
attributable identifiers, not raw prompts, transcripts, tool payloads, command
logs, environment dumps, database contents, or credentials.

## Fresh-Task Resume Test

Before a living plan can be called durable, perform one resume test:

1. checkpoint the active state;
2. read only repository guidance, the durable plan, and current repository
   state;
3. state the next action, owned paths, prohibitions, and remaining verification;
4. compare that reconstruction with the implementation owner's intended state;
5. fix the plan if any material fact required conversation history.

The test may happen in the same task with conversation context deliberately
ignored. A new user-visible task is not required unless the user asks for one.

## Completion

- Satisfy every acceptance and exit condition.
- After the current MR's implementation and verification are complete, but
  before its branch is published, record that MR as `complete`, add it to
  `completed_mrs`, clear `current_mr`, and select the next MR and `next_action`.
  This is prospective branch state: it becomes repository truth when the MR
  merges, so an open GitLab MR is not a reason to leave the plan entry active.
- Before the first independent review, record every final verification result,
  external identifier, and completion fact already knowable from the
  implementation. Do not defer deterministic dry-runs or create a checkpoint
  solely to request review or capture approval.
- For a multi-MR living plan that must persist review evidence before the next
  MR, record the first clean review and all remaining completion state in one
  coherent checkpoint, then obtain one fresh final review of that tip. Keep the
  final confirming verdict external so recording it cannot invalidate itself.
- For the final MR, delete the initiative plan in that branch instead of
  setting it to complete. The deletion lands with the MR that fulfills the
  plan, preventing completed initiative plans from accumulating.
- Archive a reusable plan only when it remains useful as a decision record.
  Keep it outside this final-MR deletion rule only when the plan explicitly
  serves as a reusable decision record rather than initiative execution state.
