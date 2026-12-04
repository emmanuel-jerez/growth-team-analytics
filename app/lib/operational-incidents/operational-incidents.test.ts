/**
 * The bound these tests defend: no raw upstream error text, payload, or stack
 * trace may reach a Slack consumer. `OperationalIncidentEvidence` gets
 * most of the way there by having no free-text key, and the slug pattern closes
 * the rest — a caller writing `failureCategory: String(error)` has to fail at
 * the write, not quietly in a channel.
 */

import { describe, expect, it } from "vitest";

import {
  assertBoundedIncidentClassification,
  assertBoundedIncidentEvidence,
  findIncidentEvidenceViolations,
  INCIDENT_EVIDENCE_LIMITS,
  isOperationalIncidentKind,
  NON_TERMINAL_OPERATIONAL_INCIDENT_STATUSES,
  parseIncidentEvidence,
  requireOperationalIncidentKind,
} from "./operational-incidents";

describe("findIncidentEvidenceViolations", () => {
  it("accepts empty evidence", () => {
    expect(findIncidentEvidenceViolations({})).toEqual([]);
  });

  it("accepts fully populated, in-bounds evidence", () => {
    expect(
      findIncidentEvidenceViolations({
        affectedCount: 12,
        amountAtStake: 1240.55,
        failureCategory: "destination_url_unmapped",
        affectedSurfaces: ["Attribution dashboard", "Coverage review"],
        ingestRunId: "b3f1c2d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
        coverageRowKeys: ["https://amazon.beautyco.example/nc10-reset"],
      }),
    ).toEqual([]);
  });

  it("rejects too many coverage row keys", () => {
    const coverageRowKeys = Array.from(
      { length: INCIDENT_EVIDENCE_LIMITS.coverageRowKeysMaxCount + 1 },
      (_, index) => `https://amazon.beautyco.example/nc10-${String(index)}`,
    );
    expect(findIncidentEvidenceViolations({ coverageRowKeys })).not.toEqual([]);
  });

  it.each([
    ["a blank key", [" "]],
    ["a multi-line key", ["https://amazon.beautyco.example/nc10\nnc11"]],
  ])("rejects %s in coverageRowKeys", (_label, coverageRowKeys) => {
    expect(findIncidentEvidenceViolations({ coverageRowKeys })).not.toEqual([]);
  });

  it("rejects a coverage row key longer than the coverage page accepts", () => {
    const coverageRowKeys = [
      `https://amazon.beautyco.example/${"n".repeat(
        INCIDENT_EVIDENCE_LIMITS.coverageRowKeyMaxLength,
      )}`,
    ];
    expect(
      findIncidentEvidenceViolations({ coverageRowKeys }).join(" "),
    ).toContain("single-line keys");
  });

  it.each([
    ["a formatted exception", "Error: connection reset by peer"],
    ["a stack frame", "at buildAggregate (/var/task/index.js:120:15)"],
    ["a sentence", "Meta rejected the token"],
    ["mixed case", "Meta_Auth_Rejected"],
    ["leading punctuation", "-meta_auth_rejected"],
    ["whitespace", "meta auth rejected"],
    ["a newline", "meta_auth\nrejected"],
  ])("rejects %s as a failureCategory", (_label, failureCategory) => {
    const violations = findIncidentEvidenceViolations({ failureCategory });
    expect(violations).not.toEqual([]);
  });

  it("rejects a failureCategory that is merely too long", () => {
    const violations = findIncidentEvidenceViolations({
      failureCategory: "a".repeat(
        INCIDENT_EVIDENCE_LIMITS.failureCategoryMaxLength + 1,
      ),
    });
    expect(violations.join(" ")).toContain(
      "upstream error text was passed through",
    );
  });

  it.each([
    ["a negative count", { affectedCount: -1 }],
    ["a fractional count", { affectedCount: 1.5 }],
    ["a non-finite amount", { amountAtStake: Number.POSITIVE_INFINITY }],
    ["a NaN amount", { amountAtStake: Number.NaN }],
    ["a negative amount", { amountAtStake: -0.01 }],
  ])("rejects %s", (_label, evidence) => {
    expect(findIncidentEvidenceViolations(evidence)).not.toEqual([]);
  });

  it("accepts a zero count and a zero amount", () => {
    expect(
      findIncidentEvidenceViolations({ affectedCount: 0, amountAtStake: 0 }),
    ).toEqual([]);
  });

  it("rejects too many affected surfaces", () => {
    const affectedSurfaces = Array.from(
      { length: INCIDENT_EVIDENCE_LIMITS.affectedSurfacesMaxCount + 1 },
      (_unused, index) => `Surface ${String(index)}`,
    );
    expect(findIncidentEvidenceViolations({ affectedSurfaces })).not.toEqual(
      [],
    );
  });

  it.each([
    ["an empty label", [""]],
    ["a whitespace-only label", ["   "]],
    ["a multi-line label", ["Attribution dashboard\nstack trace follows"]],
  ])("rejects %s in affectedSurfaces", (_label, affectedSurfaces) => {
    expect(findIncidentEvidenceViolations({ affectedSurfaces })).not.toEqual(
      [],
    );
  });

  it("rejects an over-long affected surface", () => {
    expect(
      findIncidentEvidenceViolations({
        affectedSurfaces: [
          "s".repeat(INCIDENT_EVIDENCE_LIMITS.affectedSurfaceMaxLength + 1),
        ],
      }),
    ).not.toEqual([]);
  });

  it("rejects an ingestRunId that is not a UUID", () => {
    expect(
      findIncidentEvidenceViolations({ ingestRunId: "run-42" }).join(" "),
    ).toContain("ingest_runs UUID");
  });

  it("reports every broken bound at once, not just the first", () => {
    const violations = findIncidentEvidenceViolations({
      affectedCount: -1,
      failureCategory: "Not A Slug",
      ingestRunId: "nope",
    });
    expect(violations).toHaveLength(3);
  });
});

describe("assertBoundedIncidentEvidence", () => {
  it("passes in-bounds evidence through silently", () => {
    expect(() =>
      assertBoundedIncidentEvidence({ failureCategory: "meta_auth_rejected" }),
    ).not.toThrow();
  });

  it("throws with the reason when evidence is out of bounds", () => {
    expect(() =>
      assertBoundedIncidentEvidence({
        failureCategory: "Error: connection reset",
      }),
    ).toThrow(/Refusing to record operational incident evidence/);
  });
});

describe("assertBoundedIncidentClassification", () => {
  it.each([
    "meta_url_spend_unavailable",
    "meta_token_unauthenticated",
    "coverage_gap",
  ])("accepts the code-assigned slug %j", (classification) => {
    expect(() =>
      assertBoundedIncidentClassification(classification),
    ).not.toThrow();
  });

  it.each([
    ["a formatted exception", "Error: connection reset by peer"],
    ["a sentence", "Meta rejected the token"],
    ["mixed case", "Meta_Auth_Rejected"],
    ["an empty string", ""],
    ["a newline", "meta_auth\nrejected"],
  ])("rejects %s", (_label, classification) => {
    // The vocabulary is deliberately open, but the shape is not: without this,
    // classification: String(error) would persist and be handed to a consumer
    // that posts it.
    expect(() => assertBoundedIncidentClassification(classification)).toThrow(
      /must be a lowercase code-assigned slug/,
    );
  });

  it("rejects a classification that is merely too long", () => {
    expect(() => assertBoundedIncidentClassification("a".repeat(65))).toThrow(
      /at most 64 characters/,
    );
  });
});

describe("NON_TERMINAL_OPERATIONAL_INCIDENT_STATUSES", () => {
  it("lets a mapping proposal move on from proposal_pending", () => {
    // Otherwise the status is unreachable in practice and MR 4 would need a
    // migration to widen the check constraint.
    expect(NON_TERMINAL_OPERATIONAL_INCIDENT_STATUSES).toContain(
      "proposal_pending",
    );
    expect(NON_TERMINAL_OPERATIONAL_INCIDENT_STATUSES).toContain("open");
  });

  it.each(["recovered", "applied", "dismissed"])(
    "treats %s as terminal, so it cannot be settled twice",
    (status) => {
      expect(NON_TERMINAL_OPERATIONAL_INCIDENT_STATUSES).not.toContain(status);
    },
  );
});

describe("isOperationalIncidentKind", () => {
  it.each(["ingest_failure", "token_health", "mapping_proposal"])(
    "accepts %s",
    (kind) => {
      expect(isOperationalIncidentKind(kind)).toBe(true);
    },
  );

  it.each([["recovered"], [""], [null], [undefined], [42], [{}]])(
    "rejects %j",
    (value) => {
      expect(isOperationalIncidentKind(value)).toBe(false);
    },
  );
});

describe("requireOperationalIncidentKind", () => {
  it("narrows a known kind", () => {
    expect(requireOperationalIncidentKind("token_health")).toBe("token_health");
  });

  it("fails loudly when the check constraint and the union have drifted", () => {
    expect(() => requireOperationalIncidentKind("something_new")).toThrow(
      /have drifted/,
    );
  });
});

describe("parseIncidentEvidence", () => {
  it("round-trips in-bounds evidence", () => {
    const evidence = {
      affectedCount: 3,
      amountAtStake: 42.5,
      failureCategory: "destination_url_unmapped",
      affectedSurfaces: ["Attribution dashboard"],
      ingestRunId: "b3f1c2d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
      coverageRowKeys: ["https://amazon.beautyco.example/nc10-reset"],
    };
    expect(parseIncidentEvidence(evidence)).toEqual(evidence);
  });

  it("drops coverage row keys that break their bound, so a proposal cannot settle on a leaked value", () => {
    expect(
      parseIncidentEvidence({
        affectedCount: 1,
        coverageRowKeys: ["https://amazon.beautyco.example/nc10\nsecond line"],
      }),
    ).toEqual({ affectedCount: 1 });
  });

  it.each([[null], [undefined], ["a string"], [42], [[1, 2, 3]]])(
    "returns empty evidence for %j",
    (value) => {
      expect(parseIncidentEvidence(value)).toEqual({});
    },
  );

  it("drops unknown keys rather than passing them through", () => {
    expect(
      parseIncidentEvidence({
        affectedCount: 2,
        errorMessage: "Error: connection reset by peer",
        rawPayload: { body: "..." },
      }),
    ).toEqual({ affectedCount: 2 });
  });

  it("drops a known key whose value breaks its bound, keeping the rest", () => {
    // A row written before a bound tightened must degrade to partial evidence
    // rather than leak the value the bound now rejects.
    expect(
      parseIncidentEvidence({
        affectedCount: 5,
        failureCategory: "Error: connection reset by peer",
      }),
    ).toEqual({ affectedCount: 5 });
  });

  it("drops values of the wrong type", () => {
    expect(
      parseIncidentEvidence({
        affectedCount: "5",
        amountAtStake: null,
        affectedSurfaces: ["ok", 7],
      }),
    ).toEqual({});
  });

  it("never returns evidence that would fail the write-path bound", () => {
    const parsed = parseIncidentEvidence({
      affectedCount: -3,
      amountAtStake: Number.NaN,
      failureCategory: "Not A Slug",
      affectedSurfaces: ["fine", "also\nfine?"],
      ingestRunId: "not-a-uuid",
    });
    expect(findIncidentEvidenceViolations(parsed)).toEqual([]);
    expect(parsed).toEqual({});
  });
});
