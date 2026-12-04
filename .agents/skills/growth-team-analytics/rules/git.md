# Git

## Repository Host

This repository is hosted on GitLab.

- Use GitLab terminology: merge request, MR, source branch, target branch.
- Use the `gitlab-mr` skill and `project-devctl gitlab-mr ...` for MR
  create/read/update.
- Use `github-pr` only in GitHub repositories.
- Follow the MR Descriptions section below when drafting or updating an MR or
  PR title and body. It is the repository standard for both forges and takes
  precedence over a generic description template.

## Protected Branches

- Never commit directly on `main`.
- Never push to `origin/main`.
- Before any commit or push, check the current branch with
  `git branch --show-current`.
- Work on a feature/fix/docs/chore/refactor/test branch.

## Hooks

- Never use `git commit --no-verify`, `git commit -n`, or any equivalent that
  bypasses hooks.
- Before committing from a fresh worktree, make dependencies ready with
  `pnpm install --frozen-lockfile` so Husky and package-script executables are
  available.
- Let pre-commit and pre-push hooks run.

## MR Descriptions

When creating or updating an MR:

- Inspect the branch diff and commits before drafting.
- Use a concise title that covers the full reviewer-relevant scope.
- Write for a non-developer reader. The code already documents itself for
  developers; the description exists so someone who never opens the diff
  understands what changed, why, and what now behaves differently.
- Describe outcomes and behavior in plain language rather than implementation.
  Do not narrate the diff file-by-file, list changed symbols, or restate code.
- Use these headings unless the user explicitly requests another format:
  `## The short version`, `## What prompted it`, `## What's different now`,
  `## Who this affects`, `## Why this approach`, `## How we know it works`,
  `## What to watch`, and `## Where a reviewer should look`. Each heading is a
  question; answer it in plain sentences.
- Always include `## The short version` and `## How we know it works`. Use the
  other headings only when they have something to say, and omit them rather
  than padding. A small change with three sections beats one padded to eight.
- Explain what the code cannot prove by itself: what prompted the work, what is
  observably different, who feels it, why this approach beat the alternative,
  what the verification demonstrates, and where judgment is needed.
- Under `## What's different now`, cover failure behavior and the limits the
  change depends on — who may see it, what data must be present, when it may
  run — in plain terms. The reviewer checklist asks about ingest and reporting
  invariants, scheduled-job and rate-limit risk, authentication, and dev-versus-
  production database safety, so state whichever of those this change touches.
- Keep code-level specifics to the minimum a reviewer genuinely needs, most
  often a name in `## Who this affects` or a command in
  `## How we know it works`. A description with no specifics at all is as
  unreviewable as one that narrates the diff.
- Use `## How we know it works` task-list checkboxes for commands actually run
  and meaningful manual checks.
- If new commits change scope, behavior, risk, or verification, update the MR
  title/description with `project-devctl gitlab-mr update`.
- Prefer trusted description files such as `/tmp/mr-description.md` or a
  workspace-local generated file.

## Custom Tools

For GitLab:

```sh
project-devctl gitlab-mr create \
  --repo=beauty-co/growth-team-analytics \
  --source-branch=<branch> \
  --target-branch=main \
  --title="<title>" \
  --description-file=<file>
```

For reads:

```sh
project-devctl gitlab-mr read \
  --repo=beauty-co/growth-team-analytics \
  --iid=<iid>
```

For updates:

```sh
project-devctl gitlab-mr update \
  --repo=beauty-co/growth-team-analytics \
  --iid=<iid> \
  --title="<title>" \
  --description-file=<file>
```

Before direct `bws run` or direct custom CLI use without `project-devctl`, apply
the `bws-env` skill.
