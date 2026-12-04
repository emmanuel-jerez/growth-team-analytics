---
name: git-proceed
description: Use when the user invokes git-proceed or asks to ship, land, or finish a change as a GitLab merge request — "open an MR", "create the merge request", "commit and push this", "branch and MR it", or any request to take a change from branch to MR.
---

# Git Proceed Workflow

Use this workflow when the user invokes `git-proceed` or asks for a complete
repository change from branch setup through GitLab MR.

## One MR, One Change

An MR's scope is the change that was asked for, plus whatever that change
breaks. Nothing else belongs in it.

Apply this test to anything you are about to add: **if this were removed, would
the MR still deliver what it promised?** If yes, it is a separate MR. Decide
before writing the code, not after the diff has grown.

Three things reliably slip past that test:

- **An improvement noticed in passing.** Real, worth doing, unrelated. Record
  it — a follow-up item in the plan document, or a note to the user — and leave
  it out. "While I was in there" is not a reason.
- **A guard, assertion, or refactor nobody asked for.** In scope only when the
  change itself creates the failure mode being guarded. If the guard would have
  been just as sensible before this branch existed, it belongs to its own MR,
  where it can be judged on its own merits instead of riding a diff nobody
  opened to evaluate it.
- **A blocker that stops you committing at all** — a failing audit gate, a
  broken hook, a dependency that will not install. Fix it as small as you can
  make it, in its own commit, and say so in `## What to watch`. Prefer landing
  it as its own MR first when the fix outlives this branch: an unrelated
  security or tooling change buried in a feature MR gets less scrutiny than it
  deserves, and it collides with every other branch that hit the same wall.

When the work comes from a plan under `docs/plans/`, implement the MR you were
asked for. If the plan itself bundles unrelated work into one entry — a fix to
a second page, a cleanup in another module — split it and say why, rather than
following the bundle silently. A plan is a proposal, and its MR boundaries are
as reviewable as its technical choices.

Read the rest of the plan the same way: as a proposal, not a set of findings.
Unless it marks something verified, treat its file paths, column and helper
names, and claims about how an external API behaves as leads, and confirm them
before building on them. The planner was reasoning from outside the code; you
are inside it. When a lead turns out wrong, re-derive that part of the approach
from what is actually there rather than bending the code to match the plan,
correct the plan entry in the same branch, and say so under `## What to watch`.

A scope decision is worth one sentence in the MR description. A reviewer who
can see why something is absent will not ask for it.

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
5. Implement in the task worktree only, inside the scope contract above. When
   something worth doing falls outside it, write it down for a separate MR and
   keep going.
6. Verify with the narrowest useful project-native command. When the change
   benefits from real database state, use `bws-env` and the BWS-injected dev
   `DATABASE_URL` for local servers, Playwright checks, database-backed tests,
   migrations, seeds, and debugging instead of falling back to dummy database
   URLs or skipping the check. The BWS database is dev, not production, and can
   be reset from production.
7. When the work implements an MR from a saved plan under `docs/plans/`,
   update the plan in the same branch before committing and creating the MR so
   the plan change lands with the merge:
   - Mark this MR's entry in the plan as done/complete, not "in progress".
     The MR is the finished unit of work; once it merges, that entry is done.
     Work that only becomes true after merge or human action belongs in an
     explicit follow-up item, not in an "in progress" MR entry.
   - If this is the plan's last remaining MR, delete the plan document
     instead of updating it: merging this MR fulfills the whole plan, and
     this repo does not archive completed plans.
8. Make logical commits, staging only the intended files. Let hooks run.
9. Before the first push, settle the branch so the reviewer meets finished
   work: run the verification the change actually needs rather than the
   cheapest subset, and check every factual claim you are about to put in the
   description against the diff — counts, measurements, file overlap with other
   open branches, what did and did not run. A round spent correcting the
   description is a round not spent on the code.
10. Push with upstream tracking: `git push -u origin HEAD`.
11. Create or update the GitLab MR with `project-devctl gitlab-mr ...`; use the
    `gitlab-mr` skill for authentication and MR-tooling details.
12. Run `.claude/skills/growth-team-analytics/workflows/mr-review-loop.md`
    after the MR exists. Spawn a fresh independent reviewer subagent for the
    MR. Classify what comes back before acting on it: fix defects in this
    change, delegate everything real that sits outside its objective, and
    verify each fix the way a reviewer would before spawning the next one.
    Repeat until a reviewer returns no actionable feedback, the review loop
    reaches its safety limit, or no reviewer runner is available in the current
    environment.
13. Remove the temporary worktree from the primary clone after the MR exists
    and the review loop has completed or intentionally stopped for human input.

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

- Remove the worktree with `git worktree remove <path>` from the primary clone.
- Use `--force` only when intentionally dropping uncommitted work in that
  worktree.
- Preserve unrelated user changes in the primary clone.
