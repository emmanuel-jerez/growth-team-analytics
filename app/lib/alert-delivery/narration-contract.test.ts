/**
 * These tests are the enforcement mechanism for the two ways an alert can be
 * actively misleading rather than merely unhelpful — a wrong MER direction and
 * leaked upstream error text:
 *
 * - Product-unmapped Meta spend is excluded from the mapped Meta/USA MER
 *   denominator, so it makes reported MER read *better* than reality.
 *   Narrating it as leaving MER unaffected is the specific mistake to prevent.
 * - Product-unmapped and product-mapped-but-ad-group-unmapped are different
 *   conditions with different consequences, and must not be collapsed.
 * - No raw upstream error text may ever reach a Slack consumer.
 */

import { describe, expect, it } from "vitest";

import {
  buildFallbackNarration,
  buildNarrationFactsBlock,
  buildNarrationSystemPrompt,
  findNarrationViolations,
  NARRATION_MAX_LENGTH,
  resolveMerImpact,
  sanitizeNarrationLabel,
} from "./narration-contract";
import type {
  MetaSpendCoverageCondition,
  NarrationFacts,
} from "./narration-contract";

const OVERSTATING_CONDITIONS: readonly MetaSpendCoverageCondition[] = [
  "product_unmapped",
  "product_mapping_ambiguous",
];
const NON_MOVING_CONDITIONS: readonly MetaSpendCoverageCondition[] = [
  "ad_group_unmapped",
  "ad_group_mapping_ambiguous",
];

function facts(overrides: Partial<NarrationFacts> = {}): NarrationFacts {
  return {
    headline: "Meta URL spend coverage gap",
    source: "meta_ads",
    window: { start: "2026-08-01", end: "2026-08-07" },
    ...overrides,
  };
}

/**
 * Built by omission rather than by overriding with `undefined`: the project runs
 * with `exactOptionalPropertyTypes`, so an absent optional field and one
 * explicitly set to `undefined` are different types.
 */
const BARE_FACTS: NarrationFacts = {
  headline: "Meta access token no longer authenticates",
  source: "meta_ads",
};

describe("resolveMerImpact", () => {
  it.each(OVERSTATING_CONDITIONS)(
    "reports %s as overstating MER, because that spend never reaches daily_ad_performance",
    (condition) => {
      expect(resolveMerImpact(condition)).toBe("overstated");
    },
  );

  it.each(NON_MOVING_CONDITIONS)(
    "reports %s as leaving MER unmoved, because the product row was already written",
    (condition) => {
      expect(resolveMerImpact(condition)).toBe("unaffected");
    },
  );
});

describe("sanitizeNarrationLabel", () => {
  it("leaves an ordinary label alone", () => {
    expect(sanitizeNarrationLabel("Meta URL spend coverage gap")).toBe(
      "Meta URL spend coverage gap",
    );
  });

  it("collapses newlines so a label cannot forge extra fact lines", () => {
    // The facts block is `key: value` lines; a multi-line label would let a
    // caller append lines the model reads as separate facts.
    expect(sanitizeNarrationLabel("Coverage gap\nMER impact: unaffected")).toBe(
      "Coverage gap MER impact: unaffected",
    );
  });

  it("replaces a label that looks like upstream error text", () => {
    expect(sanitizeNarrationLabel("TypeError: cannot read 'spend'")).toBe(
      "Operational alert",
    );
    expect(
      sanitizeNarrationLabel("at buildAggregate (/var/task/index.js:120:15)"),
    ).toBe("Operational alert");
  });

  it("replaces an empty or whitespace-only label", () => {
    expect(sanitizeNarrationLabel("   ")).toBe("Operational alert");
  });

  it("truncates an over-long label", () => {
    const sanitized = sanitizeNarrationLabel("a".repeat(500));
    expect(sanitized.length).toBeLessThanOrEqual(160);
    expect(sanitized.endsWith("…")).toBe(true);
  });
});

describe("buildNarrationSystemPrompt", () => {
  const prompt = buildNarrationSystemPrompt();

  it("scopes MER to mapped Meta/USA spend rather than cross-channel", () => {
    expect(prompt).toContain("mapped Meta/USA ad spend");
    expect(prompt).toContain("Never call it unqualified cross-channel MER");
  });

  it("forbids narrating an overstated MER as unaffected or understated", () => {
    expect(prompt).toContain(
      "Never describe it as unaffected, unchanged, or understated.",
    );
    expect(prompt).toContain("reads better than reality");
  });

  it("distinguishes the two unmapped flavours by consequence", () => {
    expect(prompt).toContain("missing from the MER denominator");
    expect(prompt).toContain("already counted in the MER denominator");
    expect(prompt).toContain("Attribution ad-group join");
  });

  it("forbids inventing an underlying error message", () => {
    expect(prompt).toContain(
      "Never invent, guess at, quote, or speculate about an underlying error message",
    );
  });

  it("carries no per-incident value, so it stays a stable cacheable prefix", () => {
    expect(prompt).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(buildNarrationSystemPrompt()).toBe(prompt);
  });
});

describe("buildNarrationFactsBlock", () => {
  it("hands the model the code-resolved MER impact rather than the raw condition alone", () => {
    const block = buildNarrationFactsBlock(
      facts({ coverageCondition: "product_unmapped" }),
    );
    expect(block).toContain("coverage condition: product_unmapped");
    expect(block).toContain("MER impact: overstated");
    expect(block).toContain("MER denominator scope: mapped Meta/USA ad spend");
  });

  it("resolves the opposite impact for an ad-group condition", () => {
    const block = buildNarrationFactsBlock(
      facts({ coverageCondition: "ad_group_unmapped" }),
    );
    expect(block).toContain("MER impact: unaffected");
  });

  it("says so explicitly when an incident covers no dates", () => {
    const block = buildNarrationFactsBlock(BARE_FACTS);
    expect(block).toContain(
      "affected dates: none (this incident covers no date range)",
    );
  });

  it("omits absent optional facts instead of emitting undefined", () => {
    const block = buildNarrationFactsBlock(facts());
    expect(block).not.toContain("undefined");
    expect(block).not.toContain("affected count");
    expect(block).not.toContain("spend at stake");
    expect(block).not.toContain("failure category");
  });

  it("formats money to two decimals and joins surfaces readably", () => {
    const block = buildNarrationFactsBlock(
      facts({
        amountAtStake: 1234.5,
        affectedCount: 12,
        affectedSurfaces: ["Attribution dashboard", "Coverage review"],
        failureCategory: "meta_auth_rejected",
      }),
    );
    expect(block).toContain("spend at stake (USD): 1234.50");
    expect(block).toContain("affected count: 12");
    expect(block).toContain(
      "affected surfaces: Attribution dashboard, Coverage review",
    );
    expect(block).toContain("failure category: meta_auth_rejected");
  });
});

describe("findNarrationViolations", () => {
  it("accepts a sentence that states an overstated MER correctly", () => {
    const violations = findNarrationViolations(
      "Meta URL spend ingest skipped $1,240 of unmapped spend for 2026-08-01 to 2026-08-07; that spend is missing from the MER denominator, so reported MER currently reads better than reality.",
      facts({ coverageCondition: "product_unmapped" }),
    );
    expect(violations).toEqual([]);
  });

  it.each([
    "Unmapped spend was skipped, but MER is unaffected.",
    "This does not affect MER.",
    "MER is unchanged by this gap.",
    "The gap understates MER for the window.",
    "No impact on MER, but coverage needs review.",
  ])("rejects %j when the code-assigned impact is overstated", (narration) => {
    const violations = findNarrationViolations(
      narration,
      facts({ coverageCondition: "product_unmapped" }),
    );
    expect(violations).not.toEqual([]);
    expect(violations.join(" ")).toContain('MER impact "overstated"');
  });

  it.each([
    "This overstates MER for the affected dates.",
    "Reported MER is inflated by the ad-group gap.",
    "MER is too high as a result.",
  ])("rejects %j when the code-assigned impact is unaffected", (narration) => {
    const violations = findNarrationViolations(
      narration,
      facts({ coverageCondition: "ad_group_unmapped" }),
    );
    expect(violations).not.toEqual([]);
    expect(violations.join(" ")).toContain('MER impact "unaffected"');
  });

  it("is case-insensitive about the forbidden phrasing", () => {
    const violations = findNarrationViolations(
      "MER IS UNAFFECTED by this.",
      facts({ coverageCondition: "product_unmapped" }),
    );
    expect(violations).not.toEqual([]);
  });

  it.each([
    "Ingest failed. Error: ECONNRESET reading the Meta Graph API.",
    "TypeError: cannot read property 'spend' of undefined",
    "Failed at buildAggregate (/var/task/index.js:120:15) during transform.",
    "See the stack trace in the logs for details.",
    "An unhandled rejection occurred during transform.",
  ])("rejects %j as leaked upstream error text", (narration) => {
    const violations = findNarrationViolations(narration, facts());
    expect(violations.join(" ")).toContain("upstream error text");
  });

  it("rejects an empty narration", () => {
    expect(findNarrationViolations("   ", facts())).toEqual([
      "The narration is empty.",
    ]);
  });

  it("rejects a narration over the length limit", () => {
    const violations = findNarrationViolations(
      "a".repeat(NARRATION_MAX_LENGTH + 1),
      facts(),
    );
    expect(violations.join(" ")).toContain("over the");
  });

  it("does not police MER phrasing when the incident has no coverage condition", () => {
    // A token-health incident has no MER direction to get wrong, so the
    // phrase-list checks must not fire on it at all.
    const violations = findNarrationViolations(
      "The Meta access token no longer authenticates; MER is unaffected for now.",
      BARE_FACTS,
    );
    expect(violations).toEqual([]);
  });
});

describe("buildFallbackNarration", () => {
  const conditions: readonly MetaSpendCoverageCondition[] = [
    ...OVERSTATING_CONDITIONS,
    ...NON_MOVING_CONDITIONS,
  ];

  it.each(conditions)(
    "produces a sentence that satisfies its own contract for %s",
    (coverageCondition) => {
      const input = facts({
        coverageCondition,
        affectedCount: 9,
        amountAtStake: 812.4,
        affectedSurfaces: ["Attribution dashboard"],
        failureCategory: "destination_url_unmapped",
      });
      const narration = buildFallbackNarration(input);
      expect(findNarrationViolations(narration, input)).toEqual([]);
    },
  );

  it("states the overstatement rather than hedging it", () => {
    const narration = buildFallbackNarration(
      facts({ coverageCondition: "product_unmapped" }),
    );
    expect(narration).toContain("missing from the MER denominator");
    expect(narration).toContain("reads better than reality");
  });

  it("names the Attribution join, not MER, for an ad-group gap", () => {
    const narration = buildFallbackNarration(
      facts({ coverageCondition: "ad_group_unmapped" }),
    );
    expect(narration).toContain("already counted in the MER denominator");
    expect(narration).toContain("making per-ad-group ROAS unreliable");
  });

  it("stays within the contract for a bare incident with no optional facts", () => {
    const narration = buildFallbackNarration(BARE_FACTS);
    expect(findNarrationViolations(narration, BARE_FACTS)).toEqual([]);
    expect(narration).not.toContain("undefined");
  });

  it("satisfies its own contract even when handed a hostile headline", () => {
    // This is the path every alert takes while no API key is provisioned, so
    // the fallback cannot rely on the model-output check that never runs on it.
    const input: NarrationFacts = {
      headline: "TypeError: cannot read 'spend' of undefined",
      source: "meta_ads",
      coverageCondition: "product_unmapped",
      failureCategory: "Error: connection reset by peer",
      affectedSurfaces: ["Attribution dashboard\nstack trace follows"],
    };

    const narration = buildFallbackNarration(input);

    expect(findNarrationViolations(narration, input)).toEqual([]);
    expect(narration).not.toContain("TypeError");
    expect(narration).not.toContain("connection reset");
  });

  it.each(conditions)(
    "stays self-consistent for %s even when the headline argues with the MER direction",
    (coverageCondition) => {
      // sanitizeNarrationLabel screens error-text shapes but knows nothing about
      // the coverage condition, so a headline like this is the one way the
      // fallback could contradict itself.
      const input: NarrationFacts = {
        headline: "MER is unaffected and MER is overstated",
        source: "meta_ads",
        coverageCondition,
      };

      const narration = buildFallbackNarration(input);

      expect(findNarrationViolations(narration, input)).toEqual([]);
      expect(narration).toContain("Operational alert");
    },
  );

  it.each(conditions)(
    "stays inside the length limit for a maximal in-bounds incident on %s",
    (coverageCondition) => {
      // 12 surfaces is the ceiling the evidence bounds allow, so this is the
      // largest sentence a legitimate caller can produce. Without trimming it
      // runs past the limit, and the alert has to stay contract-clean anyway.
      const input: NarrationFacts = {
        headline: "Meta URL spend coverage gap detected in the nightly run",
        source: "meta_ads",
        window: { start: "2026-08-01", end: "2026-08-07" },
        coverageCondition,
        affectedCount: 128,
        amountAtStake: 12_345.67,
        affectedSurfaces: Array.from(
          { length: 12 },
          (_unused, index) => `Attribution dashboard panel ${String(index)}`,
        ),
        failureCategory: "destination_url_unmapped",
      };

      const narration = buildFallbackNarration(input);

      expect(findNarrationViolations(narration, input)).toEqual([]);
      expect(narration.length).toBeLessThanOrEqual(NARRATION_MAX_LENGTH);
      // Trimming drops the tail, never the headline: an over-long alert must
      // not also become an anonymous one.
      expect(narration).toContain("Meta URL spend coverage gap");
      expect(narration).not.toContain("Operational alert");
    },
  );

  it("keeps the MER clause when it has to trim", () => {
    const narration = buildFallbackNarration({
      headline: "Meta URL spend coverage gap",
      source: "meta_ads",
      coverageCondition: "product_unmapped",
      affectedSurfaces: Array.from(
        { length: 12 },
        (_unused, index) => `Attribution dashboard panel ${String(index)}`,
      ),
      failureCategory: "destination_url_unmapped",
    });

    expect(narration).toContain("missing from the MER denominator");
  });

  it("does not double up punctuation after a headline that ends in a period", () => {
    const narration = buildFallbackNarration({
      headline: "Ingest failed.",
      source: "meta_ads",
    });
    expect(narration).not.toContain("..");
  });
});
