# Checkpoint Hook Evaluation

## Evaluated Surface

Installed Codex CLI `0.145.0` and the current official Codex manual document
`PreCompact`, `PostCompact`, and `SessionStart` with a `compact` source. Command
hooks receive lifecycle payloads and can run repository commands.

## Candidate

Add a project hook that writes living-plan state before or after compaction.

## Result

Do not enable the hook.

- Selecting the active plan, summarizing discoveries and decisions, and
  deciding whether raw evidence is secret-free require agent judgment that a
  command hook does not have.
- A generic reminder does not preserve state and would fire for tasks with no
  living plan.
- A mechanical repository write during compaction would create noisy dirty
  changes, conflict with the one-write-owner contract, and risk persisting
  transcript or command-output data.
- The existing durable-execution checkpoint protocol plus Stop validation gives
  an attributable, reviewable path without widening hook permissions.

Re-evaluate only when a candidate can identify an active plan deterministically,
write no raw conversation or tool data, avoid unrelated tasks, and outperform
the no-hook baseline in a focused evaluation. Hook trust and
`pnpm agent:check` remain required before enabling any candidate.
