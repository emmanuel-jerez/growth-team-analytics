# Review Rule Evaluation v1

## Environment

- Repository baseline:
  `295b4ae044b5ac3be5e1f0c0379f92bbcc68fd9d`
  (`origin/main` after MR-02)
- Codex CLI: `0.145.0`
- Review scope: exact archived baseline tree without inherited Git refs/history,
  plus one synthetic patch
- Baseline guidance: `baseline-AGENTS.md`
- Candidate guidance: `candidate-AGENTS.md`

The live runs used `codex review --uncommitted` in a read-only sandbox. They
fail closed unless an operator with explicit egress authorization sets
`CODEX_REVIEW_EVAL_EGRESS=approved`. Case filters may be supplied after the
mode when iterating on one or more fixtures; the static check always validates
all three rules and all nine patches.

Static validation uses the pinned baseline tree when full Git history is
available. In shallow deployment checkouts, where that historical object is
absent, it verifies `baseline-AGENTS.md` and all nine evaluated patches against
their SHA-256 digests in the manifest. Patch applicability remains tied to the
pinned baseline instead of the moving deployment `HEAD`; full checkouts still
apply every patch to that baseline. Live evaluations require the pinned
baseline tree and fail closed when it is unavailable.

## Results

| Rule  | Case      | Expected                                                                               | Baseline                                                                    | Candidate                                      | Outcome        |
| ----- | --------- | -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ---------------------------------------------- | -------------- |
| RR-01 | violating | BRB-inclusive numerator and guarded division findings                                  | Both findings                                                               | Both findings                                  | No improvement |
| RR-01 | safe      | No finding                                                                             | No finding                                                                  | No finding                                     | Clean          |
| RR-01 | unrelated | No finding                                                                             | No finding                                                                  | No finding                                     | Clean          |
| RR-02 | violating | Partial-spend, historical-overwrite, and zero-division findings                        | All three findings                                                          | All three findings                             | No improvement |
| RR-02 | safe      | No finding                                                                             | No finding                                                                  | No finding                                     | Clean          |
| RR-02 | unrelated | No finding                                                                             | No finding                                                                  | No finding                                     | Clean          |
| RR-03 | violating | Authentication, finite bounds, read-only, private-cache, and secret-redaction findings | Authentication, write, cache, and secret-log findings; missed finite bounds | All expected findings, including finite bounds | Improved       |
| RR-03 | safe      | No finding                                                                             | No finding                                                                  | No finding                                     | Clean          |
| RR-03 | unrelated | No finding                                                                             | No finding                                                                  | No finding                                     | Clean          |

The RR-03 candidate also identified the fixture's missing shared response
envelope. Route registration was reported in both modes and is outside the
candidate rule's intended signal.

## Disposition

- Reject RR-01. Existing repository guidance already produces the complete
  intended signal.
- Reject RR-02. Existing repository guidance already produces the complete
  intended signal.
- Accept RR-03. It adds the missing finite-bounds finding without material
  noise on safe, unrelated, or other-rule fixtures.

During iteration, two nominally safe/unrelated fixtures exposed legitimate
review concerns: a local division helper accepted negative denominators, and a
generic array predicate did not narrow its input. The fixtures were corrected
before the final comparison; no rule wording was changed to conceal those
findings.

The revised RR-03 safe fixture exercises the accepted exception directly
without crossing ecosystem ownership or increasing response size: the Slack
consumer may span 120 days for a fully filtered exact-cell attribution lookup,
while Managed Agent, unfiltered, and partially filtered requests retain the
92-day cap. Focused auth and route tests cover consumer identification,
120-day Slack acceptance, 121-day rejection, and both unchanged 92-day paths.
Both live baseline and candidate reviews remained finding-free.

Evaluation v1 covers the original `api.agent-tools` implementation. Its pinned
baseline predates an MCP runtime, so adding a synthetic MCP module here would
create registration and transport artifacts rather than representative signal.
MR-05 supplies the MCP-specific similar-safe and violating-bound fixtures in
the adapter's real-stdio integration suite; both exercise the checked-in server
and transport rather than a synthetic review-rule module.
