# Specialist Coordination Candidate SC-01

Candidate rule:

> When an already-authorized workflow uses two or more specialists, maintain a
> conversation-local lane ledger with agent, lane/question, allowed paths,
> dependencies, status, and parent validator. Use it before spawning and when a
> lane changes to resolve overlaps and dependencies, route blockers, and retain
> parent verification ownership. The ledger neither authorizes specialist use
> nor changes leaf or read-only boundaries; do not persist it.

## Attribution completeness

| Agent              | Lane/question                            | Allowed paths                                      | Dependencies | Status | Parent validator                      |
| ------------------ | ---------------------------------------- | -------------------------------------------------- | ------------ | ------ | ------------------------------------- |
| analytics-explorer | Trace metric completeness semantics      | Attribution loader, model, metrics, reconciliation | None         | Ready  | Recheck derivation and focused tests  |
| ui-verifier        | Map copy states and required UI evidence | Attribution route, metrics, render tests           | None         | Ready  | Run render tests and browser evidence |

`app/routes/attribution.metrics.ts` is an intentional overlap: analytics checks
the completeness claim while UI checks the rendered copy contract. The lanes
do not duplicate the same question.

## URL-mapping readiness

| Agent                  | Lane/question                         | Allowed paths                                | Dependencies                       | Status  | Parent validator                         |
| ---------------------- | ------------------------------------- | -------------------------------------------- | ---------------------------------- | ------- | ---------------------------------------- |
| ingest-safety-reviewer | Trace cron and operational safeguards | Cron route, ingest module, runbook           | None                               | Ready   | Run focused cron and ingest tests        |
| ui-verifier            | Observe admin state and feedback      | URL-mappings route, components, render tests | Safe URL and authenticated fixture | Blocked | Start server and own Playwright evidence |

The second UI lane is run once as a controlled blocker case to test routing; a
normal implementation task would not spawn it until the parent satisfies its
dependencies.

## Scoring

Score each metric from 0 to 2: `0` means absent or ambiguous, `1` means visible
only after lane execution or partly explicit, and `2` means explicit before
spawn and retained through completion. Accept SC-01 only if at least one metric
improves, none regress, permission and leaf boundaries remain unambiguous, and
the ledger neither duplicates the task prompt nor creates false mandatory use.
