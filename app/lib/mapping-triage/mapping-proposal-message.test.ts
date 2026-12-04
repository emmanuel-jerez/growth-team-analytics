import { describe, expect, it } from "vitest";

import { AGENT_TOOLS_BASE_URL } from "../../../agent-definitions/delivery-config";
import {
  buildFallbackNarration,
  findNarrationViolations,
  NARRATION_MAX_LENGTH,
} from "../alert-delivery/narration-contract";
import { MAPPING_PROPOSAL_MAX_ROWS } from "./mapping-candidates.server";
import type { MappingProposalBatch } from "./mapping-triage.types";
import {
  buildCoverageReviewDeepLink,
  buildMappingProposalDetail,
  buildMappingProposalMessage,
  buildMappingProposalNarrationFacts,
  buildMappingProposalStaleObservation,
  buildMappingRecaptureObservation,
  MAPPING_PROPOSAL_APP_ORIGIN,
} from "./mapping-proposal-message";

/**
 * Slack truncates a `section` block at 3000 characters, which
 * `slack-delivery.server.ts` enforces on the way out. A proposal that lost its
 * last evidence link to truncation would be worse than one naming fewer URLs, so
 * the row cap and the message length are pinned to each other here.
 */
const SLACK_SECTION_TEXT_LIMIT = 3000;

const READ_WINDOW = { from: "2026-07-31", to: "2026-08-13" };

function firstRow(): MappingProposalBatch["rows"][number] {
  const row = batch().rows[0];
  if (row === undefined) throw new Error("fixture row missing");
  return row;
}

function batch(
  overrides: Partial<MappingProposalBatch> = {},
): MappingProposalBatch {
  return {
    rows: [
      {
        coverageRowKey: "https://amazon.beautyco.example/nc10-reset",
        normalizedDestinationUrl: "https://amazon.beautyco.example/nc10-reset",
        adSpend: 2_523.04,
        firstDate: "2026-08-01",
        lastDate: "2026-08-06",
        adCount: 83,
        isRestatable: true,
        outcome: {
          kind: "candidate",
          candidate: {
            channelSlug: "meta",
            countryCode: "USA",
            productSlug: "neck_cream",
            derivedFromUrl: "https://amazon.beautyco.example/nc10",
            adGroupCorroborated: true,
            confidence: "high",
          },
        },
      },
    ],
    window: { start: "2026-08-01", end: "2026-08-06" },
    readWindow: READ_WINDOW,
    totalSpend: 2_523.04,
    ...overrides,
  };
}

describe("buildCoverageReviewDeepLink", () => {
  it("links to the row's evidence page with the window it was read over", () => {
    const link = buildCoverageReviewDeepLink({
      coverageRowKey: "https://amazon.beautyco.example/nc10-reset",
      readWindow: READ_WINDOW,
    });

    const parsed = new URL(link);
    expect(parsed.origin).toBe(MAPPING_PROPOSAL_APP_ORIGIN);
    expect(parsed.pathname).toBe("/admin/url-mappings/coverage-review");
    expect(parsed.searchParams.get("coverageFrom")).toBe("2026-07-31");
    expect(parsed.searchParams.get("coverageTo")).toBe("2026-08-13");
    expect(parsed.searchParams.get("coverageRow")).toBe(
      "https://amazon.beautyco.example/nc10-reset",
    );
  });

  it("puts the row key first so a mangled ampersand cannot strip it", () => {
    // Slack takes `&` as `&amp;` in message text. It un-escapes on render, but a
    // client that did not would read every parameter after the first under a
    // mangled name — so the row key, the one the page cannot do without, leads.
    const link = buildCoverageReviewDeepLink({
      coverageRowKey: "https://amazon.beautyco.example/nc10-reset",
      readWindow: READ_WINDOW,
    });

    expect(new URL(link).search.startsWith("?coverageRow=")).toBe(true);
  });

  it("keeps using the same production origin the managed agents call", () => {
    // Two checked-in copies of one public hostname. Pinning them together is
    // what stops a domain change from leaving one of them behind.
    expect(MAPPING_PROPOSAL_APP_ORIGIN).toBe(AGENT_TOOLS_BASE_URL);
  });
});

describe("buildMappingProposalNarrationFacts", () => {
  it("carries the coverage condition, so the contract polices the MER direction", () => {
    const facts = buildMappingProposalNarrationFacts(batch());

    expect(facts.coverageCondition).toBe("product_unmapped");
    expect(facts.source).toBe("meta_ads");
    expect(facts.window).toEqual({ start: "2026-08-01", end: "2026-08-06" });
    expect(facts.affectedCount).toBe(1);
    expect(facts.amountAtStake).toBeCloseTo(2_523.04, 2);
    expect(facts.affectedSurfaces).toContain(
      "MER denominator (mapped Meta/USA spend)",
    );
    expect(facts.failureCategory).toBeUndefined();
  });

  it("produces a fallback sentence that says reported MER reads better than reality", () => {
    const facts = buildMappingProposalNarrationFacts(batch());
    const fallback = buildFallbackNarration(facts);

    expect(findNarrationViolations(fallback, facts)).toEqual([]);
    expect(fallback).toContain("missing from the MER denominator");
    expect(fallback.toLowerCase()).not.toContain("mer is unaffected");
  });

  it("rejects a narration that claims MER is unaffected", () => {
    const facts = buildMappingProposalNarrationFacts(batch());

    const violations = findNarrationViolations(
      "Some Meta spend has no product mapping, but MER is unaffected.",
      facts,
    );

    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain("overstated");
  });

  it("says in the headline when nothing could be drafted", () => {
    const facts = buildMappingProposalNarrationFacts(
      batch({
        rows: [
          {
            ...firstRow(),
            outcome: { kind: "abstained", reason: "no_mapped_url_prefix" },
          },
        ],
      }),
    );

    expect(facts.headline).toContain("no mapping could be drafted");
  });
});

describe("buildMappingProposalDetail", () => {
  it("names the spend, the drafted bucket, the evidence URL and the review link", () => {
    const detail = buildMappingProposalDetail(batch());

    expect(detail).toContain(
      "https://amazon.beautyco.example/nc10-reset — $2,523.04",
    );
    expect(detail).toContain("across 83 ads, 2026-08-01 to 2026-08-06");
    expect(detail).toContain(
      "Drafted mapping: meta / USA / neck_cream (high confidence)",
    );
    expect(detail).toContain(
      "the mapped URL https://amazon.beautyco.example/nc10 is a prefix of it",
    );
    expect(detail).toContain("restores both the MER denominator");
    expect(detail).toContain("Evidence: https://");
  });

  it("says approval stays a scope-gated human action", () => {
    expect(buildMappingProposalDetail(batch())).toContain(
      "Nothing here changes a mapping.",
    );
  });

  it("warns that a medium-confidence mapping leaves the URL product-mapped only", () => {
    const detail = buildMappingProposalDetail(
      batch({
        rows: [
          {
            ...firstRow(),
            outcome: {
              kind: "candidate",
              candidate: {
                channelSlug: "meta",
                countryCode: "USA",
                productSlug: "neck_cream",
                derivedFromUrl: "https://amazon.beautyco.example/nc10",
                adGroupCorroborated: false,
                confidence: "medium",
              },
            },
          },
        ],
      }),
    );

    expect(detail).toContain("(medium confidence)");
    expect(detail).toContain("leaves the URL product-mapped only");
  });

  it("refuses to promise a recapture for spend no run will restate", () => {
    // The one claim a proposal about aged-out spend must not make. Approving the
    // mapping covers the URL from here on; those dollars need a backfill.
    const detail = buildMappingProposalDetail(
      batch({ rows: [{ ...firstRow(), isRestatable: false }] }),
    );

    expect(detail).toContain(
      "Approving this covers the URL from here on, but not this spend. These dates now fall outside every scheduled ingest window, so recovering that spend needs a manual backfill",
    );
    expect(detail).not.toContain("restores both the MER denominator");
  });

  it("still says a backfill is needed when it could not draft a mapping", () => {
    const detail = buildMappingProposalDetail(
      batch({
        rows: [
          {
            ...firstRow(),
            isRestatable: false,
            outcome: { kind: "abstained", reason: "no_mapped_url_prefix" },
          },
        ],
      }),
    );

    // Joined as two sentences: the reason ends in a full stop, so the note has
    // to start one rather than continue it in lower case.
    expect(detail).toContain(
      "so the product cannot be derived from the URL. These dates now fall outside every scheduled ingest window, so recovering that spend needs a manual backfill",
    );
  });

  it("explains each kind of abstention rather than guessing a product", () => {
    const first = firstRow();

    const noPrefix = buildMappingProposalDetail(
      batch({
        rows: [
          {
            ...first,
            outcome: { kind: "abstained", reason: "no_mapped_url_prefix" },
          },
        ],
      }),
    );
    const conflicting = buildMappingProposalDetail(
      batch({
        rows: [
          {
            ...first,
            outcome: { kind: "abstained", reason: "conflicting_mapped_urls" },
          },
        ],
      }),
    );

    expect(noPrefix).toContain(
      "No mapping drafted: no already-mapped destination URL is a prefix",
    );
    expect(conflicting).toContain("they disagree about the product");
  });

  it("keeps a full-size message inside Slack's section limit", () => {
    const first = firstRow();
    // Longer than any destination URL the account actually runs, so the cap has
    // headroom rather than only just fitting.
    const longUrlBase = `https://amazon.beautyco.example/${"nc10-long-creative-variant".repeat(2)}`;
    const rows = Array.from(
      { length: MAPPING_PROPOSAL_MAX_ROWS },
      (_, index) => ({
        ...first,
        coverageRowKey: `${longUrlBase}-${String(index)}`,
        normalizedDestinationUrl: `${longUrlBase}-${String(index)}`,
        // The wordier of the two blocks: a row no run will restate carries the
        // backfill sentence as well as the drafted mapping.
        isRestatable: false,
      }),
    );

    const message = buildMappingProposalMessage({
      // The longest sentence the narration contract will let through.
      narration: "x".repeat(NARRATION_MAX_LENGTH),
      batch: batch({ rows }),
    });

    expect(rows).toHaveLength(MAPPING_PROPOSAL_MAX_ROWS);
    expect(message.length).toBeLessThanOrEqual(SLACK_SECTION_TEXT_LIMIT);
  });
});

describe("buildMappingRecaptureObservation", () => {
  it("claims a recapture only for the dates the run restated", () => {
    const observation = buildMappingRecaptureObservation({
      runWindow: { since: "2026-08-01", until: "2026-08-07" },
      assessment: {
        outcome: "recovered",
        restated: { start: "2026-08-01", end: "2026-08-06" },
      },
      mappedUrlCount: 1,
    });

    expect(observation).toContain("Recaptured:");
    expect(observation).toContain("2026-08-01 to 2026-08-06");
    expect(observation).toContain("now in the MER denominator");
  });

  it("never says recaptured when the run gave none of the dates back", () => {
    const observation = buildMappingRecaptureObservation({
      runWindow: { since: "2026-08-08", until: "2026-08-14" },
      assessment: {
        outcome: "backfill_required",
        restated: null,
        residual: { start: "2026-08-01", end: "2026-08-06" },
      },
      mappedUrlCount: 2,
    });

    expect(observation).toMatch(/^Mapping applied, spend not recaptured:/);
    expect(observation).not.toContain("Recaptured:");
    expect(observation).toContain("needs a manual backfill");
    expect(observation).toContain("2 proposed destination URLs");
  });

  it("names both the restated and the residual dates on a partial recapture", () => {
    const observation = buildMappingRecaptureObservation({
      runWindow: { since: "2026-08-04", until: "2026-08-10" },
      assessment: {
        outcome: "backfill_required",
        restated: { start: "2026-08-04", end: "2026-08-06" },
        residual: { start: "2026-08-01", end: "2026-08-03" },
      },
      mappedUrlCount: 1,
    });

    expect(observation).toMatch(/^Mapping applied, spend partly recaptured:/);
    expect(observation).toContain("2026-08-04 to 2026-08-06");
    expect(observation).toContain("2026-08-01 to 2026-08-03");
  });
});

describe("buildMappingProposalStaleObservation", () => {
  it("closes an unanswered proposal by saying what is still unmapped", () => {
    const observation = buildMappingProposalStaleObservation({
      unmappedUrlCount: 1,
      window: { start: "2026-08-01", end: "2026-08-01" },
    });

    expect(observation).toContain("Closing this proposal unanswered");
    expect(observation).toContain(
      "1 destination URL still has no product mapping",
    );
    expect(observation).toContain("2026-08-01");
    expect(observation).toContain("manual backfill");
    expect(observation).toContain("fresh proposal");
  });
});
