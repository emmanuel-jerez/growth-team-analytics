# Git Proceed Workflow

Use this workflow when the user invokes `git-proceed` or asks for a complete
repository change from branch setup through GitLab MR.

## One MR, One Change

An MR contains the change the user asked for and whatever that change breaks.
Before adding adjacent work, ask: **if this were removed, would the MR still
deliver what it promised?** If yes, leave it for a separate MR.

- Record improvements noticed in passing as follow-ups instead of implementing
  them in the current branch.
- Add a guard, assertion, test, or refactor only when the requested change
  creates the need for it or it is necessary to prove the promised behavior.
- Keep a blocking repository or tooling repair as small and separate as
  practical when that repair outlives the current change.

Apply the same boundary during independent review. A reviewer can expose useful
work without making it part of the reviewed MR.

## Flow

1. Inspect repository state: path, branch, worktrees, remotes, dirty files,
   default base branch, forge host, and existing MR when relevant.
2. Create or reuse an isolated task worktree. Prefer a sibling worktree from the
   primary clone unless the current checkout is already an isolated task
   worktree.
3. Derive a branch name as `<type>/<kebab-case-slug>`.
4. Make the task worktree dependency-ready before implementation verification,
   scripts, hooks, or commits. For this repo, fresh worktrees do not include
   `node_modules`; run `pnpm install --frozen-lockfile` before any `pnpm`
   script or Husky hook needs local package executables.
5. Implement in the task worktree only, within **One MR, One Change**. Record
   worthwhile adjacent work as a follow-up instead of growing the branch.
6. Verify with the narrowest useful project-native command. When the change
   benefits from real database state, use `bws-env` and the BWS-injected dev
   `DATABASE_URL` for local servers, Playwright checks, database-backed tests,
   migrations, seeds, and debugging instead of falling back to dummy database
   URLs or skipping the check. The BWS database is dev, not production, and can
   be reset from production.
7. If the work implements an MR from a saved plan under `docs/plans/`, update
   the plan after implementation and verification are complete but before the
   branch is committed and published:
   - Mark the current MR contract and progress entry `complete`, add it to
     `completed_mrs`, clear `current_mr`, and select the next remaining MR and
     `next_action`. The plan describes what this branch will contribute when
     merged, so do not keep the implemented MR `active` while its GitLab MR is
     open.
   - If this is the plan's final MR, delete the plan document in this branch
     instead. Its deletion is part of the final MR and takes effect on merge.
   - Keep post-merge or human-owned work as explicit follow-up state; do not use
     an `active` MR entry to represent it.
8. Before the first push, apply **Pre-review Stabilization** from
   `workflows/mr-review-loop.md`: finish every deterministic validation case,
   checkpoint all knowable branch facts, draft the complete MR title and
   description, and prepare the smallest complete publication batch.
9. Make logical commits, staging only the intended files. Let hooks run. Do not
   create approval-only, review-request, or review-result commits.
10. Push with upstream tracking: `git push -u origin HEAD`.
11. Create or update the GitLab MR with `project-devctl gitlab-mr ...`; use the
    `gitlab-mr` skill for authentication and MR-tooling details.
12. Finish any unavoidable post-creation self-link or provenance update in one
    coherent publication batch. Do not start review until the source tip and MR
    descriptions are stable.
13. Run the remaining `workflows/mr-review-loop.md` procedure after the MR
    exists. Discover the
    supported reviewer runner, then spawn a fresh independent reviewer for the
    MR. If the reviewer returns actionable feedback, fix it in the
    implementation worktree, verify, commit, push, update the MR description
    when needed, then spawn a new reviewer. Repeat until a reviewer returns no
    actionable feedback, the review loop reaches its safety limit, or no
    supported reviewer runner is available in the current Codex environment.
14. Assess whether the originating task or review loop produced consequential
    Codex feedback under `workflows/harness-improvements.md`.
    - If no candidate qualifies, create no extra record, branch, worktree,
      commit, or MR.
    - If a candidate qualifies, keep the originating implementation scope
      unchanged and create a separate harness-only follow-up from current
      `origin/main`.
    - If the improvement needs unmerged originating code, wait for merge or
      declare an explicit stacked-MR relationship.
    - Link the follow-up from one concise provenance bullet in the originating
      MR, run an independent review loop for the follow-up, and never merge
      either MR.
15. Remove every temporary implementation and follow-up worktree from the
    primary clone after its MR exists and review loop has completed or
    intentionally stopped for human input.

## Codex Feedback Assessment

Use evidence from the current task and review iterations; do not mine prompts,
transcripts, tool payloads, raw command logs, secrets, or business data.

A follow-up requires an attributable observed problem, recurrence or a
deterministically reproduced material safety failure, the smallest durable
surface, a bounded baseline-versus-candidate evaluation, and explicit
false-positive and maintenance risks. Record it with
`references/harness-improvement-candidate.schema.json`.

For an independent candidate:

1. fetch current `origin/main`;
2. create a distinct worktree and harness-only branch from `origin/main`;
3. verify the branch contains no originating-only commits;
4. implement and evaluate only the harness improvement;
5. commit and push the candidate with a pending outcome, then open its GitLab
   MR;
6. record the MR link, commit and push the link-bearing follow-up tip, and
   update the originating MR provenance;
7. rerun `workflows/mr-review-loop.md` for the originating MR description and
   independently for the follow-up MR; and
8. keep the outcome pending until the human gate. Every later source-branch or
   MR-description update requires a fresh review loop, so cleanup begins only
   after the final source tip and MR descriptions have the newest verdicts.

The normal outcome is no follow-up MR when the evidence does not meet the
qualification threshold.

## MR Description

The description is the change's record for everyone who will not read the code.
Developers have the diff; nobody else does. Write so a teammate outside
engineering finishes the description knowing what changed, why, and what is now
different, and so a reviewer knows where to spend their judgment.

Three rules govern every section:

- Answer the heading's question in plain, complete sentences. If an answer only
  makes sense to someone who has already read the diff, it is the wrong answer.
- Describe behavior and outcomes, never the edit itself. No file lists, no
  changed function or type names, no walkthrough of the commits.
- Name things the way the team names them. Prefer the report, page, or metric
  over the module or table behind it, and spell out shorthand on first use.

`## The short version` and `## How we know it works` are always present. Use the
other headings only when they have something to say; a small change with three
honest sections beats the same change padded out to eight.

```md
## The short version

Two or three sentences: what changed, why, and the one thing to take away.
A reader who stops here should not come away misled.

## What prompted it

The problem, request, or gap that made this worth doing, described as it was
experienced rather than as it appears in the code.

## What's different now

What the system observably does differently: numbers that move, pages that
behave differently, work nobody has to do by hand anymore. Say so plainly when
the honest answer is "nothing visible yet." Cover what happens when it goes
wrong, and any limits it now depends on — who is allowed to see it, what data
has to be present, when it is allowed to run.

## Who this affects

The people, pages, reports, or scheduled jobs that meet this change, including
anyone downstream who did not ask for it but will feel it.

## Why this approach

The real alternative that was considered and why it lost. Omit this section
rather than inventing a rejected option.

## How we know it works

- [ ] `command` — and what passing it actually demonstrates

Include meaningful manual checks. A command nobody ran does not belong here.

## What to watch

Anything deliberately left undone, anything still uncertain, and anything worth
checking again after this ships.

## Where a reviewer should look

The one or two judgment calls that genuinely need a second opinion, not a
checklist of everything the change touched.
```

Naming a module, table, or command is fine where a reviewer genuinely needs it,
most often under `## Who this affects` or `## How we know it works`. Keep it to
the minimum that makes the point: a description with no specifics at all is as
unreviewable as one that narrates the diff.

## Cleanup

- Remove implementation and qualifying follow-up worktrees with
  `git worktree remove <path>` from the primary clone.
- Use `--force` only when intentionally dropping uncommitted work in that
  worktree.
- Preserve unrelated user changes in the primary clone.
