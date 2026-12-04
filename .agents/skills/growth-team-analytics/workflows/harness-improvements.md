# Harness Improvements

Use this workflow only after an originating MR's independent review loop
produces consequential evidence about Codex failure, delay, repetition, or a
missing capability. Keep the originating MR implementation scope pure.

## Qualification

A follow-up candidate qualifies only when all are true:

1. evidence is attributable to the originating task, review iteration, commit,
   or command result;
2. the problem is repeated, deterministically reproducible, or a material
   one-off safety failure;
3. the smallest durable Codex surface is identified;
4. a bounded baseline-versus-candidate evaluation can disprove the proposal;
5. false-positive and maintenance risks are explicit; and
6. the proposal needs no new credential, production mutation, automatic merge,
   or unrelated product change.

Use `references/harness-improvement-candidate.schema.json` for the candidate
record and store qualifying records as
`docs/harness-improvements/<candidate-id>.json` on the follow-up branch.
Summarize evidence; never store prompts, transcripts, tool payloads, raw
command output, secrets, or business data.

When nothing qualifies, finish the originating MR normally. Do not create an
empty candidate record, branch, worktree, commit, or MR.

## Originating MR

- Fix anything required for the originating MR's correctness, safety, or
  acceptance in that MR.
- Do not add unrelated hooks, skills, agents, MCP changes, or guidance to its
  diff.
- After a follow-up MR exists, add one concise provenance bullet to the
  originating MR's `What to watch`: observed problem, originating review or
  commit, and follow-up MR link. Do not broaden the title or short version
  because the implementation scope did not change.

## Independent Follow-Up

Create a separate harness-only follow-up MR for every qualifying candidate.

1. Fetch current `origin/main`.
2. If the improvement is independent of the originating MR, create a new
   worktree and harness-only branch from `origin/main`.
3. If it needs unmerged originating code, wait for that MR to merge. Use a
   stacked MR only when the dependency cannot wait, and state the source/target
   relationship explicitly in both MR descriptions.
4. Add the candidate record, the smallest durable change, and its evaluation.
5. Confirm `git merge-base --is-ancestor <originating-only-commit> HEAD` is
   false for an independent follow-up and inspect
   `git log --oneline origin/main..HEAD`.
6. Run focused evaluation plus the repository checks required by the touched
   surface.
7. Commit without bypassing hooks, push, and open a linked harness-only GitLab
   MR with `follow_up_mr_link: null` and `review_outcome: pending`. Never merge
   it.
8. Before starting either next review, record the MR link in the candidate,
   commit and push that link-bearing follow-up tip, add the concise provenance
   bullet to the originating MR, and update both MR descriptions as needed.
9. Run `workflows/mr-review-loop.md` again for the originating MR because its
   description changed, then run it independently for the follow-up MR.
10. Leave `review_outcome: pending` until human review or merge establishes an
    accepted, rejected, reverted, or unused outcome. Any later candidate,
    source-branch, or MR-description update invalidates the prior verdict: push
    the change and run a fresh review loop. The final source tip and MR
    description must be the versions accepted by the newest fresh reviewer.
11. Remove both temporary worktrees only after their MRs exist and their review
    loops have completed or intentionally stopped for human input.

Human review and merge are the acceptance gate. Rejected, reverted, and unused
outcomes remain valid evidence for the monthly scorecard.
