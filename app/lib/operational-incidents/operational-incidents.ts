/**
 * Pure bounds for incident evidence. No database, no network — imported by the
 * DAO, by the delivery helpers, and by their tests.
 *
 * The point of this module is one guarantee: **nothing that reaches a Slack
 * consumer can carry raw upstream error text.** `ingest_runs.error_message`,
 * upstream response bodies, and stack traces stay server-side
 * (`docs/claude-tag.md`), and the alerting layer narrates a code-assigned
 * classification instead.
 *
 * `OperationalIncidentEvidence` gets that most of the way by having no
 * free-text key to abuse. These checks close the rest of the gap: a caller can
 * still write `failureCategory: String(error)`, and the slug pattern below is
 * what makes that fail loudly at the write instead of quietly in a channel.
 */

import type {
  OperationalIncidentEvidence,
  OperationalIncidentKind,
  OperationalIncidentStatus,
} from "./operational-incidents.types";

/**
 * The statuses an incident can still move out of.
 *
 * `recovered`, `applied`, and `dismissed` are terminal, and the write path
 * refuses to move an incident out of them — that is what stops a recovery
 * observer, which runs on every successful ingest, from settling the same
 * incident twice and posting a duplicate recovery.
 *
 * `proposal_pending` is deliberately *not* terminal. A mapping proposal's life
 * is propose, then apply or dismiss, so treating it as an endpoint would make
 * the status unreachable in practice and force a migration to widen the check
 * constraint later.
 */
export const NON_TERMINAL_OPERATIONAL_INCIDENT_STATUSES: readonly OperationalIncidentStatus[] =
  ["open", "proposal_pending"];

const OPERATIONAL_INCIDENT_KINDS: readonly OperationalIncidentKind[] = [
  "ingest_failure",
  "token_health",
  "mapping_proposal",
];

export const INCIDENT_EVIDENCE_LIMITS = {
  failureCategoryMaxLength: 64,
  affectedSurfacesMaxCount: 12,
  affectedSurfaceMaxLength: 64,
  coverageRowKeysMaxCount: 10,
  // Matches the longest `coverageRow` value the coverage-review page accepts,
  // so the ledger can record any row the page can be deep-linked to. A key is
  // a normalized destination URL, not free text, but it is long enough to hide
  // a payload in, so it is bounded on both count and length.
  coverageRowKeyMaxLength: 4_000,
} as const;

/**
 * A failure category is a code-assigned slug (`meta_auth_rejected`), not a
 * sentence. Anchored, lowercase, no whitespace and no punctuation — which is
 * precisely what a formatted exception has, so `String(error)` cannot pass.
 */
export const INCIDENT_FAILURE_CATEGORY_PATTERN = /^[a-z0-9][a-z0-9_]*$/;

/**
 * An affected surface is a short human label for a page, report, or metric
 * ("Attribution dashboard"). Free-form enough to read well in Slack, bounded
 * enough that a payload cannot hide in it: single line, length-capped.
 */
const AFFECTED_SURFACE_PATTERN = /^[^\n\r]+$/;

/**
 * A coverage row key is single-line for the same reason a surface label is: the
 * evidence is rendered into a Slack message, and a newline would let a caller
 * forge lines the code did not write.
 */
const COVERAGE_ROW_KEY_PATTERN = /^[^\n\r]+$/;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Returns a plain-language reason for every bound the evidence breaks. An
 * empty array means the evidence is safe to persist and to narrate.
 */
export function findIncidentEvidenceViolations(
  evidence: OperationalIncidentEvidence,
): readonly string[] {
  const violations: string[] = [];

  const { affectedCount, amountAtStake, failureCategory, affectedSurfaces } =
    evidence;

  if (affectedCount !== undefined) {
    if (!Number.isInteger(affectedCount) || affectedCount < 0) {
      violations.push(
        `affectedCount must be a non-negative integer, received ${String(affectedCount)}.`,
      );
    }
  }

  if (amountAtStake !== undefined) {
    if (!Number.isFinite(amountAtStake) || amountAtStake < 0) {
      violations.push(
        `amountAtStake must be a non-negative finite number, received ${String(amountAtStake)}.`,
      );
    }
  }

  if (failureCategory !== undefined) {
    if (
      failureCategory.length > INCIDENT_EVIDENCE_LIMITS.failureCategoryMaxLength
    ) {
      violations.push(
        `failureCategory must be at most ${String(
          INCIDENT_EVIDENCE_LIMITS.failureCategoryMaxLength,
        )} characters; a long value usually means upstream error text was passed through.`,
      );
    } else if (!INCIDENT_FAILURE_CATEGORY_PATTERN.test(failureCategory)) {
      violations.push(
        "failureCategory must be a lowercase code-assigned slug such as 'meta_auth_rejected'; upstream error text is never allowed.",
      );
    }
  }

  if (affectedSurfaces !== undefined) {
    if (
      affectedSurfaces.length >
      INCIDENT_EVIDENCE_LIMITS.affectedSurfacesMaxCount
    ) {
      violations.push(
        `affectedSurfaces must list at most ${String(
          INCIDENT_EVIDENCE_LIMITS.affectedSurfacesMaxCount,
        )} surfaces.`,
      );
    }
    for (const surface of affectedSurfaces) {
      if (
        surface.trim() === "" ||
        surface.length > INCIDENT_EVIDENCE_LIMITS.affectedSurfaceMaxLength ||
        !AFFECTED_SURFACE_PATTERN.test(surface)
      ) {
        violations.push(
          `affectedSurfaces entries must be single-line labels of at most ${String(
            INCIDENT_EVIDENCE_LIMITS.affectedSurfaceMaxLength,
          )} characters.`,
        );
        break;
      }
    }
  }

  if (
    evidence.ingestRunId !== undefined &&
    !UUID_PATTERN.test(evidence.ingestRunId)
  ) {
    violations.push("ingestRunId must be an ingest_runs UUID.");
  }

  const { coverageRowKeys } = evidence;
  if (coverageRowKeys !== undefined) {
    if (
      coverageRowKeys.length > INCIDENT_EVIDENCE_LIMITS.coverageRowKeysMaxCount
    ) {
      violations.push(
        `coverageRowKeys must list at most ${String(
          INCIDENT_EVIDENCE_LIMITS.coverageRowKeysMaxCount,
        )} coverage rows.`,
      );
    }
    for (const key of coverageRowKeys) {
      if (
        key.trim() === "" ||
        key.length > INCIDENT_EVIDENCE_LIMITS.coverageRowKeyMaxLength ||
        !COVERAGE_ROW_KEY_PATTERN.test(key)
      ) {
        violations.push(
          `coverageRowKeys entries must be single-line keys of at most ${String(
            INCIDENT_EVIDENCE_LIMITS.coverageRowKeyMaxLength,
          )} characters.`,
        );
        break;
      }
    }
  }

  return violations;
}

/**
 * Throws when the evidence breaks any bound. Called on the write path so an
 * unbounded value can never be persisted, let alone narrated.
 */
export function assertBoundedIncidentEvidence(
  evidence: OperationalIncidentEvidence,
): void {
  const violations = findIncidentEvidenceViolations(evidence);
  if (violations.length > 0) {
    throw new Error(
      `Refusing to record operational incident evidence: ${violations.join(" ")}`,
    );
  }
}

/**
 * Throws unless the classification is a code-assigned slug.
 *
 * The *vocabulary* is deliberately unconstrained — no check constraint pins the
 * allowed values, because the first consumers will show which labels are
 * load-bearing. That is a different thing from the *shape* being unconstrained:
 * without this, `classification: String(error)` would persist happily and be
 * handed straight back to a consumer that posts it, which is the exact leak the
 * evidence bounds exist to prevent one field over.
 */
export function assertBoundedIncidentClassification(
  classification: string,
): void {
  if (
    classification.length > INCIDENT_EVIDENCE_LIMITS.failureCategoryMaxLength ||
    !INCIDENT_FAILURE_CATEGORY_PATTERN.test(classification)
  ) {
    throw new Error(
      `Refusing to record operational incident classification ${JSON.stringify(
        classification,
      )}: it must be a lowercase code-assigned slug such as 'meta_url_spend_unavailable', at most ${String(
        INCIDENT_EVIDENCE_LIMITS.failureCategoryMaxLength,
      )} characters. Upstream error text is never allowed.`,
    );
  }
}

export function isOperationalIncidentKind(
  value: unknown,
): value is OperationalIncidentKind {
  return OPERATIONAL_INCIDENT_KINDS.some((kind) => kind === value);
}

/**
 * Narrows a `kind` column value. Unreachable in practice — the
 * `operational_incidents_kind_check` constraint allows exactly these three —
 * so an unknown value means the constraint and the union have drifted apart,
 * which is worth failing loudly rather than papering over.
 */
export function requireOperationalIncidentKind(
  value: unknown,
): OperationalIncidentKind {
  if (!isOperationalIncidentKind(value)) {
    throw new Error(
      `operational_incidents.kind holds ${JSON.stringify(value)}, which OperationalIncidentKind does not cover. The check constraint and the union have drifted.`,
    );
  }
  return value;
}

/**
 * Reads an `evidence` column back into the bounded shape.
 *
 * Deliberately lossy rather than throwing: it keeps the keys that are present
 * and within bounds and silently drops everything else. A single malformed row
 * must not be able to wedge the recovery observer, which reads every open
 * incident for a source on each successful run — and dropping is the safe
 * direction, because the values this discards are exactly the ones that must
 * never reach a channel.
 *
 * This is validation rather than a cast on purpose. `jsonb` is `unknown` at the
 * type level, and asserting the shape with `$type<>()` would let a row written
 * by anything other than this DAO past the bound the module exists to enforce.
 */
export function parseIncidentEvidence(
  value: unknown,
): OperationalIncidentEvidence {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {};
  }
  const record: Record<string, unknown> = { ...value };
  const evidence: OperationalIncidentEvidence = {};

  // Each field is admitted only if it survives its own bound, so a row written
  // before a bound tightened degrades to partial evidence rather than leaking
  // the value the bound now rejects.
  const affectedCount = record["affectedCount"];
  if (typeof affectedCount === "number" && passesBound({ affectedCount })) {
    evidence.affectedCount = affectedCount;
  }

  const amountAtStake = record["amountAtStake"];
  if (typeof amountAtStake === "number" && passesBound({ amountAtStake })) {
    evidence.amountAtStake = amountAtStake;
  }

  const failureCategory = record["failureCategory"];
  if (typeof failureCategory === "string" && passesBound({ failureCategory })) {
    evidence.failureCategory = failureCategory;
  }

  const affectedSurfaces = record["affectedSurfaces"];
  if (isStringArray(affectedSurfaces) && passesBound({ affectedSurfaces })) {
    evidence.affectedSurfaces = affectedSurfaces;
  }

  const ingestRunId = record["ingestRunId"];
  if (typeof ingestRunId === "string" && passesBound({ ingestRunId })) {
    evidence.ingestRunId = ingestRunId;
  }

  const coverageRowKeys = record["coverageRowKeys"];
  if (isStringArray(coverageRowKeys) && passesBound({ coverageRowKeys })) {
    evidence.coverageRowKeys = coverageRowKeys;
  }

  return evidence;
}

function passesBound(evidence: OperationalIncidentEvidence): boolean {
  return findIncidentEvidenceViolations(evidence).length === 0;
}

function isStringArray(value: unknown): value is readonly string[] {
  return (
    Array.isArray(value) &&
    value.every((entry: unknown) => typeof entry === "string")
  );
}
