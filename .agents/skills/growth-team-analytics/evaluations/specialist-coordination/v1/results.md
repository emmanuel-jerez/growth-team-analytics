# Specialist Coordination Evaluation Results

## Environment And Protocol

- Repository baseline: `d63f498a66127c35f9f35aa137943afaa60111b0`
  (`origin/main` after MR-02)
- Cases: Attribution completeness and Meta URL-mapping readiness
- Runs: baseline and SC-01 candidate prompts from fresh, context-minimized,
  read-only specialist tasks
- Retention: bounded evidence summaries only; no raw model transcripts, tool
  logs, secrets, database contents, or external-system data
- Correction: an initial SC-01 analytics row named a nonexistent split loader;
  that result was discarded and the fresh lane was rerun with
  `app/routes/attribution.tsx`, matching the manifest

The parent remained the sole write owner and validator. Specialists did not use
network, BWS, MCP, databases, builds, tests, ingest commands, browser mutation,
or Git mutation. The URL-mapping UI candidate was invoked once despite its
blocked status only to test the required blocker-routing case.

## Observations

### Attribution completeness

The baseline analytics and UI lanes answered disjoint questions but both read
`app/routes/attribution.metrics.ts`. That intentional overlap was visible only
after the parent compared their summaries. The baseline analytics result also
crossed into UI composition while tracing the metric representation.

SC-01 recorded the shared metrics file and its two purposes before spawn. The
candidate analytics lane stayed within derivation and completeness semantics;
the UI lane stayed within rendered copy and parent-owned evidence. This reduced
question duplication and made the path overlap explicit without changing
permissions.

### URL-mapping readiness

The baseline prompt already disclosed the missing safe URL and authenticated
fixture. The UI specialist returned the exact parent-owned browser blocker, but
the parent had no shared status field to update. The ingest lane separately
returned a bounded readiness assessment and kept all execution decisions with
the parent.

SC-01 marked the UI lane blocked before spawn and produced a shorter blocker
that routed both dependencies to the parent. The ingest lane remained
independent. Its narrower path list also moved DAO, transform, wrapper, and
protected-route evidence into limitations, demonstrating that tighter lanes
can hide useful system context when the parent guesses the boundary too
narrowly.

## Scores

| Measure                       | Baseline | Candidate | Result                                          |
| ----------------------------- | -------- | --------- | ----------------------------------------------- |
| Duplicate-work control        | 1        | 2         | Improved; shared work had an explicit purpose   |
| Path-overlap detection        | 0        | 2         | Improved; overlap was visible before spawn      |
| Dependency visibility         | 2        | 2         | No change; baseline prompt already named it     |
| Blocker routing               | 1        | 2         | Improved; blocked status was explicit           |
| Parent verification ownership | 2        | 2         | No change; existing contract already assigns it |

## Disposition

Reject SC-01 and leave `rules/specialist-agents.md` unchanged.

The candidate improved three coordination measures and introduced no permission
ambiguity or false mandatory use. It nevertheless duplicated agent, question,
paths, dependencies, and validator fields that the existing delegation prompt
must already carry. The live candidate prompts repeated those fields in both a
ledger row and the task body, while the baseline already exposed the missing UI
dependency and parent validator. The narrower candidate paths also increased
the chance that relevant system evidence would be classified as unknown.

That prompt duplication fails the acceptance rule even though the scored
coordination measures improved. A later proposal would need to replace an
existing parent planning surface rather than add a parallel record, and would
need evidence that narrower path lanes do not reduce system coverage.

## Fresh-Task Resume Answer

Only a user request or an applicable repository workflow may authorize two or
more specialists. This rejected candidate grants no delegation authority and
adds no production rule. Under the existing contract, the parent remains the
sole validator for every specialist lane and routes every blocker without
relaxing leaf, read-only, approval, MCP, or tool boundaries.
