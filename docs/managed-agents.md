# Managed agent definitions and sync

Checked-in configuration for the Anthropic Managed Agents that consume the
read-only agent tool endpoints (`docs/agent-tools.md`): the weekly growth
briefing and the daily data-health watchdog. Three scripts act on these definitions —
`managed-agents:sync` for the agent objects, `managed-agents:deploy` for the
environment, vault, and schedules, and `managed-agents:audit` for the read-only
check that live state still matches what is checked in.

The initiative that built this completed on 2026-08-03: both scheduled agents
have been live since 2026-07-31, and the Claude Tag Q&A surface
(`docs/claude-tag.md`) was provisioned and verified on 2026-08-03. Its plan
document has been pruned; this runbook is now the state of record for the
managed-agent side, including the [provisioned remote
resources](#provisioned-remote-resources-2026-07-31) and the [live API
behaviour notes](#live-api-behaviour-notes).

## Why the briefing agent is still named "daily"

**The growth brief is weekly. It runs Mondays. Every "daily" you see attached
to it is a historical name, not a description of what it does.** The word
survives in the agent name `growth-daily-briefing`, the deployment and Sentry
monitor that share it, the filename `agent-definitions/daily-briefing.ts`, and
the exported `dailyBriefingAgent`. All of it dates from before 2026-08-17, when
the brief was daily. None of it is a statement about the current cadence. The
cadence is the `schedule` block in `agent-definitions/daily-briefing.ts` —
that is the checked-in definition the scripts actually read, and it is what
[Schedules](#schedules) summarises for humans. Where the two disagree, the
definition wins and the table is stale.

The name was kept on purpose. It is an **identifier**, not a label:

- It is how the live scheduled deployment is reconciled. `deploy` matches
  deployments by name, so a rename strands the running one and creates a new
  paused one beside it — see [Renaming an agent](#renaming-an-agent) for how
  little protection exists if that goes half-done.
- It is embedded in the Sentry check-in URL literal in
  `agent-definitions/delivery-config.ts`. The subscription funds exactly one
  cron monitor, so the monitor cannot be stood up under a new slug alongside
  the old one, and a check-in posted to a slug that does not exist fails
  silently — the one failure mode a dead-man's switch must not have.
- A renamed agent is a **new** agent, so its version history does not follow
  it: the version count [Sync](#sync) records starts over, and the old agent's
  history is reachable only through the archived agent. (What number a fresh
  agent starts at has not been observed here — only that the count restarts.)

So the rename is a multi-step, partly irreversible production migration —
archive the old deployment, archive the old agent, re-point the monitor — with
no guard that catches a half-finished one, in exchange for a cosmetic gain.
That trade was considered and declined on 2026-08-17. **Do not "fix" the naming
as a drive-by.** If it is ever worth doing, it is its own MR and its own
migration window, and [Renaming an agent](#renaming-an-agent) is the procedure.

The one thing worth keeping true is the _prose_: where this file, a comment, or
a prompt describes what the brief does, it should say weekly. Where it names
the agent, deployment, monitor, file, or symbol, it says `daily` and that is
correct.

## Layout

| Path                                        | What lives there                                                                                                                                                         |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `agent-definitions/daily-briefing.ts`       | **Weekly** growth briefing agent (prompt, model, tools, schedule config); the filename keeps the agent's [historical name](#why-the-briefing-agent-is-still-named-daily) |
| `agent-definitions/data-health-watchdog.ts` | Data-health watchdog agent                                                                                                                                               |
| `agent-definitions/agent-tools-prompt.ts`   | Shared prompt fragment: endpoint usage + data contract                                                                                                                   |
| `agent-definitions/delivery-prompt.ts`      | Shared prompt fragment: Slack post + Sentry check-in                                                                                                                     |
| `agent-definitions/delivery-config.ts`      | Non-secret delivery literals (base URL, channel, check-in, hosts)                                                                                                        |
| `agent-definitions/index.ts`                | Registry both scripts treat as the source of truth                                                                                                                       |
| `agent-definitions/sync.ts`                 | `pnpm managed-agents:sync` entrypoint                                                                                                                                    |
| `agent-definitions/sync-plan.ts`            | Pure create/update/skip planning logic (unit-tested)                                                                                                                     |
| `agent-definitions/deploy.ts`               | `pnpm managed-agents:deploy` entrypoint                                                                                                                                  |
| `agent-definitions/provisioning-plan.ts`    | Pure provisioning reconciliation + arg precedence (unit-tested)                                                                                                          |
| `agent-definitions/audit.ts`                | `pnpm managed-agents:audit` entrypoint                                                                                                                                   |
| `agent-definitions/drift-audit.ts`          | Pure live-vs-repo comparison and projection normalizing (tested)                                                                                                         |
| `agent-definitions/runbook-claims.ts`       | Checks this file's live-state claims against the fleet (tested)                                                                                                          |
| `agent-definitions/resource-inventory.ts`   | Generates the resource-ID table in this file (unit-tested)                                                                                                               |
| `agent-definitions/anthropic-client.ts`     | Minimal fetch-based Anthropic Managed Agents API client                                                                                                                  |

The directory is named `agent-definitions/` (not `.agents/`) to avoid
colliding with the Codex-owned `.agents/` tree.

## Sync

The checked-in definitions are the source of truth, the same philosophy as
database migrations. The sync matches remote agents by `name`, creates
missing ones, updates drifted ones (each update creates a new remote agent
version), and skips agents that already match so a no-op sync does not churn
versions.

```sh
# Print the plan without writing anything
pnpm managed-agents:sync -- --dry-run

# Apply creates/updates (plan-only without --yes)
pnpm managed-agents:sync -- --yes
```

Always run `--dry-run` before `--yes`: the Managed Agents API is beta, and
the dry run validates the client's read-path wire-shape assumptions
(pagination, response schemas) before anything is written. The dry run never
POSTs, so create and update bodies — including the model id — are only
validated by an apply.

**A successful sync does not change what the scheduled agents run.** It updates
the agent; the deployments keep firing the version they pinned when they were
created. Every prompt or model change needs a deployment recreate on top of the
sync — see [A deployment pins its agent
version](#a-deployment-pins-its-agent-version).

Both agents were created 2026-07-23 and are **in sync**, each with a deployment
recreated to pin its current version: `growth-daily-briefing` at **version 7**
and `growth-data-health-watchdog` at **version 8**, both applied 2026-08-17 at
~19:37 UTC carrying MR !465 (the briefing's move to a weekly cadence), with
both deployments recreated minutes later at ~19:38 UTC. The watchdog moved
alongside the briefing because the reworded shared fragment in
`delivery-prompt.ts` is interpolated into **both** system prompts — a one-word
edit for the brief's cadence drifted the watchdog too, which is the usual
reason these two versions move together. Those two version numbers are a claim
the audit checks against live
state on every run — see [Claims this runbook makes about live
state](#claims-this-runbook-makes-about-live-state). The version 5 apply on
2026-08-11 (02:50 UTC) carried two changes at once: the move to Claude Opus 5
at `high` effort, and a backlog of system-prompt revisions that had been merged
but never synced, leaving the live prompts several thousand characters behind.
The plan did not say so, and will not next time either: an `update` line names
the agent and its current version, never which fields differ, so do not read
one as evidence that a change is model-only. The create, `update`, and all-skip
paths have all run live. The 409 optimistic-lock path has never been exercised
(no concurrent writer has existed yet).

Both definitions pin the model as a config object (`{id, effort}`) rather than
a bare model string. Effort is agent-level configuration only: an effort set on
a per-session model override is ignored, so the definition is the sole place it
can be chosen.

Pinning `high` was a deliberate **step down** in reasoning depth, not a
tightening of something previously unset. A `GET /v1/agents` taken before the
apply showed both agents on
`{id: "claude-opus-4-8", speed: "standard", effort: {type: "xhigh"}}` — created
from a bare model string, they had inherited the server's `xhigh` default. The
trade was Opus 5 at `high` in place of Opus 4.8 at `xhigh`, at identical
per-token pricing, with the level now stated in the repo instead of inherited.
The same probe after the apply reads
`{id: "claude-opus-5", speed: "standard", effort: {type: "high"}}` for both. If
a future run reads as under-considered, `xhigh` is a one-word change per
definition.

That is true of the two **agents**, and since 2026-08-11 of both schedules: the
watchdog fired an older pinned version on Opus 4.8 at `xhigh` until its
deployment was rebuilt that morning. See [A deployment pins its agent
version](#a-deployment-pins-its-agent-version) for why the sync alone did not
carry it.

Hard safety properties of the sync:

- It never creates, modifies, pauses, or activates scheduled deployments.
  The `schedule` block in each definition (cron expression, timezone,
  kickoff message) is read by `managed-agents:deploy`, never applied by sync.
  For a deployment that already exists, **neither command can change it** — see
  [Editing a schedule or kickoff message](#editing-a-schedule-or-kickoff-message).
- It never archives or deletes agents (archival is permanent on the
  Anthropic side). Renaming a definition therefore creates a new remote
  agent and strands the old one, which needs a specific out-of-band
  procedure — see [Renaming an agent](#renaming-an-agent).
- It talks only to `POST|GET /v1/agents*` under the
  `managed-agents-2026-04-01` beta.

The client is deliberately dependency-free (global `fetch` + the repo's
pinned `zod`) so a dev-only script does not pull `@anthropic-ai/sdk` through
the `docs/dependency-policy.md` gates. It now covers four resource types
(agents, environments, vaults, deployments), so that trade-off is worth
re-checking if a fifth appears.

## Provisioning and go-live (`pnpm managed-agents:deploy`)

`managed-agents:sync` owns the agent definitions and can never start a run.
`managed-agents:deploy` owns everything that can: the cloud environment, the
credential vault, and the scheduled deployments. Both read the same checked-in
definitions.

`managed-agents:deploy` is in the user-local `project-devctl` allowlist
(`~/.local/bin/project-devctl`), next to `managed-agents:sync`; a fresh
machine needs it added there before any of the commands below work. The
wrapper's `bws run --` injects the whole BWS project, so no per-secret wiring
is involved, but the script does require `ANTHROPIC_API_KEY`,
`AGENT_TOOLS_TOKEN_MANAGED`, and `MANAGED_AGENT_SLACK_BOT_TOKEN` to be present
under exactly those names — it accepts no aliases for the Slack token.

```sh
project-devctl pnpm managed-agents:deploy                  # plan, no writes
project-devctl pnpm managed-agents:deploy -- --yes         # create, still paused
project-devctl pnpm managed-agents:deploy -- --run <name>  # one manual run
project-devctl pnpm managed-agents:deploy -- --activate    # schedules go live
project-devctl pnpm managed-agents:deploy -- --activate --force  # after review
project-devctl pnpm managed-agents:deploy -- --pause       # kill switch
```

Safety properties:

- Deployments are created and then immediately **paused**, so `--yes` never
  arms a schedule. `--activate` is the only step that makes the agents run on
  their own, and `--pause` reverses it. Archive is terminal and stays
  out-of-band — the console, or a direct API call.
- `--dry-run` beats `--yes`, and `--pause` beats `--activate`, so an ambiguous
  invocation resolves to the safer reading.
- Credentials are created only when absent. Remote secret values are
  write-only, so the script cannot detect or perform a rotation; rotating means
  archiving the credential and re-running, and the `secret_name` is immutable.
- Nothing is archived or deleted.
- `--yes`, `--activate`, and `--run` refuse while a remote agent differs from
  its checked-in definition. Run `managed-agents:sync -- --yes` first. That
  guard is necessary but **not sufficient**, and this is the trap: a deployment
  pins the agent _version_ it was created with, so a synced agent does not reach
  a live schedule at all. See [A deployment pins its agent
  version](#a-deployment-pins-its-agent-version) — clearing drift satisfies the
  guard while changing nothing about what fires. `--force` does **not** bypass
  the drift guard: it
  covers only the pre-activation validation — the error-paused blocker and
  the reasonless-pause blocker — because drift is deterministic and locally
  verifiable, while both of those mean the API reported something you need
  to read before re-arming. Note that `--force` waives **both**, including
  the error-paused case, which is the more dangerous of the two.
- **`--pause` is never blocked by any check.** It warns on drift and pauses
  anyway. Pausing only reduces activity, so a guard there would remove the stop
  button — and the drift window right after a prompt edit is exactly when the
  agents are most likely to need stopping. Reach for `--pause` first in an
  incident and reconcile afterwards.

Go-live sequence: `--yes`, then `--run growth-daily-briefing` to smoke-test
against the real channel (a manual run works while paused, and does not emit
`deployment_run` webhooks), then `--activate`.

### Provisioned remote resources (2026-07-31)

Created by `managed-agents:deploy -- --yes` on 2026-07-31 and active since
2026-07-31 17:28 UTC. Do **not** re-create any of these casually: the scripts
match by name and will skip or update them, and Anthropic archival is
permanent — a duplicate cannot be cleaned up. The one supported exception is
the deliberate archive-then-recreate of a **deployment** in [Editing a schedule
or kickoff message](#editing-a-schedule-or-kickoff-message), which archives the
old record before creating the replacement, so no duplicate ever exists.

**The table below is generated — do not edit it by hand.**
`pnpm managed-agents:audit -- --write-resources` rewrites it from live state.
It was hand-maintained until 2026-08-11, when it fell behind the control plane
twice in one day, once per deployment recreate; that is the failure the audit
exists to end. See [Auditing the live fleet](#auditing-the-live-fleet).

<!-- managed-agent-resources:start -->

| Resource                                 | ID                             |
| ---------------------------------------- | ------------------------------ |
| agent `growth-data-health-watchdog`      | `agent_01MOCK0000000000000001` |
| agent `growth-daily-briefing`            | `agent_01MOCK0000000000000005` |
| environment `growth-agents-cloud`        | `env_01MOCK0000000000000006`   |
| vault `growth-agents`                    | `vlt_01MOCK0000000000000002`   |
| credential `AGENT_TOOLS_TOKEN_MANAGED`   | `vcrd_01MOCK0000000000000003`  |
| credential `SLACK_BOT_TOKEN`             | `vcrd_01MOCK0000000000000004`  |
| deployment `growth-data-health-watchdog` | `depl_01MOCK0000000000000022`  |
| deployment `growth-daily-briefing`       | `depl_01MOCK0000000000000023`  |

<!-- managed-agent-resources:end -->

The **archived** table further down is hand-written and deliberately outside
that block. `GET /v1/deployments` drops archived records, so this document is
the only place those IDs still exist — no command can regenerate them, and
generating over them would destroy the history.

Neither deployment row survives from 2026-07-31 any more: `growth-daily-briefing`
has been recreated four times and `growth-data-health-watchdog` four times,
all eight permanently and deliberately, and every time only the **deployment**.
Both agents keep their original IDs and their full version history — nothing in
a recreate touches an agent, which is why the two agent rows have never
changed. Those counts are checked against the table below; see [Claims this
runbook makes about live
state](#claims-this-runbook-makes-about-live-state).

| Archived                        | On                | Replaced by                     | Why                                                                          |
| ------------------------------- | ----------------- | ------------------------------- | ---------------------------------------------------------------------------- |
| `depl_01MOCK0000000000000024` | 2026-08-10 23:46Z | `depl_01MOCK0000000000000025` | Stale kickoff message anchored the run on the wrong reporting day            |
| `depl_01MOCK0000000000000025` | 2026-08-11 03:31Z | `depl_01MOCK0000000000000026` | Pinned agent version 4, so the version 5 prompt and model never ran          |
| `depl_01MOCK0000000000000027` | 2026-08-11 06:01Z | `depl_01MOCK0000000000000028` | Pinned agent version 2, so eleven days of prompt and model changes never ran |
| `depl_01MOCK0000000000000026` | 2026-08-11 19:38Z | `depl_01MOCK0000000000000021` | Pinned agent version 5, so the version 6 Block Kit table layouts never ran   |
| `depl_01MOCK0000000000000028` | 2026-08-11 19:38Z | `depl_01MOCK0000000000000020` | Pinned agent version 5, so the version 6 Block Kit table layouts never ran   |
| `depl_01MOCK0000000000000020` | 2026-08-14 17:29Z | `depl_01MOCK0000000000000029` | Pinned agent version 6, so the version 7 Northbeam ingest rules never ran    |
| `depl_01MOCK0000000000000021` | 2026-08-17 19:38Z | `depl_01MOCK0000000000000023` | Moved the briefing to the weekly cadence: cron and kickoff are write-once    |
| `depl_01MOCK0000000000000029` | 2026-08-17 19:38Z | `depl_01MOCK0000000000000022` | Pinned agent version 7, so the version 8 shared delivery wording never ran   |

Every replacement kept its predecessor's schedule — `0 15 * * *` `Etc/UTC` for
the watchdog throughout, and `30 15 * * *` for the briefing — **except the
2026-08-17 briefing row, which exists precisely to change it** to
`30 15 * * 1`. That is the one recreate here done to change the **cron** rather
than to pick up a pinned version, and it is what [Changing the briefing's
cadence](#changing-the-briefings-cadence) describes. Earlier briefing rows
record the daily cadence in force at the time.

For why each row exists: the first was a kickoff correction, see [Editing a
schedule or kickoff message](#editing-a-schedule-or-kickoff-message); the
2026-08-17 briefing row is the cron change described just above; every other
row is a version pin, see [A deployment pins its agent
version](#a-deployment-pins-its-agent-version).

Delivery goes to the private `#growth-app` Slack channel (`C0EXAMPLE05`);
the Sentry cron monitor `growth-daily-briefing` (org `beautyco`, 45-minute
grace) is the dead-man's switch, alerting to Slack and email on a missed
check-in and auto-resolving on the next successful one. The detection path was
proven live on 2026-07-31 (alert on both legs, then auto-resolve). The monitor
slug is the agent's [historical
name](#why-the-briefing-agent-is-still-named-daily); the brief it watches is
weekly.

**The monitor carries its own schedule, and nothing in this repo sets it.** It
is configured in Sentry, not by `managed-agents:deploy`, so a cadence change to
the briefing has to be made in the Sentry UI by hand as well — see [Changing
the briefing's cadence](#changing-the-briefings-cadence). A monitor still
expecting a daily check-in behind a weekly briefing pages a human six mornings
a week, every week, and the pages are all false.

`--activate` and `--pause` act only on the deployments named by the checked-in
definitions, never on everything in the workspace. `--activate` also refuses to
unpause a deployment that Anthropic paused itself: an unrecoverable
session-creation error auto-pauses and records the reason, and re-arming that
without reading it would restart a known-broken schedule. It refuses equally
when a paused deployment reports _no_ reason, since absence is not evidence of
a manual pause; `--activate --force` arms it anyway once you have checked the
console. Validation runs across all targets before anything is unpaused, so a
refusal never leaves one deployment armed.

Not every failure pauses, though, and the exception is the dangerous one:
archiving an **agent** archives its deployment terminally in the same
operation, and deleting one gets the same treatment at the next scheduled
trigger. Either way no deployment run is recorded and there is nothing to
unpause. Archiving an environment, vault, or subagent pauses instead, which
is recoverable. So never archive an agent that still owns a live deployment;
pause the deployment. Archiving an agent is only safe once nothing live
points at it — step 4 of [Renaming an agent](#renaming-an-agent), never a
first resort.

An environment allowlist change is applied in place as an `update`.
Environments are not versioned, but `POST /v1/environments/{id}` accepts a new
`networking` block, and config changes take effect for new containers — every
session gets a fresh container, so no recreate and no deployment changes are
needed.

The environment uses `limited` networking scoped to three hosts — the app, the
Slack API, and the Sentry ingest host — with package managers and MCP servers
disabled. Both layers matter: a credential's `allowed_hosts` decides which
requests receive the secret, while the environment decides which requests may
leave at all. A host missing from the environment fails before any credential
is considered.

## Auditing the live fleet

`pnpm managed-agents:audit` compares live state against the checked-in
definitions, and against what this file says about that live state, exiting
non-zero on any divergence and naming the fix in plain language. It is
read-only against the API — `GET` calls only. Nothing is created, updated,
paused, activated, or archived.

```sh
project-devctl pnpm managed-agents:audit                       # report drift
project-devctl pnpm managed-agents:audit -- --write-resources  # also refresh the table above
```

Like `managed-agents:deploy`, this needs adding to the user-local
`project-devctl` allowlist before the wrapper will run it; until then use the
`bws-env` pattern. `--write-resources` is the only thing it ever writes, and it
writes to this file, never to the API.

It checks both links in the chain, because a break in either produces the same
symptom — a schedule quietly running something this repo does not describe:

| Check                                       | Catches                                                                  |
| ------------------------------------------- | ------------------------------------------------------------------------ |
| agent config vs. checked-in definition      | prompt or model edits that merged but were never synced                  |
| deployment-pinned version vs. agent version | a synced agent that no live schedule actually runs                       |
| cron expression, timezone, kickoff message  | write-once deployment fields that drifted from the definition            |
| deployment status                           | a schedule paused in an incident and never re-armed                      |
| defined names vs. live deployments          | a deployment stranded by a rename, or one nothing in this repo describes |
| this runbook's claims vs. live state        | a recreate this document records wrongly, or does not record at all      |

A field the audit cannot read is reported as a finding, never as a match. That
is deliberate. Every signal available during the 2026-08-11 incidents read
healthy, so an audit willing to report health from a projection it could not
actually see would be worse than no audit at all.

For the write-once fields the fix is always [Recreating a
deployment](#recreating-a-deployment) — neither script can edit them in place —
and the findings say so rather than suggesting a sync that would change
nothing.

This replaced a throwaway `tmp/` curl probe that read `schedule.cron`. The API
returns `{type: "cron", expression: …}`, so the probe printed `cron=None` for
perfectly healthy schedules. The field mapping is now pinned by a unit test.

### Claims this runbook makes about live state

Parts of this document are statements of fact about the running fleet rather
than instructions, and they go stale on the same event: a deployment recreate.
There used to be a checklist for that, and it did not work — a three-line MR
recording a recreate still shipped two sentences contradicting the very change
it was recording, and it took three rounds of review to catch them. Items were
added to the checklist each time; the checklist got longer without getting
harder to skip.

So the audit reads them instead. Three claims, written in fixed forms so prose
can stay prose and still be checked:

| Written as                                          | Checked against                       |
| --------------------------------------------------- | ------------------------------------- |
| `` `<agent-name>` at **version 7** ``               | the live agent's current version      |
| `` `<agent-name>` has been recreated three times `` | rows in the archived-deployment table |
| `all six permanently`                               | the size of that table                |

The placeholder above is a placeholder on purpose: an example written with a
real agent name would itself be read as a claim, and would start failing the
audit the next time that agent was synced.

Every checked-in definition needs both of the first two, including an agent
that has never been recreated — write that one as `zero times`, not as "has
never been recreated", which is prose the check cannot see.

Four consequences worth knowing before editing this file:

- **Name agents canonically and in backticks inside a claim.** A sentence built
  around "the watchdog" is invisible to the check; one built around
  `` `growth-data-health-watchdog` `` is not. Prose outside a claim can call
  them whatever reads best.
- **Keep every recreate count and the total in one paragraph.** The audit reads
  them from a single paragraph — the first one stating a count — so splitting
  them across two makes the second agent's count and the total both read as
  missing, and the finding then asks for a sentence that is already written a
  line away. The elided second clause English wants is fine:
  `` `<agent-a>` has been recreated three times and `<agent-b>` three times,
all six permanently ``.
- **The version form means _now_, not _then_.** `` `<agent-name>` at **version
N** `` is compared against the agent's current live version wherever it
  appears in this file, so a historical sentence must not use it. The
  narrative forms this document already uses — "synced to version 5", "pinned
  agent **version 2**" — are not read as claims and are the ones to reach for.
- **A claim the audit cannot find is a finding, not a pass** — the same rule it
  applies to an API field it could not read. Reword one of these out of its
  form and the next audit says the claim is missing, rather than silently
  checking nothing. That is the point: a check that can be disabled by an edit
  nobody notices is the checklist again.

The audit also follows the archived-deployment table as a chain — each row
names the deployment that replaced it — and requires every chain to end at a
deployment that is actually live. A recreate that never got its row leaves the
chain ending at an ID the API no longer returns, which is the one failure here
that becomes unrecoverable: `GET /v1/deployments` drops archived records, so
an ID not written down while it was visible is gone.

What the audit does not read: the worked example under [A deployment pins its
agent version](#a-deployment-pins-its-agent-version), and the dates threaded
through the narrative. Those still need a human.

### The scheduled audit

`.gitlab-ci.yml` runs the audit on a schedule, and its job-level rule keeps it
there. The same file also holds the `verify` job that gates merge requests and
pushes to `main`; the two never appear in the same pipeline, so a merge request
neither runs the audit nor needs its API key. It also holds
`dependency-waiver-expiry`, which shares this schedule but nothing else: it
needs no API key, talks to nothing, and its result says nothing about the
fleet. See [Continuous
integration](../README.md#continuous-integration).

Two things live outside the repo and were set up by hand on 2026-08-12:

- a masked, protected `ANTHROPIC_API_KEY` CI/CD variable, and
- the schedule itself, under **Build → Pipeline schedules**: `0 13 * * *`,
  UTC, targeting `main`.

So a result is due daily at 13:00 UTC, and silence is itself a signal. Nothing
currently notices a schedule that was deleted, deactivated, or retargeted, so
if no run has arrived, check the schedule before concluding the fleet is fine.
Protected variable and protected branch are a pair: point the schedule at an
unprotected branch, or unprotect `main`, and the key stops reaching the job —
which surfaces as a missing-key failure, not as an auth error from Anthropic.

Divergence surfaces as a failed scheduled pipeline — but read the job, not the
pipeline. A red 13:00 UTC run now has two possible authors, and the other one,
`dependency-waiver-expiry`, says nothing at all about the fleet. Read a red
`managed-agent-drift-audit` as "could not confirm the live fleet matches the
repo, or that this runbook still describes it": that covers genuine drift, an
unreachable API, and a sentence here that a change to the fleet left behind.
None of the three is safe to read as health, but they are not equally urgent —
a stale sentence means the fleet is fine and this document is not, so read the
finding rather than the exit code. Infrastructure flakes retry; a script
failure never does, so neither drift nor a stale claim can be retried away into
green.

## A deployment pins its agent version

**`managed-agents:sync` cannot change what a live schedule runs.** A deployment
records a concrete `agent: {id, version}` at creation and keeps it. Syncing the
agent creates a new version; the deployment goes on firing the old one, forever,
with no error anywhere.

Measured 2026-08-11. The briefing agent was synced to version 5 (Opus 5 at
`high`, plus a backlog of prompt revisions) at 02:50 UTC. A manual run at
03:22 UTC still executed **version 4** — the previous prompt on Opus 4.8 at
`xhigh` — and posted the pre-revision layout to `#growth-app`. Recreating the
deployment fixed it: the replacement pinned version 5 and its smoke-test run
delivered the current prompt's output.

Every signal available beforehand said the change was live, which is what makes
this expensive:

- `managed-agents:sync -- --dry-run` reported `skip … already matches` for both
  agents. Correct, and about the agent only.
- A plan-only `managed-agents:deploy` reported no drift, and skipped the
  deployment as already existing. Also correct — it reconciles by **name**, and
  the name still matched.
- The run recorded no error, checked in to Sentry, and posted to Slack. A stale
  deployment is not a failure mode the dead-man's switch can see.

So the fix for a prompt or model change is the same as for a stale kickoff:
[recreate the deployment](#recreating-a-deployment). Sync first so the
replacement pins the version you actually want.

This had been happening for as long as the briefing had been running. The
original deployment's run records — every scheduled run from 2026-08-01 to
2026-08-10, plus its manual ones — all read `agent.version: 2`. Nothing in that
stretch ran a prompt newer than 2026-07-31, and nothing reported a problem.

To check what is live, compare each deployment's pinned version against its
agent's current one — `GET /v1/deployments` carries `agent.version`, and
`GET /v1/agents` carries `version`. `pnpm managed-agents:audit` is that
comparison, run on a schedule; see [Auditing the live
fleet](#auditing-the-live-fleet). For a deployment that has already been
archived, its run records outlive it and carry the same field.

**The watchdog sat in exactly this state for eleven days, and it is the clearest
worked example available.** Its original deployment
(`depl_01MOCK0000000000000027`, created 2026-07-31) pinned agent **version 2**
while `growth-data-health-watchdog` reached version 5, so nothing merged after
the day it was deployed ever ran there. The cost was not cosmetic. Version 2
predates the "Structural expectations — these are not findings" rules, so every
verdict it posted was missing the instructions that stop a null stored
`daily_summary` MER and an expected `partial` spend-reconciliation status from
being reported as problems — the `partial` exemption landed ten hours after the
deployment was created, the rest on 2026-08-10. The recurring null-MER false
positive in `#growth-app` was that gap, not a defect in the rules that were
written to suppress it.

Rebuilt 2026-08-11 06:01Z as `depl_01MOCK0000000000000028` (itself archived
and replaced the same evening — see the recreate table), same `0 15 * * *`
`Etc/UTC` schedule, pinning version 5. The smoke run at 06:07Z settled it: the
verdict came back `TRUST` and closed with "`amazon_spapi` windowEnd of
2026-08-09 is the expected structural D-2 lag, and null stored `daily_summary`
spend/MER columns are by design — neither is a finding." That sentence is the
suppression block executing for the first time, which is the evidence worth
having: the rules had been correct and merged for a day, and were simply never
reached.

Both schedules now pin their agent's current version. That is a fact with a
short shelf life — it stays true only until the next `agent-definitions` merge
lands without a recreate behind it. The scheduled audit is what turns it from
something a person has to remember into something that reports itself.

A recreate makes several statements in this runbook go stale at once, and they
are easy to miss because each reads as settled fact. This used to be a
checklist. It failed the way checklists fail — quietly, on the MR that was
recording the recreate — so most of it is now a check that fails loudly
instead. After archiving and replacing any deployment:

- **Add the archived ID to the table above, by hand.** Nothing can regenerate
  it: `GET /v1/deployments` drops archived records, so this document is the
  only place the ID survives, and an ID not written down while it was still
  visible is gone. The audit will tell you it is missing, but only you can
  supply it.
- **Correct the two counted claims** — each agent's live version under
  [Sync](#sync), and the recreate counts under [Provisioned remote
  resources](#provisioned-remote-resources-2026-07-31). The audit names both
  the number in the doc and the number it found, so this is a correction, not
  a hunt. See [Claims this runbook makes about live
  state](#claims-this-runbook-makes-about-live-state).
- **Re-read the prose the audit does not parse**: the Opus 5 caveat under
  [Sync](#sync), the worked example above, the claim in [Editing a schedule
  or kickoff message](#editing-a-schedule-or-kickoff-message) about which
  kickoff each deployment carries, and any dated "Open as of" note under
  [Changing the briefing's cadence](#changing-the-briefings-cadence). The
  kickoff text itself is compared against the definition on every audit run;
  the sentence describing it is not, and an open-work note is read by nothing
  at all.

The deployment row in [Provisioned remote
resources](#provisioned-remote-resources-2026-07-31) needs nothing: it
regenerates from live state with
`pnpm managed-agents:audit -- --write-resources`.

## Editing a schedule or kickoff message

The `schedule` block is **write-once per deployment**. `managed-agents:sync`
never applies it, and `managed-agents:deploy` reconciles deployments
create-if-missing by name, so an existing deployment is skipped and its cron
expression, timezone, and kickoff message stay exactly as they were at
creation. The client has no update path either — it offers create, pause,
unpause, and run, and the API exposes no `POST /v1/deployments/{id}` edit.

So editing `schedule` in a definition changes the repo and nothing else. As of
2026-08-17 both deployments carry the cron and kickoff they were recreated
with, and both agree with the checked-in blocks — the weekly briefing schedule
merged and was carried to the live deployment the same evening by [Changing the
briefing's cadence](#changing-the-briefings-cadence). **No recreate is pending
on this account.** They diverge again on the first cron or kickoff edit that
merges without a recreate behind it, and while that gap is open the live
schedule keeps firing the old cron _and_ the old prompt, because the deployment
pins its agent version too — a half-merged cadence change is invisible in the
channel rather than visibly wrong. That is the quiet failure that section
exists to prevent.

**Recreate the deployment.** For anything that frames what the run is supposed
to cover — the reporting day, the scope, the task itself — that is the fix, not
the last resort. The cheaper-looking alternative is to leave the stale kickoff
in place and override it from the system prompt; that was tried here and did
not work, though not for the reason first recorded — see [Why the system-prompt
override is not a
substitute](#why-the-system-prompt-override-is-not-a-substitute).

Editing in the **Console** is still worth a look first if its deployment
surface exposes the schedule, since it avoids an irreversible archive. Confirm
afterwards with `GET /v1/deployments` that the change took. Nobody has tried
this path here, so treat it as unproven rather than recommended.

### Recreating a deployment

Archival is terminal, so read [Renaming an agent](#renaming-an-agent) for the
hazards before starting — this is the same out-of-band shape minus the agent
archive. Archive the **deployment** only. The agent keeps its ID and its full
version history — `managed-agents:sync` still carries every prompt edit to the
agent, and this procedure is what carries it the rest of the way to the running
schedule.

1. `managed-agents:sync -- --dry-run`, then `-- --yes` — clear any agent drift
   **before** anything irreversible happens. Two reasons, and the second is the
   one people miss. Step 4 refuses while a remote agent differs from its
   checked-in definition, and by then the old deployment is already archived, so
   the briefing sits with no deployment at all until you work out why. And step
   4 pins whatever version is current at that moment: skip this and you archive
   a deployment on the old prompt only to recreate one on the same old prompt. A
   plan-only `managed-agents:deploy` reports the same drift without writing
   anything (`note agent drift … --yes will refuse until then`), so it is the
   cheap way to confirm this step landed.
2. `POST /v1/deployments/{old_id}/pause` — stops it firing immediately, so the
   archive is not the thing that stops a schedule.
3. `POST /v1/deployments/{old_id}/archive` — terminal, and the step that makes
   step 4 work.
4. `managed-agents:deploy -- --yes` — plans a clean `create` instead of a skip,
   because **archived deployments are excluded from `GET /v1/deployments`**.
   That exclusion is the whole mechanism: the reconciler matches by name
   against the list, and the archived record is no longer in it. Verified
   2026-08-10 — the plan went from `skip … already exists` to
   `create deployment growth-daily-briefing` once the archive landed. The
   replacement is created paused.
5. `managed-agents:deploy -- --run growth-daily-briefing` — smoke-test against
   the real channel before arming anything; a manual run works while paused.
6. `managed-agents:deploy -- --activate` — arms it. This arms **every**
   deployment matching the checked-in definitions, not just the replacement;
   if another is paused on purpose, handle it the way step 5 of [Renaming an
   agent](#renaming-an-agent) describes.

**Do not stop between steps 3 and 6.** From the archive until `--activate` the
agent has no deployment at all — nothing fires and nothing checks in — so a gap
that spans Monday 15:30 UTC pages a human through the Sentry monitor. Run the
sequence in one sitting, the same hazard the rename procedure warns about at
its step 5. A weekday gap costs nothing for the briefing and still misses that
day's watchdog verdict, so treat the deadline as the sooner of the two.

Then run `pnpm managed-agents:audit -- --write-resources` to refresh
[Provisioned remote resources](#provisioned-remote-resources-2026-07-31), and
add the archived ID to the recreate table **by hand**. The old ID disappears
from every list projection the moment it is archived, so this doc is the only
place that still remembers it, and no command can regenerate that row. A clean
`managed-agents:audit` afterwards is the confirmation that the replacement
pins what you meant it to.

Steps 2 and 3 are out-of-band. Step 3 has no script at all — the client offers
create, pause, unpause, and run, and nothing else. Step 2 does have one, but it
is blunt: unlike a rename, a recreate keeps the deployment's name, so
`managed-agents:deploy -- --pause` does reach the old deployment — along with
**every other deployment the definitions name**, so it stops the watchdog too
and you have to remember to re-arm it at step 6. Calling the API directly keeps
the blast radius to the one deployment you meant.

Use `x-api-key` (the BWS-injected `ANTHROPIC_API_KEY`), `anthropic-version:
2023-06-01`, and `anthropic-beta: managed-agents-2026-04-01`. **Without the
beta header every deployment path returns 404 `not_found_error`**, which reads
like a wrong ID rather than a missing header and will send you looking in the
wrong place.

### Changing the briefing's cadence

A cadence change is a schedule change plus a monitor change, and the two live
in different systems. Neither one happens by merging.

> **Open as of 2026-08-17.** Step 1 was done that evening: the briefing moved
> to `30 15 * * 1` on `depl_01MOCK0000000000000023`. **Step 2 was not.** The
> Sentry monitor is still on a daily schedule, so from the morning of
> 2026-08-18 it reports a missed check-in every day the brief correctly does
> not run. Those pages are false, and the damage is that a monitor whose whole
> job is to be believed becomes one people dismiss. Clear this before anything
> else in this file.

The failure mode worth naming is the quiet one, and it is the pinning rule
above wearing a different hat: until the recreate, the live deployment goes on
running the **agent version it pinned**, so it keeps delivering the old prompt
on the old cron. A merged cadence change is invisible in the channel. Every
signal reads healthy — the brief arrives, it checks in, the monitor stays
green — because the old cadence is working exactly as it always did. The only
thing that tells you is the drift audit, and only if someone reads it:

- `managed-agents:audit` compares the checked-in `cronExpression` and
  `kickoffMessage` against live and exits non-zero on both, so the daily
  scheduled pipeline goes red the day the change merges and stays red until
  step 1. That red is expected and self-clearing, which is exactly the state
  `.gitlab-ci.yml` warns is not safe to read as health — so do not let it sit,
  and do not let anyone learn to ignore it.

1. **Recreate the deployment**, following [Recreating a
   deployment](#recreating-a-deployment) exactly. The cron expression is
   write-once, so nothing short of the archive-and-create sequence moves it —
   and the same sequence is what finally carries the new prompt to the
   schedule, so the cadence and the wording go live together or not at all.
2. **Change the Sentry monitor's schedule** to match, in the Sentry UI —
   org `beautyco`, monitor `growth-daily-briefing`. Nothing in this repo sets
   it: the check-in URL in `delivery-config.ts` names the monitor, and that is
   the whole of the coupling. A monitor left on a daily schedule behind a
   weekly briefing pages on six false missed check-ins a week; one left on a
   weekly schedule behind a daily briefing stops catching six failures a week,
   which is the quieter and worse direction. **Then delete the "Open as of"
   note above.** It says the monitor is on the wrong schedule and that its
   pages are false; left behind after this step it tells the next reader to
   disbelieve a real missed check-in, on the one signal this file argues
   hardest must stay believable.
3. **Do both in one sitting, monitor last.** Between the recreate and the
   monitor edit the monitor is wrong either way, so the window where it is
   lying should be minutes, not days.

Keep the grace window in step 2 at 45 minutes unless the jitter cap changes;
[Schedules](#schedules) explains what it is sized against.

### Why the system-prompt override is not a substitute

Until 2026-08-10 this section recommended making the system prompt
authoritative: the kickoff only opens the turn, the system prompt governs the
run, so state the disagreement in the system prompt and tell the agent which
wins. It needed only a `sync` and it was verifiable by a guardrail test. The
run that was taken to disprove it went like this:

- The revised system prompt was live — `managed-agents:sync -- --dry-run`
  reported both agents already matching.
- It contained the override paragraph, naming the stale wording and saying the
  system prompt won. The guardrail test pinning that paragraph passed.
- `GET /v1/deployments` confirmed the live kickoff still read "Write today's
  growth briefing covering yesterday (UTC). Follow your workflow: gate on
  ingest health first."
- A manual run of that deployment still anchored on yesterday and withheld the
  brief — even though the tool responses in the session carried full spend and
  MER figures.
- The deployment was then recreated by the procedure above and picked the right
  reporting day on the first run: 2026-08-08, framed as "D-2, the normal lag",
  with spend $21,680 and MER 3.48.

**That reasoning does not survive version pinning, and the conclusion it
reached is unproven.** The run was on `depl_01MOCK0000000000000024`, created
2026-07-31, and its run record reads `agent.version: 2` — as does every other
run that deployment ever recorded. Version 2 predates the override paragraph by
ten days, so the prompt that actually executed never contained it. The first
bullet is the tell, and it is the same trap this runbook now documents twice
over: `already matches` was true of the agent and said nothing about what the
deployment would run.

So the sequence is fully explained without any precedence rule: a stale pinned
prompt ran alongside a stale kickoff, and recreating the deployment replaced
both at once. **Whether a kickoff message outweighs a system prompt when they
genuinely disagree has never been tested here.** Do not cite this section as
evidence that it does.

What survives is the prescription, for a better reason than the one originally
given: recreate the deployment. It is the only thing that moves either the
kickoff or the pinned prompt, so it is the fix whichever way the precedence
question would resolve.

The override also has a cost of its own, which is why the briefing prompt no
longer carries one. It leaves behind a passing test and a confident sentence
asserting a fix that is not in effect, and it makes the prompt describe a
deployment state that a later recreate silently falsifies — the prompt went on
telling the agent its kickoff "may still read covering yesterday (UTC)" after
that stopped being true.

## Renaming an agent

Renaming a definition is not an edit — it creates a new remote agent and
strands the old one, and because `deploy` reconciles deployments
create-if-missing **by name**, it strands the old deployment too. The
replacement is created paused, so what keeps firing is the **old**
deployment, on the old prompt, indefinitely.

If you are here because `growth-daily-briefing` runs a weekly brief, read [Why
the briefing agent is still named
"daily"](#why-the-briefing-agent-is-still-named-daily) first. That mismatch is
a decision, not an oversight, and this procedure is the cost of undoing it.

The order below matters, and only the first two steps and the last are
scriptable:

1. `managed-agents:sync -- --yes` for the renamed definition.
2. `managed-agents:deploy -- --yes` to create the replacement (paused).
3. Pause the **old** deployment, then archive it.
4. Confirm the old agent owns nothing live, then archive the old agent.
5. `managed-agents:deploy -- --activate` to arm the replacement.

**Do not archive the replacement instead of the old deployment.** That
destroys the schedule the rename just provisioned, irreversibly.

**Do not stop before step 5.** A rename that ends at the agent archive
leaves a correctly-named agent whose schedule is off — and for the briefing
that means a Sentry page every Monday until someone works out why nothing
is delivering — and a weekly cadence means a week of silence between the
symptom and the next chance to see it fixed.

**Step 5 arms everything this repo owns, not just the replacement.**
`--activate` unpauses every deployment matching the checked-in definitions.
If another deployment is paused on purpose — during a held go-live, or after
`--pause` in an incident — do step 5 in the Console against the replacement
alone. Re-pausing the others straight after `--activate` also works, but it
races: they are armed in between and can fire.

Steps 3 and 4 are out-of-band. `--pause` **cannot** reach the old
deployment: every lifecycle mode scopes itself to the names in the
checked-in definitions, which after a rename are the new names. Running it
here pauses the already-paused replacement and reports success, which is
worse than a no-op — it looks like the old deployment was handled. Use the
Anthropic Console if it exposes deployment archival, or the API directly:
`POST /v1/deployments/{old_id}/pause` then `/archive`, and
`POST /v1/agents/{old_id}/archive`, with the beta header and the
BWS-injected key.

Pausing the old deployment before archiving it is not redundant with the
agent-archive cascade: pause stops it firing immediately, whereas relying on
the cascade leaves it live until the archive and makes an irreversible agent
archive the thing that stops a schedule. Archive the deployment explicitly
so the agent archive is a no-op on it.

**Do not expect a guard to catch you here.** `deploy` does refuse with a
message about a deployment that looks like a renamed version of ours — but
only when _no_ definition matches anything remote, which for a two-agent
registry means you renamed both at once. Rename one and the other still
matches, so `--pause` pauses the surviving deployment and reports success
while the stranded one keeps firing, and `--activate` arms the survivor.
Neither mentions the stranded deployment. This procedure is the whole
protection.

## Credentials (Bitwarden Secrets Manager)

Never write any of these values into repository files, `.env*` files, logs,
or MR descriptions.

| Secret                          | Used by                                                        | Where it lives                                                            |
| ------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `ANTHROPIC_API_KEY`             | `managed-agents:sync`, `:deploy`, and `:audit` (control plane) | BWS; inject via the BWS wrapper. Also a masked, protected GitLab variable |
| `AGENT_TOOLS_TOKEN_MANAGED`     | The agents at run time, to call the app's agent tool endpoints | BWS + Vercel env (see `docs/agent-tools.md` for the rotation procedure)   |
| `MANAGED_AGENT_SLACK_BOT_TOKEN` | Brief/watchdog delivery via `chat.postMessage`                 | BWS only — Anthropic's vault holds it; never reaches the app              |

The app posts to Slack as well, but never with this token. Operational alerts
carry their own `OPERATIONAL_ALERTS_SLACK_BOT_TOKEN` in the Vercel env (see
[`secrets.md`](./secrets.md)), so this credential stays scoped to the two
scheduled agents and rotating either side leaves the other alone. The same holds
for the Anthropic key: the app narrates alerts with
`OPERATIONAL_ALERTS_ANTHROPIC_API_KEY`, not the control-plane
`ANTHROPIC_API_KEY` above.

Delivery uses a **bot token, not an incoming webhook**: vault
`environment_variable` substitution covers request headers and bodies but
never URL paths, so a webhook URL's path secret cannot be vaulted. A bot
token rides in the `Authorization` header and can.

Run the sync with the BWS-injected environment. The `project-devctl` wrapper
runs allowlisted pnpm scripts with BWS secrets injected, and
`managed-agents:sync` is in that allowlist (the wrapper lives outside this
repo, so its own `usage()` help text may not list the script):

```sh
project-devctl pnpm managed-agents:sync -- --dry-run
```

Never export `ANTHROPIC_API_KEY` into a shell profile or write it to a file;
if the wrapper is unavailable, use the `bws-env` pattern instead.

At run time the agents receive `AGENT_TOOLS_TOKEN_MANAGED` and the Slack bot
token as Anthropic vault `environment_variable` credentials, header-only and
each scoped to a single host. Both are substituted at egress, so the sandbox
only ever holds an opaque placeholder — documented behaviour rather than
something this deployment has verified from a session transcript.

`AGENT_TOOLS_BASE_URL` is **not** among them, and cannot be: substitution
applies to request headers and bodies, never to a hostname or URL path, and
the cloud environment resource has no field for plain sandbox environment
variables (`config` accepts only `packages` and `networking`). The base URL is
therefore a checked-in literal in `agent-definitions/delivery-config.ts`
alongside the Slack channel ID and the Sentry check-in URL. None of the three
is a secret; `delivery-config.test.ts` pins them.

## Schedules

| Agent                         | Cron (UTC)    | Rationale                                                                                                                                                                                |
| ----------------------------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `growth-data-health-watchdog` | `0 15 * * *`  | Daily. After each source's latest pre-watchdog run (Intelligems: 12:30 UTC), before the briefing                                                                                         |
| `growth-daily-briefing`       | `30 15 * * 1` | Mondays — [weekly despite the name](#why-the-briefing-agent-is-still-named-daily). ~1h after the 14:00 UTC Meta spend ingest (the binding data dependency); ingest health is still gated |

The watchdog runs daily and the briefing weekly, so the ordering that matters
is per-day: on Monday the watchdog's verdict lands half an hour before the
brief. `schedule-guardrail.test.ts` enforces that the briefing's weekday is one
the watchdog also runs on, so moving either cannot silently leave the brief
ahead of its own health check.

Monday is not arbitrary. The brief covers the seven days ending on the latest
complete day, which at a Monday run is the D-2 Saturday — so the reporting week
falls on a Sunday-to-Saturday calendar week rather than straddling two.

Scheduled runs carry jitter of up to 15% of the interval between runs, with a
5-second floor and a 9-minute cap. At a weekly interval it is the cap that
binds, not the percentage, so the briefing can still land as late as
~15:39 UTC and the Sentry monitor's 45-minute grace window is still sized
against it. Both schedules use `Etc/UTC` deliberately: cron matches wall-clock
literally, so a DST timezone would skip the spring-forward hour and run twice
on the fall-back hour.

The agents only read the app database through the HTTP tool surface, so
upstream API rate limits (invariant 10) are not in play; freshness is
enforced behaviorally by the ingest-health gate in the prompts, not just by
clock placement.

## Live API behaviour notes

Facts established against the live Managed Agents API (sync runs 2026-07-23,
provisioning and delivery 2026-07-31, the two briefing deployment recreates
2026-08-10 and 2026-08-11, the watchdog deployment recreate and its smoke run
2026-08-11, the Opus 5 sync apply 2026-08-11) or from a close docs re-read on
2026-07-31. Where an observed item disagrees with the vendor
reference, trust the observation — several do. Wire-shape items are pinned by
tests in `agent-definitions/`; the rest are remote behaviour no local test can
reach.

- `GET /v1/agents` omits `next_page` entirely on a final or short page, even
  though the reference documents an explicit null. The client tolerates
  both; a **full** page without a cursor is treated as contract drift.
  Managed Agents list endpoints use the `page`/`next_page` cursor scheme
  (not `after_id`/`has_more`), and a cursor encodes the `order` of the
  request that produced it.
- Agent echoes include server defaults the sync diff must strip (`speed:
"standard"`, effort `xhigh`, `permission_policy` `always_allow`); agent
  versions are small integers. Those defaults were observed on Opus 4.x
  agents created from a bare model string, and only matter for a field the
  definition leaves out — a pinned `effort` is compared on both sides, with
  the definition's `"high"` shorthand normalized to the echoed
  `{type: "high"}`. The same stripping still applies on Opus 5: a
  `GET /v1/agents` after the 2026-08-11 apply returned `speed: "standard"`
  alongside the pinned effort, and the dry run that followed reported all-skip.
  The `xhigh` default is no longer observable on these two agents, since both
  now pin `effort` explicitly. `POST /v1/agents/{id}`
  treats `version` as an
  optional optimistic lock that 409s on mismatch even for value-identical
  updates; omitting it is last-write-wins.
- `POST /v1/deployments/{id}/run` works while paused and creates a session
  immediately — pre-activation smoke tests are real. A manual pause records
  `paused_reason: {"type":"manual"}`, visible in the list projection, so a
  paused deployment with **no** reason is genuinely unexpected (the
  `--activate` guard exists for that case).
- A deployment **pins `agent.version` at creation** and never follows the
  agent forward. Observed 2026-08-11: a manual run of a deployment created
  before a sync executed the pre-sync version, prompt and model both. The
  version is visible on the deployment record and on every run record;
  `pnpm managed-agents:audit` is what checks it. See [A deployment pins its
  agent version](#a-deployment-pins-its-agent-version).
- `GET /v1/deployments` **echoes `agent` (`{id, version}`) and
  `initial_events`** in the list projection, the latter in the same
  `[{type: "user.message", content: [{type: "text", text}]}]` shape the create
  request sends. Confirmed 2026-08-12 by the first live `managed-agents:audit`
  run, which compared both kickoff messages against their definitions and
  reported no findings — an absent or unrecognized shape would have been
  reported instead. The client still parses both as `unknown` and narrows them
  in `drift-audit.ts` on purpose: `deploymentResourceSchema` is shared with the
  lifecycle commands, and a beta-API shape change must not be able to take
  `--pause` down with it.
- `GET /v1/deployments` **excludes archived deployments** — there is no
  `include_archived` or status filter to bring them back, and an archived ID
  survives only where someone wrote it down. Because `deploy` reconciles
  against that list by name, archiving is what turns its plan from a skip into
  a create, which is the basis of [Recreating a
  deployment](#recreating-a-deployment).
- Whether a kickoff message **outweighs the system prompt** when the two
  disagree is **unknown**. This list asserted it until 2026-08-11 on the
  strength of a 2026-08-10 run that turned out to have executed a pinned agent
  version predating the override it was testing. Do not plan around overriding
  a kickoff in prose — not because prose loses, but because nothing here shows
  it wins; see [Why the system-prompt override is not a
  substitute](#why-the-system-prompt-override-is-not-a-substitute).
- Run records **survive their deployment's archival** and remain readable via
  `GET /v1/deployment_runs?deployment_id=…`, even though the deployment itself
  is gone from `GET /v1/deployments`. Each carries the `agent.version` it ran,
  so this is the one way to reconstruct what an archived schedule was actually
  executing — it is what settled the pinning question above.
- An out-of-band Sentry check-in does not satisfy the next scheduled window
  (observed 2026-07-31: the missed 15:30 UTC window alerted despite a
  same-day 00:11 check-in), and a withheld brief still checks in — the
  monitor tracks delivery, not data quality.
- Vault `environment_variable` substitution reaches request **headers and
  bodies only**, outbound only — never a hostname or URL path, and any token
  a client exchanges the secret for lands in the sandbox unredacted. On
  create, supplying `injection_location` defaults omitted fields to `false`,
  while omitting the object enables both locations.
- Failure behaviour is not uniform: archiving or deleting an **agent**
  archives its deployment terminally with **no run record** (only the
  dead-man's switch surfaces it); an archived environment, vault, or
  subagent records a failed run and **pauses** (recoverable); a rate-limited
  session creation records a run with no pause and no retry. Run
  `error.type` values carry an `_error` suffix, and the documented enum is
  wider than any list code was written against.
- The `anthropic-beta: managed-agents-2026-04-01` header is the gate (no
  `?beta=` query parameter). Memory-store endpoints take
  `agent-memory-2026-07-22` **instead of** — never alongside — the
  managed-agents header; sending both returns 400.
- Limits: 1,000 deployments per organization, 20 credentials per vault. The
  cloud sandbox ships `python3` (3.12+), `jq`, and `curl` on Ubuntu 22.04.

## Data retention

Managed Agents store session state on Anthropic's side (no ZDR). This was
reviewed and **accepted on 2026-07-24** under the company's existing
business data-retention agreement with Anthropic, so it no longer gates
go-live or restricts runs to synthetic data. The acceptance covers Managed
Agents and Claude Tag, with no ZDR required. There is no separate in-repo
sign-off artifact; the agreement itself is the source of truth if the
question is reopened.
