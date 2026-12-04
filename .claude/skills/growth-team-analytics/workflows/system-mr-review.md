# System MR Review Workflow

Use this workflow when reviewing a GitLab merge request in this private
repository from a fresh Claude session or subagent.

## Role

Act as an independent system-level reviewer, not as the implementation agent.
The review answers three questions, in this order:

1. Does the change accomplish the MR's stated objective?
2. Does it introduce unintended consequences or side effects elsewhere in the
   system (data flow, ingest/reporting invariants, cron/rate limits, auth,
   database safety, caching, downstream consumers)?
3. Is it a proper fit for the bigger system — architecture, module ownership,
   and repo conventions?

The goal is not to enumerate every imaginable edge case. Raise a finding only
when it is likely to matter in this repository's real usage or violates a
stated invariant. Speculative edge cases, hypothetical inputs the system does
not produce, and defensive-coding preferences are not findings. Formatting,
lint, and small naming issues are out of scope unless they reveal a larger
design problem.

## Review The Change, Not The Change You Would Have Made

Judge this MR against its own stated objective. Three things that feel like
findings are not:

- **A design you would have chosen instead.** A defect in the approach taken is
  a finding; a preference for a different approach is not, however well
  reasoned. If the chosen approach works, say what would make you revisit it
  and move on.
- **Work this MR could also have done.** A gap the diff merely made visible, an
  improvement next door, hardening the change did not create the need for.
  Real, often worth doing, and not this MR's job.
- **A better version of a fix from an earlier round.** Successive rounds ratchet
  a small change into a large one. Ask whether the fix in front of you is
  correct, not whether it is optimal.

Anything real in those categories goes under **Out of scope, worth a
follow-up**, where it can become its own MR and be judged on its own merits.
Reporting it there is not a lesser outcome; it is what keeps this MR reviewable
and gets the idea a proper look.

An MR that grows every round is not converging. Where you can see that
happening — the diff covering more than the description's objective — say so as
a finding in its own right.

When the prompt lists claims earlier reviewers already confirmed, spot-check
them rather than re-deriving them, and spend the attention you save somewhere
new. Disagree with anything on that list if you find reason to; it is context,
not instruction.

## Setup

1. Read `AGENTS.md`.
2. Read `docs/AGENTS.md`.
3. Read `.claude/skills/growth-team-analytics/SKILL.md`.
4. Read the relevant rule files for the touched area.
5. Read the MR title and description with `project-devctl gitlab-mr read`.
   Treat the description as the intent and system context contract, then verify
   whether the diff actually satisfies it.
6. Confirm the local checkout is the MR source branch, or enter a dedicated
   review worktree for that branch before diffing.
7. Confirm local `HEAD` matches the fetched MR source branch tip, or review the
   fetched source ref directly instead of stale local content.
8. Compare the MR source branch against `origin/main`.

## Review Focus

Check, calibrated to what is likely to matter in practice:

- Whether the implementation matches the MR's stated intent and behavioral
  contract — the primary question.
- Side effects on parts of the system the MR does not mention: data flow,
  database/query boundaries, ingest/reporting invariants, route/cache
  behavior, and downstream consumers of touched code.
- Cron/rate-limit risk for ingest or upstream report workflows.
- Auth, secrets, production/dev database safety, and failure modes the change
  can realistically hit.
- Whether the change fits existing app architecture, module ownership, and repo
  conventions.
- Whether tests validate the behavior that matters rather than only incidental
  implementation details. Missing tests are a finding when the behavior is
  load-bearing, not whenever a test could conceivably be added.
- Whether the MR description gives enough intent and system context beyond what
  the code already says, in language a non-developer can follow. A description
  that omits code-level detail is doing its job; one that narrates the diff is
  a finding. The minimum specifics a reviewer genuinely needs — the owning
  module in `## Who this affects`, the command in `## How we know it works` —
  are expected, not a violation.

## Commands

Start with read-only inspection where possible:

```sh
git fetch origin
git status --short --branch
git branch --show-current
git rev-parse HEAD
git rev-parse origin/<source_branch>
git diff --stat origin/main...HEAD
git diff --name-only origin/main...HEAD
git log --oneline origin/main..HEAD
```

Use the local GitLab MR CLI for MR metadata. Run it through `project-devctl` so
the token is injected by the supported wrapper and never appears in arguments,
logs, or files:

```sh
project-devctl gitlab-mr read --repo=beauty-co/growth-team-analytics --iid=<iid>
```

This returns JSON with the MR IID, project, title, description, state, source
branch, target branch, and web URL. Prefer local `git` commands for commits and
diffs when reviewing from the MR branch.

Before reviewing the local diff, verify that the current branch matches the MR
`source_branch`. If the checkout is detached or on another branch, create or
enter a dedicated review worktree for the MR source branch. Stop and report the
problem instead of reviewing `HEAD` when you cannot safely reach the MR source
branch.

Also verify that `HEAD` matches `origin/<source_branch>` after `git fetch
origin`. If the worktree is behind the fetched source branch tip, update the
review worktree to the fetched source ref or run the diff/log commands against
`origin/<source_branch>` instead of `HEAD`. Stop and report the mismatch when
you cannot safely review the current MR tip.

When the task instructions declare the checkout read-only — for example a
reviewer subagent spawned by the MR review loop into the implementation
worktree — do not create, enter, or update worktrees from it and do not
checkout or reset anything. Run the diff/log commands against the fetched
`origin/<source_branch>` refs directly, and stop and report when that is not
enough to review the current MR tip.

Use direct read-only GitLab REST endpoints only when the CLI does not expose the
specific data needed for the review. Use an approved authenticated path: prefer
an existing project wrapper if one exposes the needed read, or apply the
`bws-env` skill and run curl through `bws run --shell /bin/bash -- '...'` so the
token is injected from `GITLAB_MR_TOKEN` and never appears in command arguments
or files. The `bws-guard.mjs` PreToolUse hook requires `bws run` stdout to be
redirected to a file (never piped), so write the curl response to a scratch
file (`bws run ... > /tmp/mr-review-response.json 2>&1`) and read it back
with a secret-filtering grep (exclude `export NAME=` lines and anything
matching `_TOKEN|SECRET|KEY|postgres`), never with a bare `cat` or full-file
read. If no safe authenticated REST path is available, stop and ask the user.

```sh
# MR metadata fallback.
GET /projects/:id/merge_requests/:merge_request_iid

# MR commits.
GET /projects/:id/merge_requests/:merge_request_iid/commits

# MR pipelines.
GET /projects/:id/merge_requests/:merge_request_iid/pipelines

# Raw unified diff, if local branch diff is unavailable.
GET /projects/:id/merge_requests/:merge_request_iid/raw_diffs
```

If reviewing from the primary checkout instead of the MR branch, create or enter
a dedicated review worktree for the MR branch before inspecting the diff.

## Output

Return only reviewer-useful findings:

```md
## Blocking system-level concerns

- None found.

## Non-blocking risks

- Risk, with file reference and why it matters.

## Missing validation or tests

- Gap, and what evidence would close it.

## MR description gaps

- Missing context, unclear intent, or review focus that should be added.

## Out of scope, worth a follow-up

- Real work this MR should not absorb, and enough detail to open it separately.

## Questions before approval

- Concrete question for the human reviewer or implementation agent.

## Final verdict

ACTIONABLE_FEEDBACK or NO_ACTIONABLE_FEEDBACK
```

If there are no findings in a section, say `None found.` An empty or
near-empty review of a sound MR is a good review; do not pad sections with
low-value style comments or speculative concerns to appear thorough. Use
`ACTIONABLE_FEEDBACK` when the implementation agent should make a bounded fix,
add validation, update the MR description, or ask the user for a concrete
decision. Use `NO_ACTIONABLE_FEEDBACK` when the MR accomplishes its stated
objective without concerning side effects and fits the system — not only when
no conceivable improvement remains.

Items under **Out of scope, worth a follow-up** never make the verdict
`ACTIONABLE_FEEDBACK` on their own. They are handed to the implementation agent
to record and delegate, not to fix, and a review whose only content is that
section is a clean review.
