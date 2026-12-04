# Dependency Waiver Expiry Automation

## Objective

Dated waivers in `minimumReleaseAgeExclude` (`pnpm-workspace.yaml`) carry a
"Remove after YYYY-MM-DD" comment, but nothing fires on that date, so entries
rot until someone happens to look. As of 2026-08-13 two waiver groups are
already past their removal dates and a third expires 2026-08-14.

Three deliverables: clean up the expired entries, add a deterministic expiry
check that turns red within a day of any waiver going stale, and add a
scheduled agent that converts a stale waiver into a removal MR for a human to
review. Detection is deterministic and never an agent; the agent layer only
does the part that needs judgment (edit, verify, open the MR).

## Governing Context

- Rules: `AGENTS.md`, `docs/AGENTS.md`,
  `.claude/skills/growth-team-analytics/SKILL.md`, and the `git.md`,
  `security-env.md`, `typescript.md`, and `docs-plans.md` rule files. When
  Codex implements instead, use the same-named twins under
  `.agents/skills/growth-team-analytics/`.
- Critical paths: `pnpm-workspace.yaml` (the `minimumReleaseAgeExclude` and
  `overrides` blocks), `docs/dependency-policy.md`, the `scripts/check-*.mjs`
  checker family, `package.json` scripts, `.gitlab-ci.yml`.
- History: the 7-day gate and its waiver mechanism are documented in
  `docs/dependency-policy.md`, which also records the 2026-08-13 incident
  where a re-opened `nanoid` advisory blocked commits repo-wide — the reason
  these waivers exist and the reason their cleanup keeps recurring.

## Verified Facts

Each of these was confirmed against the repository on 2026-08-13. State them
as established; the plan's shape rests on them.

1. `minimumReleaseAgeExclude` holds four entries under three dated comments:
   `brace-expansion@5.0.9`, `esbuild@0.28.1`, and `@esbuild/*` share one
   comment ("Remove after 2026-08-06"), `fast-uri@3.1.5` has its own
   ("Remove after 2026-08-07"), and `nanoid@3.3.18` has its own ("Remove
   after 2026-08-14"). The first two groups are already expired. One comment
   covering several entries is therefore a legal shape the checker must
   accept.
2. The YAML comments are the only machine-readable location of the removal
   dates for the expired groups. `docs/dependency-policy.md` records a
   removal date only for the `nanoid` waiver (in the `GHSA-2v37-7h3g-55p8`
   entry, which says "the `overrides` pin stays").
3. Every waived package is also pinned in `overrides` at the same version.
   Removing a waiver never removes its pin; the policy doc states this
   explicitly for `nanoid` and the pattern holds for all four.
4. The repository has an established checker-script pattern: standalone
   `scripts/check-*.mjs` files wired through `package.json` scripts (for
   example `vercel:check-cron-config` inside `build`,
   `check-agent-guidance.mjs` inside `agent:check`), with `node --test`
   suites run by `agent:check`.
5. `.gitlab-ci.yml` runs two jobs: `verify` on MR pipelines and pushes to
   `main`, and `managed-agent-drift-audit` on schedules only. The scheduled
   pipeline is live and green, and adding another schedule-scoped job is an
   established pattern in that file.
6. The Vercel production `buildCommand` chains `pnpm build`, and `build`
   chains `agent:check`. Anything wired into `build` or `agent:check`
   therefore gates production deploys — a waiver expiring at midnight would
   block a hotfix deploy. The expiry check must not live there.
7. The managed-agent fleet (`agent-definitions/`) is read-only analytics over
   the agent-tools endpoints, with deployments that pin agent versions.
   Nothing in it has repository write access; it is the wrong home for a
   repo-editing chore, and this plan does not touch it.

## Leads To Confirm

Starting points, not conclusions. Confirm each before building on it.

- ~~**Removing an expired waiver should be a no-op beyond the YAML.**~~
  **Settled in MR 1 (2026-08-13), and it holds.** A frozen-lockfile install
  passed with no lockfile change; `pnpm-lock.yaml` records `overrides` but
  not `minimumReleaseAgeExclude`, so a waiver removal has no lockfile
  surface at all. The pass is not vacuous: pnpm 11 verifies every
  lockfile entry against `minimumReleaseAge` on a frozen install
  ("Verifying lockfile against supply-chain policies (824 entries)"), and a
  negative control that also dropped the still-valid `nanoid` waiver failed
  with `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION`, naming the entry and its
  publish timestamp. MR 3 can rely on this safety rail.
- **MR 2 should account for what pnpm already enforces, which is only half
  the contract.** Per the negative control above, pnpm fails loudly when a
  waiver is missing too early, so removing one prematurely cannot slip
  through. It is silent in the other direction: a waiver kept past its date
  is merely permissive, and nothing complains. That asymmetry is the whole
  reason MR 2's checker exists — scope it to staleness, not to re-deriving
  what pnpm already blocks. It also cheapens the registry cross-check lead
  below: pnpm's own violation message carries the real npm publish timestamp
  for any entry that is actually too young.
- **The MR 3 mechanism is the load-bearing unknown; settle it before
  building anything.** Candidates: a scheduled local Claude Code task on the
  operator's machine (all repo tooling, `project-devctl`, and hooks already
  work there, but it depends on that machine being on); a scheduled CI job
  running headless `claude -p` (clean container, but needs a GitLab project
  access token with write and API scope provisioned as a masked CI/CD
  variable — a new secret, never in repo files); or a Claude cloud routine,
  which must first be confirmed to support GitLab repositories at all. If
  none is workable without disproportionate provisioning, stop after MR 2 —
  see the stop-point note in the MR breakdown.
- A red scheduled pipeline notifies the schedule owner by email today
  (drift-audit precedent). Confirm that is a loud enough channel; the
  operational-alerts Slack path is app-runtime code and probably not worth
  extending for this.
- ~~An optional registry cross-check (npm publish timestamp + 7 days, rather
  than trusting the comment).~~ **Settled in MR 2 (2026-08-13): not built.**
  The first iteration compares the comment's date to today and makes no
  network call. The asymmetry decides it — a comment dated too late costs a
  few extra days of a waiver nobody needed, while a comment dated too early
  makes the check fire early, and the removal it prompts is caught by pnpm's
  own frozen-install violation, which names the true publish timestamp. Glob
  entries like `@esbuild/*` have no single publish date to check against
  anyway, and a scheduled job that reaches the npm registry can go red for
  reasons that have nothing to do with a waiver.
- ~~`pnpm` itself can rewrite `pnpm-workspace.yaml` and may drop comments.~~
  **Settled: it preserves them.** pnpm 11.2.2 rewriting the file through
  `pnpm config set --location project` kept every comment, including one
  directly above the key being modified. Comment loss is therefore not a
  routine pnpm behavior to design around; the checker's no-parseable-date
  failure still covers it whatever the cause, editor or tool.

## Requirements

### MR 1 — expired-waiver cleanup — DONE

- Remove every `minimumReleaseAgeExclude` entry past its removal date at
  implementation time: the `brace-expansion@5.0.9` / `esbuild@0.28.1` /
  `@esbuild/*` group and `fast-uri@3.1.5` today, plus `nanoid@3.3.18` if
  implemented after 2026-08-14 (otherwise leave it and say so in the MR).
- Update the `docs/dependency-policy.md` sentences that instruct each
  removal being acted on, so no doc text still asks for a removal that has
  happened.
- Leave `overrides`, `auditConfig`, and `allowBuilds` untouched.

Acceptance: no exclusion entry remains whose date has passed;
`pnpm install --frozen-lockfile` passes with no lockfile diff; `pnpm audit
--audit-level=high` still passes.

Outcome, 2026-08-13: the two expired groups were removed; `nanoid@3.3.18`
stayed, because its window closes 2026-08-14. No `docs/dependency-policy.md`
edit was needed — the second requirement turned out to be vacuous for this
MR, which confirms verified fact 2 more sharply than stated: the doc's only
removal instruction is the `nanoid` one, and that removal has not happened
yet. The expired waivers had no doc-side instruction at all, which is
precisely the gap MR 2 closes.

### MR 2 — deterministic expiry check — DONE

- A checker script under `scripts/` following the existing `check-*`
  conventions, with a `node --test` suite wired into `agent:check` like its
  siblings.
- The contract it enforces: every `minimumReleaseAgeExclude` entry must be
  covered by a "Remove after YYYY-MM-DD" comment (a comment may cover the
  entries that follow it, per the current file's grouped shape); the check
  fails when today is past any date, and fails on any entry with no
  parseable date. That second failure mode is deliberate — it forces new
  waivers into the dated format and catches comment loss.
- Wire it as its own job in the scheduled pipeline, alongside
  `managed-agent-drift-audit`. It must not run inside `build` or
  `agent:check`'s checker chain in a way that gates production deploys
  (verified fact 6). Whether it also runs in the MR-pipeline `verify` job is
  an explicit decision for the implementer: it makes expiry visible on every
  MR, but a date rollover would then redden unrelated MRs overnight —
  schedule-only is the recommended starting point; document whichever choice
  is made in the job's comment.
- Add the standing contract to `docs/dependency-policy.md`: every exclusion
  entry requires a dated removal comment, and the named script enforces it.
- Raised in MR 1's review, worth folding in here: that document already
  requires a recorded rationale and removal condition for every _audit_
  exception, but nothing equivalent for a release-age waiver. So a waiver's
  approval trail lives only in the MR that added it, and deleting the
  comment erases it — MR 1 removed four entries whose only surviving record
  is `docs/plans/ux-ui-audit-remediation.md`, itself slated for deletion.
  Extend the standing contract to cover the approval, not just the date.
- Also raised in MR 1's review: the comment MR 1 deleted dated the `esbuild`
  group to 2026-07-30, but the registry says 2026-06-11. Hand-written dates
  drift, which is a point in favour of the registry cross-check lead above
  rather than trusting comments alone.

Acceptance: against the post-MR-1 file the check passes; against a synthetic
entry with a past date it fails; against an entry with no dated comment it
fails; the scheduled pipeline shows the job green.

Outcome, 2026-08-13: built as `scripts/check-dependency-waiver-expiry.mjs`
(`pnpm check:dependency-waivers`), with the contract split in two rather than
wired to one trigger. Expiry — which only the calendar can break — runs in a
new schedule-only `dependency-waiver-expiry` job, as recommended. Shape — a
missing or unparseable date, or a waiver absent from the new ledger — is
asserted against the real files by the sibling `node --test` suite that
`agent:check` runs, so a commit that breaks it fails on its own MR rather than
on someone else's pipeline the next morning. That assertion is pinned to a
fixed date and cannot redden a build or a deploy as a waiver ages, which is
what verified fact 6 was protecting.

The approval-trail gap raised in MR 1's review is closed by a `### Waiver
ledger` subsection in `docs/dependency-policy.md`, and the checker requires
every waived spec to appear there. An unenforced documentation requirement is
the failure mode this whole plan exists to fix, so adding one here would have
been self-defeating.

Follow-up this MR leaves behind: `nanoid@3.3.18` clears its window on
2026-08-14, so the first scheduled run that can legitimately go red is
2026-08-15. Removing the entry on or after 2026-08-14 (after 16:35 UTC, per
pnpm's own timestamp) is the intended resolution and is the natural rehearsal
input for MR 3.

### MR 3 — scheduled removal agent

- Settle the mechanism lead first; the rest of this section assumes one was
  chosen.
- On its schedule (weekly is enough; the check already provides daily
  detection), the agent runs the MR 2 checker. Green means done — no
  branches, no MRs, no messages.
- When red: branch off `origin/main`, remove exactly the expired entries and
  update the matching policy-doc sentences (the MR 1 behavior, automated),
  verify with frozen-lockfile install, no-lockfile-diff, and audit, then
  open an MR via the `gitlab-mr` workflow with a description following the
  git rules. A human merges; the agent never does.
- Hard rails: never touches `overrides`, `auditConfig`, or `allowBuilds`;
  never bypasses hooks; if removal produces a lockfile diff or any
  verification fails, it stops and reports in the MR-or-message instead of
  pushing a broken branch.

Acceptance: one rehearsal against a synthetic expired waiver on a throwaway
branch produces a correct, verified, well-described MR; a run against a green
checker provably does nothing.

## Scope Exclusions

- No automation of waiver _creation_ or of the 14-day high-risk review gate
  (`docs/dependency-policy.md` keeps that manual, as it says).
- No auto-merge. The removal MR is reviewed and merged by a human.
- No changes to the managed-agent fleet, `vercel.json` crons, or the
  operational-alerts pipeline.
- The removal dates stay in the YAML comments as the single source; do not
  introduce a parallel manifest file unless comment parsing proves
  untenable, and treat that as a plan revision if it happens.

## Verification

- [ ] Each MR's acceptance list above, checked against the running system.
- [ ] `pnpm agent:check` on every MR — the policy doc and this plan are
      prettier-checked.
- [x] MR 2: a deliberate red run (synthetic expired entry) before relying on
      the green, so the gate is known to fail when it should. Done both ways:
      the suite covers expired, undated, unparseable, and unrecorded entries,
      and the real file was run through a simulated 2026-08-15 to watch it go
      red on the live waiver.
- [ ] MR 3: the rehearsal run is the primary verification; do not arm the
      schedule before it has produced one correct MR.

## MR Breakdown

Three MRs, merged in order:

1. **MR 1 — cleanup. Done 2026-08-13.** Depended on nothing, merged first,
   and validated the no-lockfile-diff assumption MR 3 relies on. One
   follow-up it leaves behind: `nanoid@3.3.18` stays waived until it clears
   the window, which pnpm reports as 2026-08-07T16:35Z plus seven days — so
   an afternoon on 2026-08-14, not that morning. Whoever implements MR 2
   must either remove it after that point or expect the new checker to be
   red on its first run.
2. **MR 2 — expiry check. Done 2026-08-13.** Merged after MR 1, so its first
   scheduled run is green: the one remaining waiver is still inside its
   window until 2026-08-14.
3. **MR 3 — removal agent.** Depends on MR 2 (the checker is its trigger and
   its source of truth). This is also an honest stop-point: after MR 2 the
   failure mode is a red scheduled pipeline instead of silent rot, and the
   remaining toil is a two-line MR a few times a quarter. Build MR 3 if the
   mechanism lead resolves cheaply; skip it without guilt if it does not.

If the stop-point is taken, MR 2 is the last MR and owns deleting this
document, per the plan-lifecycle rule in `docs-plans.md`. Deciding to skip
MR 3 is what makes MR 2 final; do not leave a plan describing unbuilt work
sitting in `docs/plans/`.
