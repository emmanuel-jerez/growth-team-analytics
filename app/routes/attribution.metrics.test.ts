/**
 * The dashboard's spend-scope wording and the agent daily-summary endpoint's
 * `spendScope.label` describe the same denominator to two different audiences
 * who compare the resulting numbers. Both are derived from
 * `SPEND_RECONCILIATION_SCOPE`, and these assertions pin that derivation so a
 * widened scope cannot leave one surface saying "Meta/USA" over a wider
 * denominator while the other updates.
 */

import { describe, expect, it } from "vitest";

import {
  describeSpendScopePairs,
  SPEND_RECONCILIATION_SCOPE,
  SPEND_RECONCILIATION_SCOPE_LABEL,
  SPEND_RECONCILIATION_SCOPE_PAIRS_LABEL,
} from "~/lib/attribution/daily-spend-reconciliation";

import {
  META_USA_AD_SPEND_LABEL,
  META_USA_EFFICIENCY_LABEL,
  META_USA_SPEND_SCOPE_NOTICE,
} from "./attribution.metrics";

describe("dashboard spend-scope labels", () => {
  it("names exactly the pairs the reconciliation resolves", () => {
    expect(SPEND_RECONCILIATION_SCOPE_PAIRS_LABEL).toBe(
      describeSpendScopePairs(SPEND_RECONCILIATION_SCOPE),
    );
    for (const label of [
      META_USA_AD_SPEND_LABEL,
      META_USA_EFFICIENCY_LABEL,
      META_USA_SPEND_SCOPE_NOTICE,
    ]) {
      expect(label).toContain(SPEND_RECONCILIATION_SCOPE_PAIRS_LABEL);
    }
  });

  it("says the same thing as the agent-facing scope label", () => {
    // Only sentence casing may differ; the basis itself must be identical.
    expect(META_USA_AD_SPEND_LABEL.toLowerCase()).toBe(
      SPEND_RECONCILIATION_SCOPE_LABEL.toLowerCase(),
    );
  });

  it("keeps the wording the dashboard currently renders", () => {
    expect(META_USA_AD_SPEND_LABEL).toBe("Mapped Meta/USA ad spend");
    expect(META_USA_EFFICIENCY_LABEL).toBe(
      "Amazon revenue ÷ mapped Meta/USA spend",
    );
    expect(META_USA_SPEND_SCOPE_NOTICE).toContain(
      "not cross-channel MER until TikTok spend coverage is available",
    );
  });
});
