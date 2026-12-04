# Monthly Codex Scorecard

Generate this scorecard manually once per month from bounded repository, CI,
GitLab MR, and checked-in harness-candidate evidence. Record aggregate counts
and attributable links, not prompts, transcripts, tool payloads, raw command
output, secrets, environment values, or business data.

## Period

- Month: `YYYY-MM`
- Prepared on: `YYYY-MM-DD`
- Evidence window: `<start>..<end>`
- Evidence links: `<CI jobs, MRs, candidate records, and plans>`

## Measures

| Measure                                          | Count / rate | Evidence | Follow-up |
| ------------------------------------------------ | ------------ | -------- | --------- |
| First-pass focused-validation success            |              |          |           |
| Repeated review findings by category             |              |          |           |
| Hook blocks                                      |              |          |           |
| Confirmed hook false positives                   |              |          |           |
| Tasks requiring manual environment repair        |              |          |           |
| MCP parity failures                              |              |          |           |
| MCP authentication failures                      |              |          |           |
| MCP read-only boundary failures                  |              |          |           |
| Long tasks with current progress records         |              |          |           |
| Long tasks with current decision records         |              |          |           |
| Harness proposals accepted                       |              |          |           |
| Harness proposals rejected                       |              |          |           |
| Harness proposals reverted                       |              |          |           |
| Harness proposals unused after one review period |              |          |           |

## Interpretation

- Compare with the prior month only when collection definitions match.
- Separate confirmed false positives from correctly blocked unsafe actions.
- Treat missing evidence as unknown, not zero.
- Link improvement proposals to their originating and follow-up MRs.
- Do not activate automation, loosen a guard, or merge a proposal from
  scorecard counts alone.
