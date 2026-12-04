import { describe, expect, it } from "vitest";

import { dataHealthWatchdogAgent } from "../../../agent-definitions/data-health-watchdog";
import { sanitizeNarrationLabel } from "~/lib/alert-delivery/narration-contract";
import {
  assertBoundedIncidentClassification,
  findIncidentEvidenceViolations,
} from "~/lib/operational-incidents/operational-incidents";
import {
  extractIngestRunId,
  INGEST_ALERT_PROFILES,
  META_TOKEN_ALERT_PROFILE,
  META_TOKEN_ROTATION_ALERT_PROFILE,
  resolveFailureCategory,
  UNCLASSIFIED_FAILURE_CATEGORY,
} from "./alert-classification";
import type { AlertProfile } from "./alert-classification";

const ALL_PROFILES: ReadonlyArray<readonly [string, AlertProfile]> = [
  ...Object.entries(INGEST_ALERT_PROFILES),
  ["meta_token", META_TOKEN_ALERT_PROFILE],
  ["meta_token_rotation", META_TOKEN_ROTATION_ALERT_PROFILE],
];

describe("alert profiles", () => {
  it.each(ALL_PROFILES)(
    "%s carries a classification the ledger will accept",
    (_name, profile) => {
      expect(() =>
        assertBoundedIncidentClassification(profile.classification),
      ).not.toThrow();
    },
  );

  it.each(ALL_PROFILES)(
    "%s names surfaces the incident evidence bounds allow",
    (_name, profile) => {
      expect(
        findIncidentEvidenceViolations({
          affectedSurfaces: profile.affectedSurfaces,
        }),
      ).toEqual([]);
    },
  );

  it.each(ALL_PROFILES)(
    "%s has a headline that survives narration sanitising unchanged",
    (_name, profile) => {
      // A headline that sanitising rewrites would reach Slack as the generic
      // "Operational alert", losing the most specific line in the message.
      expect(sanitizeNarrationLabel(profile.headline)).toBe(profile.headline);
    },
  );

  it("says on every non-MER source that revenue numbers are unaffected", () => {
    for (const profile of Object.values(INGEST_ALERT_PROFILES)) {
      if (profile.merCritical) continue;
      expect(profile.headline).toContain(
        "MER, spend, and revenue numbers are unaffected",
      );
    }
  });

  it("distinguishes a dead token from a check that could not run", () => {
    expect(META_TOKEN_ROTATION_ALERT_PROFILE.classification).not.toBe(
      META_TOKEN_ALERT_PROFILE.classification,
    );
    expect(META_TOKEN_ROTATION_ALERT_PROFILE.headline).toContain(
      "manual rotation",
    );
  });
});

describe("MER-critical split", () => {
  /**
   * Both this map and the watchdog speak to the same Slack channel about the
   * same ingest, so they must not disagree about which failures touch the
   * revenue numbers. The watchdog's own list is the reference, read out of its
   * system prompt rather than restated here.
   */
  function sourcesBetween(from: string, to: string): string[] {
    const prompt = dataHealthWatchdogAgent.system;
    const start = prompt.indexOf(from);
    const end = prompt.indexOf(to);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    return [...prompt.slice(start, end).matchAll(/`([a-z_]+)`/gu)]
      .map((match) => match[1] ?? "")
      .sort();
  }

  function ourSources(merCritical: boolean): string[] {
    return Object.entries(INGEST_ALERT_PROFILES)
      .filter(([, profile]) => profile.merCritical === merCritical)
      .map(([source]) => source)
      .sort();
  }

  it("marks exactly the sources the watchdog calls MER-critical", () => {
    expect(ourSources(true)).toEqual(
      sourcesBetween("MER-critical —", "Non-MER —"),
    );
  });

  it("marks exactly the sources the watchdog calls non-MER", () => {
    expect(ourSources(false)).toEqual(
      sourcesBetween("Non-MER —", "A MER-critical source absent"),
    );
  });
});

describe("resolveFailureCategory", () => {
  class WrapperError extends Error {
    override readonly cause: unknown;
    constructor(cause: unknown) {
      super("wrapper");
      this.name = "AmazonIngestError";
      this.cause = cause;
    }
  }

  it("reads the cause's class rather than any message text", () => {
    const cause = new Error("401 Unauthorized: token abc123 rejected");
    cause.name = "AmazonLwaTokenError";
    expect(resolveFailureCategory(new WrapperError(cause))).toBe(
      "upstream_auth_rejected",
    );
  });

  it("classifies an upstream API failure under the ingest wrapper", () => {
    const cause = new Error("500");
    cause.name = "SpApiError";
    expect(resolveFailureCategory(new WrapperError(cause))).toBe(
      "upstream_api_error",
    );
  });

  it.each([
    ["NorthbeamApiError", "upstream_api_error"],
    ["NorthbeamExportFailedError", "upstream_api_error"],
    // Running out of the scheduled budget is not an upstream outage, and the
    // two want different things looked at, so they must not share a slug.
    ["NorthbeamDeadlineError", "run_deadline_exceeded"],
  ])("classifies %s as %s", (errorName, expected) => {
    const cause = new Error("some upstream detail that must not travel");
    cause.name = errorName;
    expect(resolveFailureCategory(new WrapperError(cause))).toBe(expected);
  });

  it("keeps every category slug within the ledger's evidence bounds", () => {
    // A category reaches Slack, so a new one that the ledger would reject
    // would silently cost the alert its blast radius.
    for (const name of [
      "NorthbeamApiError",
      "NorthbeamExportFailedError",
      "NorthbeamDeadlineError",
    ]) {
      const cause = new Error("detail");
      cause.name = name;
      const failureCategory = resolveFailureCategory(cause);
      expect(failureCategory).not.toBe(UNCLASSIFIED_FAILURE_CATEGORY);
      expect(findIncidentEvidenceViolations({ failureCategory })).toEqual([]);
    }
  });

  it("falls back rather than passing an unknown class through", () => {
    const cause = new Error("something else");
    cause.name = "TypeError: cannot read properties of undefined";
    expect(resolveFailureCategory(new WrapperError(cause))).toBe(
      UNCLASSIFIED_FAILURE_CATEGORY,
    );
  });

  it("falls back for a thrown non-error", () => {
    expect(resolveFailureCategory("boom")).toBe(UNCLASSIFIED_FAILURE_CATEGORY);
    expect(resolveFailureCategory(null)).toBe(UNCLASSIFIED_FAILURE_CATEGORY);
  });

  it("terminates on a self-referential cause chain", () => {
    const looping = new Error("loop");
    looping.name = "LoopError";
    Object.defineProperty(looping, "cause", { value: looping });
    expect(resolveFailureCategory(looping)).toBe(UNCLASSIFIED_FAILURE_CATEGORY);
  });

  it("produces a category the ledger's evidence bounds accept", () => {
    const cause = new Error("nope");
    cause.name = "MetaApiError";
    const failureCategory = resolveFailureCategory(new WrapperError(cause));
    expect(findIncidentEvidenceViolations({ failureCategory })).toEqual([]);
  });
});

describe("extractIngestRunId", () => {
  it("reads the run id every ingest error carries", () => {
    const error = Object.assign(new Error("failed"), {
      ingestRunId: "3f2504e0-4f89-11d3-9a0c-0305e82c3301",
    });
    expect(extractIngestRunId(error)).toBe(
      "3f2504e0-4f89-11d3-9a0c-0305e82c3301",
    );
  });

  it("returns null when the error carries no usable run id", () => {
    expect(extractIngestRunId(new Error("plain"))).toBeNull();
    expect(extractIngestRunId("string failure")).toBeNull();
    expect(extractIngestRunId(null)).toBeNull();
    expect(
      extractIngestRunId(Object.assign(new Error("x"), { ingestRunId: 7 })),
    ).toBeNull();
    expect(
      extractIngestRunId(Object.assign(new Error("x"), { ingestRunId: "" })),
    ).toBeNull();
  });
});
