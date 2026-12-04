# MR Review Loop Workflow

Use this workflow after an implementation session creates or updates a GitLab
MR for this repository.

## Goal

Automatically run independent system-level reviewer agents until the MR has no
more actionable reviewer feedback.

The loop exists to confirm the MR accomplishes its objective, catch unintended
consequences and side effects, and check system fit — not to exhaust every
imaginable edge case. A loop that ends after one clean review is the expected
outcome for a sound MR, not a sign the reviewer was insufficiently thorough.

**The loop reviews the MR; it does not grow it.** A reviewer judges the change
against its own stated objective. Work the MR could also have done, a design
the author did not choose, and improvements adjacent to the diff are not
findings — they are follow-ups, and they belong to their own MRs. An MR that
absorbs each round's good ideas gets larger and less reviewable with every
round that was supposed to settle it.

The implementation agent remains responsible for code changes, verification,
commits, pushes, MR description updates, and final cleanup. Reviewer agents are
fresh independent checkers.

## Runner Contract

Spawn each reviewer with the Agent tool as a fresh `general-purpose` subagent:

- Run the reviewer synchronously (`run_in_background: false`) so its verdict is
  available before deciding the next loop step.
- Start a brand-new Agent call for every iteration. Do not continue a previous
  reviewer with `SendMessage`; a reused reviewer is no longer an independent
  checker.
- The reviewer's final message is the review result. Preserve it before making
  fixes; it is not shown to the user automatically.
- The implementation worktree is read-only for reviewers. Claude subagents
  share the parent's filesystem, so a reviewer must never checkout, reset, or
  otherwise mutate the implementation worktree. If the reviewer finds the
  local checkout stale or on the wrong branch, it must diff
  `origin/<source_branch>` directly after `git fetch origin`, or the loop
  driver should respawn it with `isolation: "worktree"`, instead of updating
  the implementation checkout.

If the Agent tool is unavailable in the current environment, stop after MR
creation or update and tell the user that the automatic review loop cannot
start.

## Safety Limit

Run at most 10 review iterations for one MR without human input.

Stop and ask the user when:

- The same concern appears after two attempted fixes. The same _class_ of
  concern in a new location counts: three rounds correcting one wrong claim in
  three different files is the loop running the search step 2 of **Before Each
  Reviewer** should have run.
- The reviewer asks a product, business, architecture, or risk-acceptance
  question the implementation agent cannot answer from repo context.
- A fix would materially expand scope beyond the MR's stated intent.
- Three consecutive rounds pass without a defect in the change. A defect
  introduced by an earlier round's fix counts — it is part of the change now,
  and a loop still surfacing those has not finished converging. What does not
  count is a round producing only description corrections, delegated
  follow-ups, or design preferences. At that point the loop is polishing, and
  polishing has no natural end: report what the recent rounds actually produced
  and let the user decide whether to continue.
- The loop reaches 10 review iterations.

## Before Each Reviewer

The loop is only as short as the branch is finished. Before spawning any
reviewer, including every reviewer after the first:

1. **Verify your own fix the way a reviewer would.** A fix that adds a guard
   ships with the test that fails without it, in the same commit. A fix that
   reorders work ships with the measurement showing the reorder helps. Most
   avoidable rounds are a reviewer catching a problem in the previous round's
   fix.
2. **Fix the class, not the instance.** A reviewer reports one location; it is
   rarely the only one. Before pushing, grep for the wrong text itself — the
   claim, name, number, or path you just corrected — and fix every other
   occurrence in the same commit. A reviewer who reports the sibling next round
   has spent a whole iteration on a finding you already understood.

   The sweep copies a correction; it does not start new work. It stays inside
   the files this branch already touches, and it replaces text, never behavior.
   A sibling that needs a code change, a test, or a decision is a follow-up —
   the loop does not grow the MR (see Goal), and the Safety Limit's
   scope-expansion stop condition applies to a sweep like anything else.

   When a fix is a rewording, re-read the result against the code it describes:
   a correction can be true and still lose the meaning the original carried.

3. **Re-check the description against the diff.** Counts, measurements, which
   commands ran, which files this branch shares with other open branches.
   Description-only rounds are pure overhead and are entirely preventable.
4. **Reconcile with the target branch when it has moved.** Merge it, re-run the
   verification on the merged tree, re-read any convention the merge brought in
   — a repo rule can change under a long-running branch, and the branch that
   merged the change is expected to follow it — and re-check the settled list
   against what the merge changed.
5. **Push whatever the four steps above produced**, including a merge commit.
   A reviewer reads the fetched source ref, so a commit that exists only
   locally is invisible to it: the round gets spent on a branch-state mismatch
   instead of on the change, and the tree these steps exist to produce goes
   unreviewed.

## Review Iteration

After the MR exists and the source branch is pushed:

1. Extract the MR IID from the GitLab MR URL or reference.
2. Complete **Before Each Reviewer** above.
3. Spawn a fresh reviewer subagent with the Reviewer Prompt below and wait for
   it to complete. Include the **settled list** (see below) as context.
4. Read and preserve the reviewer result before making fixes.
5. Classify findings:
   - **Actionable:** a defect in what this MR does — it misses its objective,
     breaks something else, lacks validation for behavior it introduces, or the
     description misstates it. Fix these.
   - **Delegate:** real, worth doing, and outside this MR's objective. An
     adjacent improvement, a pre-existing gap the diff merely revealed, a
     hardening idea the change did not create the need for. Record it as a
     follow-up — a plan item, or a note to the user — and say in the MR
     description that it was raised and deferred. Do not fix it here, and do
     not let it hold the loop open.
   - **Human decision:** ambiguous tradeoffs, product questions, risk
     acceptance, or architecture changes outside the MR scope.
   - **No action:** a design alternative offered without a defect in the chosen
     one, speculative hardening, low-value style comments, duplicate findings
     already fixed, or suggestions contradicted by repo rules.
6. If there are actionable findings, fix them in the implementation worktree.
7. Run the narrowest useful verification for the fixes.
8. Commit and push the fixes without bypassing hooks.
9. Update the MR description if the fix changes intent, behavior, verification,
   risk, or review focus, or if a finding was delegated.
10. Update the settled list: add what this reviewer derived and confirmed, and
    drop or re-confirm any existing entry the round's fix could have
    invalidated.
11. Return to step 2 for the next round. The next reviewer is a new fresh
    subagent, never the previous one resumed, and it starts only after
    **Before Each Reviewer** has been completed again.

## The Settled List

Fresh reviewers are independent, which is the point — and it means each one
re-derives the same arguments from scratch unless told what has already been
established. Keep a short running list of the load-bearing claims a reviewer
has confirmed, one line each, and pass it to the next reviewer as context:

```text
Already confirmed by earlier reviewers (spot-check, do not re-derive):
- <claim>, confirmed round <n>
```

Every entry was confirmed against a particular tip, and two things move that tip
before the next reviewer reads it: the round's own fix, and a target-branch
merge from step 4 of **Before Each Reviewer**. Drop any entry whose argument
rests on code either of them touched, or carry it only after re-confirming it
yourself. A stale entry is worse than no entry: it tells the next reviewer not
to look where the change just moved.

This is context, not instruction. A reviewer is free to disagree with anything
on the list and should say so if it does. The purpose is to spend round four's
attention somewhere round one has not already been.

## Reviewer Agent Prompt

Use this prompt shape when spawning the reviewer:

```text
Review GitLab MR !<iid> for <absolute-repo-or-worktree-path>, source branch
<source-branch>, target branch <target-branch>.

Use the repo-local system MR review workflow:
<absolute-repo-or-worktree-path>/.claude/skills/growth-team-analytics/workflows/system-mr-review.md

You are a fresh independent reviewer. Review at the system level, not as the
implementation agent. Answer three questions: does the change accomplish the
MR's stated objective, does it introduce unintended consequences or side
effects elsewhere in the system, and does it fit the bigger system. Do not
hunt for every imaginable edge case; report only findings likely to matter in
this repository's real usage. Finding nothing wrong with a sound MR is a
successful review.

Judge this change against its own objective. Work the MR could also have done,
a design it did not choose, and improvements adjacent to the diff are not
findings — put anything real of that kind under "Out of scope, worth a
follow-up" so it can become its own MR. A defect in the chosen approach is a
finding; a preference for a different approach is not.

<settled-list-if-any>

Treat <absolute-repo-or-worktree-path> as read-only: never checkout, reset, or
otherwise mutate it. If the checkout looks stale or is on the wrong branch, run
`git fetch origin` and review `origin/<source-branch>` directly instead of
updating the checkout.

Use `project-devctl gitlab-mr read --repo=beauty-co/growth-team-analytics
--iid=<iid>` for MR metadata, then inspect the local branch diff in
<absolute-repo-or-worktree-path> against origin/main.

Return only:
1. Blocking system-level concerns
2. Non-blocking risks
3. Missing validation or tests
4. MR description gaps
5. Out of scope, worth a follow-up
6. Questions before approval
7. Final verdict: ACTIONABLE_FEEDBACK or NO_ACTIONABLE_FEEDBACK

Items under "Out of scope, worth a follow-up" do not make the verdict
ACTIONABLE_FEEDBACK on their own.

Treat formatting, lint, and minor style as out of scope unless they reveal a
larger design problem.
```

## Stop Condition

Stop the loop when the newest fresh reviewer returns:

```text
Final verdict: NO_ACTIONABLE_FEEDBACK
```

The implementation session should then report:

- MR URL
- number of review iterations
- fixes committed after reviewer feedback
- verification run after the final fixes
- anything delegated to a follow-up MR, and where it is recorded
- whether any human-decision items remain

A loop that ran long is worth a sentence explaining why: rounds spent on the
original change, rounds spent on earlier fixes, and rounds spent on the
description are different problems with different remedies.
