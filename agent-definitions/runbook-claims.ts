/**
 * Checks the claims `docs/managed-agents.md` makes about live state, for
 * `pnpm managed-agents:audit`.
 *
 * The runbook carries a handful of sentences that are statements of fact about
 * the fleet — which version each agent is on, how many times each deployment
 * has been recreated — plus a hand-maintained table of archived deployment IDs
 * that no API can regenerate, because `GET /v1/deployments` drops archived
 * records. All of them go stale at the same moment: a deployment recreate.
 *
 * The runbook has carried a checklist for that since 2026-08-11 and it did not
 * hold. A three-line recreate record still shipped two sentences contradicting
 * the change it was recording, and it took three rounds of review to find
 * them. A checklist only a careful reader enforces is not a check, and adding
 * items to it made it longer without making it work.
 *
 * So the claims are parsed and compared here instead. Two rules make that
 * survivable against prose:
 *
 * 1. A claim this cannot locate is a finding, never a pass — the same bias
 *    `drift-audit.ts` applies to an API projection it could not read. Reword a
 *    claim out of its recognized form and the audit says so, rather than
 *    quietly checking nothing and reporting health.
 * 2. The recognized forms are few, narrow, and written down in the runbook
 *    itself, so the document states the contract it has to keep:
 *
 *      live agent version    `<agent-name>` at **version 7**
 *      recreate count        `<agent-name>` has been recreated three times
 *      recreate total        all six permanently
 *
 *    Agents are named canonically and in backticks, so no table of prose
 *    nicknames has to be kept in sync with the prose it describes.
 *
 * Pure, like `drift-audit.ts`: the caller supplies the markdown and the live
 * records. That keeps every rule unit-testable, and lets a merge request check
 * the committed runbook for internal consistency — counts against the table,
 * the table's chain against the generated resource block — with no API key,
 * since the scheduled audit is the only thing that ever holds one.
 */

import type { DriftFinding, LiveDeployment } from "./drift-audit";
import type { RemoteAgent } from "./sync-plan";

const RUNBOOK = "docs/managed-agents.md";

/** Subject for findings about the document rather than about one agent. */
const DOC_SUBJECT = RUNBOOK;

const CLAIMS_ANCHOR = `${RUNBOOK} §Claims this runbook makes about live state`;

/**
 * Whitespace is `\s+` throughout rather than a literal space. The runbook is
 * hand-wrapped at 80 columns — Prettier leaves markdown prose alone, since the
 * repo config does not set `proseWrap` — so a claim lands on a line break
 * wherever the sentence happens to fall, and moves every time the sentence
 * around it is edited. A regex matching only the unwrapped form would report
 * a perfectly good claim as unreadable.
 */

/** `` `agent-name` at **version 7** `` — reserved for live-state claims. */
const LIVE_VERSION_CLAIM =
  /`(?<agent>[a-z][a-z0-9-]*)`\s+at\s+\*\*version\s+(?<version>\d+)\*\*/gu;

/**
 * `` `agent-name` has been recreated three times ``, and the elided second
 * clause English gives it (`` and `other-agent` three times ``).
 */
const RECREATE_COUNT_CLAIM =
  /`(?<agent>[a-z][a-z0-9-]*)`(?:\s+has\s+been\s+recreated)?\s+(?<count>[A-Za-z]+|\d+)\s+times/gu;

/** The `all six permanently` total in the same paragraph. */
const RECREATE_TOTAL_CLAIM = /\ball\s+(?<total>[A-Za-z]+|\d+)\s+permanently\b/u;

const ARCHIVE_TABLE_HEADER = /^\|\s*Archived\s*\|/u;
const ARCHIVE_TABLE_SEPARATOR = /^\|[\s:|-]+\|$/u;
const ARCHIVE_TABLE_ROW =
  /^\|\s*`(?<archived>depl_[A-Za-z0-9]+)`\s*\|[^|]*\|\s*`(?<replacedBy>depl_[A-Za-z0-9]+)`\s*\|/u;

const NUMBER_WORDS = new Map<string, number>([
  ["zero", 0],
  ["one", 1],
  ["two", 2],
  ["three", 3],
  ["four", 4],
  ["five", 5],
  ["six", 6],
  ["seven", 7],
  ["eight", 8],
  ["nine", 9],
  ["ten", 10],
  ["eleven", 11],
  ["twelve", 12],
  ["thirteen", 13],
  ["fourteen", 14],
  ["fifteen", 15],
  ["sixteen", 16],
  ["seventeen", 17],
  ["eighteen", 18],
  ["nineteen", 19],
  ["twenty", 20],
]);

/**
 * Reads a count written the way this runbook writes counts: an English word,
 * or digits. Returns `null` past twenty, where the prose convention gives out —
 * reported as unreadable, which asks for digits rather than a longer word list.
 */
export function parseWrittenCount(text: string): number | null {
  if (/^\d+$/u.test(text)) {
    return Number(text);
  }
  return NUMBER_WORDS.get(text.toLowerCase()) ?? null;
}

/** One row of the hand-maintained archived-deployment table. */
export interface RecreateRow {
  archived: string;
  replacedBy: string;
}

export interface RecreateTable {
  rows: RecreateRow[];
  /** Table lines that are neither the separator nor a row this recognizes. */
  unparsed: string[];
}

/**
 * Reads the archived-deployment table out of the runbook. Returns `null` when
 * the table is not there at all, which is a finding rather than an empty
 * history: this table is the only surviving record of archived deployment IDs.
 *
 * Rows are collected from the header line until the first line that does not
 * start a table cell, so the generated resource block above it — two columns,
 * different shape — is never picked up.
 */
export function parseRecreateTable(markdown: string): RecreateTable | null {
  const lines = markdown.split("\n");
  const headerIndex = lines.findIndex((line) =>
    ARCHIVE_TABLE_HEADER.test(line),
  );
  if (headerIndex === -1) {
    return null;
  }

  const table: RecreateTable = { rows: [], unparsed: [] };
  for (const line of lines.slice(headerIndex + 1)) {
    if (!line.startsWith("|")) {
      break;
    }
    if (ARCHIVE_TABLE_SEPARATOR.test(line)) {
      continue;
    }
    const match = ARCHIVE_TABLE_ROW.exec(line);
    const archived = match?.groups?.["archived"];
    const replacedBy = match?.groups?.["replacedBy"];
    if (archived === undefined || replacedBy === undefined) {
      // Recorded rather than skipped. A row that does not parse is a recreate
      // this check cannot see, which is the failure it exists to catch.
      table.unparsed.push(line);
      continue;
    }
    table.rows.push({ archived, replacedBy });
  }
  return table;
}

export interface RunbookClaimInput {
  /** Contents of `docs/managed-agents.md`. */
  markdown: string;
  /** Checked-in definition names, in registry order. */
  definitionNames: readonly string[];
  agents: readonly RemoteAgent[];
  deployments: readonly LiveDeployment[];
}

/**
 * Compares the runbook's live-state claims against live state and returns one
 * finding per divergence, in the same shape the fleet audit reports.
 *
 * Claims about an agent or deployment that is itself missing are left alone:
 * `auditFleet` already reports that, and repeating it here would bury the rest
 * of the report behind the same fact stated twice.
 */
export function auditRunbookClaims(input: RunbookClaimInput): DriftFinding[] {
  return [...auditVersionClaims(input), ...auditRecreateClaims(input)];
}

function auditVersionClaims(input: RunbookClaimInput): DriftFinding[] {
  const findings: DriftFinding[] = [];
  const claimed = new Map<string, Set<string>>();

  for (const match of input.markdown.matchAll(LIVE_VERSION_CLAIM)) {
    const agent = match.groups?.["agent"];
    const version = match.groups?.["version"];
    if (agent === undefined || version === undefined) {
      continue;
    }
    const versions = claimed.get(agent) ?? new Set<string>();
    versions.add(version);
    claimed.set(agent, versions);
  }

  for (const name of claimed.keys()) {
    if (input.definitionNames.includes(name)) {
      continue;
    }
    findings.push({
      subject: DOC_SUBJECT,
      kind: "runbook-claim-stale",
      detail: `${RUNBOOK} states a live version for "${name}", which is not a checked-in definition — a rename left the prose behind, or the claim form was used for an agent this repo does not own. See ${CLAIMS_ANCHOR}`,
    });
  }

  for (const name of input.definitionNames) {
    const versions = claimed.get(name);
    if (versions === undefined) {
      findings.push({
        subject: name,
        kind: "runbook-claim-unreadable",
        detail: `${RUNBOOK} states no live version for "${name}", so nothing in the doc says what this agent is currently running. Write it as \`${name}\` at **version N** — that exact form is what this check reads. See ${CLAIMS_ANCHOR}`,
      });
      continue;
    }

    const agent = input.agents.find((candidate) => candidate.name === name);
    if (agent === undefined) {
      // "agent-missing" already covers this; saying it twice buries the rest.
      continue;
    }

    for (const version of versions) {
      if (version === agent.version) {
        continue;
      }
      findings.push({
        subject: name,
        kind: "runbook-claim-stale",
        detail: `${RUNBOOK} says "${name}" is at version ${version}; the live agent is at version ${agent.version}. Correct the sentence — the runbook is what the next operator reads before deciding whether a recreate is needed`,
      });
    }
  }

  return findings;
}

function auditRecreateClaims(input: RunbookClaimInput): DriftFinding[] {
  const table = parseRecreateTable(input.markdown);
  if (table === null) {
    return [
      {
        subject: DOC_SUBJECT,
        kind: "runbook-claim-unreadable",
        detail: `no archived-deployment table ("| Archived | On | Replaced by | Why |") found in ${RUNBOOK}, so the recreate history could not be checked. \`GET /v1/deployments\` drops archived records, so that table is the only place those IDs exist — restore it rather than leaving this unchecked`,
      },
    ];
  }

  const findings: DriftFinding[] = [];
  for (const line of table.unparsed) {
    findings.push({
      subject: DOC_SUBJECT,
      kind: "runbook-claim-unreadable",
      detail: `a row of the archived-deployment table in ${RUNBOOK} does not read as "| \`depl_…\` | when | \`depl_…\` | why |" and was skipped, so the recreate it records is invisible to this check: ${quoteLine(line)}`,
    });
  }

  findings.push(...auditRecreateChain(table.rows, input.deployments));
  findings.push(
    ...auditRecreateCounts(
      input,
      table.rows,
      danglingTerminals(table.rows, input.deployments),
    ),
  );
  return findings;
}

/**
 * Replacement IDs the table treats as current but that no live deployment
 * carries. Each one is a recreate that happened and was never written down.
 */
function danglingTerminals(
  rows: readonly RecreateRow[],
  deployments: readonly LiveDeployment[],
): Set<string> {
  const archivedIds = new Set(rows.map((row) => row.archived));
  const liveIds = new Set(deployments.map((deployment) => deployment.id));
  return new Set(
    rows
      .map((row) => row.replacedBy)
      .filter((id) => !archivedIds.has(id) && !liveIds.has(id)),
  );
}

/**
 * Checks the table against live deployments. Each agent's rows form a chain —
 * every archived deployment names its replacement — and the chain has to end at
 * the deployment that is actually live. A recreate recorded nowhere leaves the
 * chain ending at an ID that no longer exists, which is exactly the omission
 * the runbook warns about and cannot recover from later.
 */
function auditRecreateChain(
  rows: readonly RecreateRow[],
  deployments: readonly LiveDeployment[],
): DriftFinding[] {
  const findings: DriftFinding[] = [];

  const archivedIds = new Set<string>();
  for (const row of rows) {
    if (archivedIds.has(row.archived)) {
      findings.push({
        subject: DOC_SUBJECT,
        kind: "runbook-claim-unreadable",
        detail: `${RUNBOOK} records \`${row.archived}\` as archived on more than one row. Archival is permanent and happens once, so one of those rows names the wrong ID and the history it describes cannot be read`,
      });
    }
    archivedIds.add(row.archived);
  }

  const replacements = new Set<string>();
  for (const row of rows) {
    if (replacements.has(row.replacedBy)) {
      findings.push({
        subject: DOC_SUBJECT,
        kind: "runbook-claim-unreadable",
        detail: `${RUNBOOK} names \`${row.replacedBy}\` as the replacement on more than one row. A deployment replaces exactly one predecessor, so the recreate order cannot be read as written`,
      });
    }
    replacements.add(row.replacedBy);
  }

  for (const deployment of deployments) {
    if (!archivedIds.has(deployment.id)) {
      continue;
    }
    findings.push({
      subject: deployment.name,
      kind: "runbook-claim-stale",
      detail: `${RUNBOOK} lists \`${deployment.id}\` as archived, but that is the live deployment for "${deployment.name}" — the row names the wrong ID, and acting on it would archive a running schedule`,
    });
  }

  for (const terminal of danglingTerminals(rows, deployments)) {
    findings.push({
      subject: DOC_SUBJECT,
      kind: "runbook-claim-stale",
      detail: `${RUNBOOK} ends its recreate history at \`${terminal}\`, but no live deployment has that ID — a later recreate was never written down. Add its row from the Anthropic console before the archived ID is unrecoverable: \`GET /v1/deployments\` will not return it`,
    });
  }

  return findings;
}

/**
 * Walks back from a live deployment through the table, counting recreates.
 * Returns `null` on a cycle, which is unreadable rather than a count.
 */
function countRecreates(
  rows: readonly RecreateRow[],
  deploymentId: string,
): number | null {
  const predecessorOf = new Map(
    rows.map((row) => [row.replacedBy, row.archived]),
  );
  const visited = new Set([deploymentId]);
  let cursor = deploymentId;
  let count = 0;

  for (;;) {
    const previous = predecessorOf.get(cursor);
    if (previous === undefined) {
      return count;
    }
    if (visited.has(previous)) {
      return null;
    }
    visited.add(previous);
    cursor = previous;
    count += 1;
  }
}

function auditRecreateCounts(
  input: RunbookClaimInput,
  rows: readonly RecreateRow[],
  dangling: ReadonlySet<string>,
): DriftFinding[] {
  const claims = findRecreateCountClaims(input.markdown);
  if (claims === null) {
    return [
      {
        subject: DOC_SUBJECT,
        kind: "runbook-claim-unreadable",
        detail: `no sentence in ${RUNBOOK} counts how many times each deployment has been recreated. Write it as \`agent-name\` has been recreated N times — that exact form is what this check reads. See ${CLAIMS_ANCHOR}`,
      },
    ];
  }

  const findings: DriftFinding[] = [];
  for (const name of claims.counts.keys()) {
    if (input.definitionNames.includes(name)) {
      continue;
    }
    findings.push({
      subject: DOC_SUBJECT,
      kind: "runbook-claim-stale",
      detail: `${RUNBOOK} counts recreates for "${name}", which is not a checked-in definition — a rename left the prose behind. See ${CLAIMS_ANCHOR}`,
    });
  }

  for (const name of input.definitionNames) {
    findings.push(
      ...auditOneRecreateCount(input, rows, claims.counts, name, dangling),
    );
  }
  findings.push(...auditRecreateTotal(claims.paragraph, rows.length));
  return findings;
}

function auditOneRecreateCount(
  input: RunbookClaimInput,
  rows: readonly RecreateRow[],
  counts: ReadonlyMap<string, string>,
  name: string,
  dangling: ReadonlySet<string>,
): DriftFinding[] {
  const claimed = counts.get(name);
  if (claimed === undefined) {
    return [
      {
        subject: name,
        kind: "runbook-claim-unreadable",
        detail: `${RUNBOOK} does not count how many times "${name}" has been recreated, so nothing checks that its archived rows are all there. Write it as \`${name}\` has been recreated N times. See ${CLAIMS_ANCHOR}`,
      },
    ];
  }

  const deployment = input.deployments.find(
    (candidate) => candidate.name === name,
  );
  if (deployment === undefined) {
    // "deployment-missing" already covers this.
    return [];
  }

  const claimedCount = parseWrittenCount(claimed);
  if (claimedCount === null) {
    return [
      {
        subject: name,
        kind: "runbook-claim-unreadable",
        detail: `${RUNBOOK} says "${name}" has been recreated "${claimed}" times, which is not a count this check can read. Use an English word up to twenty, or digits`,
      },
    ];
  }

  const actual = countRecreates(rows, deployment.id);
  if (actual === null) {
    return [
      {
        subject: name,
        kind: "runbook-claim-unreadable",
        detail: `the archived-deployment table in ${RUNBOOK} loops when followed back from the live deployment \`${deployment.id}\`, so the recreates for "${name}" could not be counted. Two rows name each other as replacements`,
      },
    ];
  }

  if (actual === claimedCount) {
    return [];
  }

  // The count is walked back from the live deployment, so a table missing the
  // row that would name that deployment records zero recreates here and makes
  // any non-zero claim look wrong. Say that, rather than naming a number the
  // reader would go and "correct" into a second wrong sentence — and rather
  // than staying quiet, which is the one thing this module never does.
  const recordedAsReplacement = rows.some(
    (row) => row.replacedBy === deployment.id,
  );
  if (dangling.size > 0 && !recordedAsReplacement) {
    return [
      {
        subject: name,
        kind: "runbook-claim-unreadable",
        detail: `${RUNBOOK} says "${name}" has been recreated ${claimed} times, and its archived rows cannot confirm or contradict that: no row names the live deployment \`${deployment.id}\` as a replacement, and the table already ends somewhere that is not live. Add the missing row first, then this count is checked again`,
      },
    ];
  }

  return [
    {
      subject: name,
      kind: "runbook-claim-stale",
      detail: `${RUNBOOK} says "${name}" has been recreated ${claimed} times, but its archived rows record ${actual}. Either the sentence was not updated after the last recreate, or a row is missing`,
    },
  ];
}

function auditRecreateTotal(
  paragraph: string,
  rowCount: number,
): DriftFinding[] {
  const claimed = RECREATE_TOTAL_CLAIM.exec(paragraph)?.groups?.["total"];
  if (claimed === undefined) {
    return [
      {
        subject: DOC_SUBJECT,
        kind: "runbook-claim-unreadable",
        detail: `${RUNBOOK} states no total for the recreates it counts. Write it as "all N permanently" alongside the per-agent counts, so a row belonging to no live chain is still noticed. See ${CLAIMS_ANCHOR}`,
      },
    ];
  }

  const total = parseWrittenCount(claimed);
  if (total === null) {
    return [
      {
        subject: DOC_SUBJECT,
        kind: "runbook-claim-unreadable",
        detail: `${RUNBOOK} gives the recreate total as "${claimed}", which is not a count this check can read. Use an English word up to twenty, or digits`,
      },
    ];
  }

  if (total === rowCount) {
    return [];
  }
  return [
    {
      subject: DOC_SUBJECT,
      kind: "runbook-claim-stale",
      detail: `${RUNBOOK} says all ${claimed} recreates were permanent and deliberate, but its archived-deployment table lists ${rowCount} of them`,
    },
  ];
}

interface RecreateCountClaims {
  /** The paragraph the counts were read from, for the total claim. */
  paragraph: string;
  /** Agent name to the count as written, before it is read as a number. */
  counts: Map<string, string>;
}

/**
 * Finds the paragraph that counts recreates. Anchored on the claim form itself
 * rather than on a phrase, because other paragraphs discuss recreate counting
 * without stating one, and a check pointed at the wrong paragraph would report
 * a missing claim that is right there.
 */
function findRecreateCountClaims(markdown: string): RecreateCountClaims | null {
  for (const paragraph of markdown.split(/\n\s*\n/u)) {
    const matches = [...paragraph.matchAll(RECREATE_COUNT_CLAIM)];
    if (matches.length === 0) {
      continue;
    }
    const counts = new Map<string, string>();
    for (const match of matches) {
      const agent = match.groups?.["agent"];
      const count = match.groups?.["count"];
      if (agent === undefined || count === undefined) {
        continue;
      }
      counts.set(agent, count);
    }
    return { paragraph, counts };
  }
  return null;
}

/** Collapses a table line into something a one-line report can carry. */
function quoteLine(line: string): string {
  const collapsed = line.replace(/\s+/gu, " ").trim();
  return collapsed.length > 120
    ? `"${collapsed.slice(0, 117)}..."`
    : `"${collapsed}"`;
}
