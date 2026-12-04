import { describe, expect, it } from "vitest";

import type {
  DestinationUrlMapping,
  MetaAdGroupUrlMapping,
} from "../db/db.types";
import type { MetaUrlCoverageReviewRow } from "../meta-url-coverage/meta-url-coverage.types";
import type { MappingProposalBatch } from "./mapping-triage.types";
import {
  buildMappingProposalReadWindow,
  draftMappingProposals,
  MAPPING_PROPOSAL_MAX_ROWS,
  MAPPING_PROPOSAL_SPEND_THRESHOLD_USD,
  partitionCoverageRowsByMapping,
} from "./mapping-candidates.server";

const READ_WINDOW = { from: "2026-07-31", to: "2026-08-13" };

function coverageRow(
  overrides: Partial<MetaUrlCoverageReviewRow> = {},
): MetaUrlCoverageReviewRow {
  const url =
    overrides.normalizedDestinationUrl ??
    "https://amazon.beautyco.example/nc10-reset";
  return {
    key: url,
    normalizedDestinationUrl: url,
    rawDestinationUrlSample: `${url}?utm_source=meta`,
    displayUrl: url,
    status: "unmapped",
    statusLabel: "Unmapped",
    reviewReasons: ["Destination URL has spend but no active product mapping."],
    // Inside the window a future cron pass will still restate, so a row is
    // recapturable by default and the cases about stopped spend say so.
    firstDate: "2026-08-08",
    lastDate: "2026-08-13",
    adSpend: 2_523.04,
    impressions: 100_000,
    clicks: 900,
    outboundClicks: null,
    landingPageViews: null,
    adCount: 83,
    adIds: ["ad-1"],
    campaignNames: ["BOF - NeckC - Amazon - USA - CBO - NECK PIXEL EVENT"],
    adSetNames: ["33 - Top ads - July 31st - Copy"],
    adNames: ["ATTS_C18987_NeckC_NC ADVT AMAZON_Video_WL - Copy"],
    matchedChannelSlugs: [],
    matchedCountryCodes: [],
    matchedProductSlugs: [],
    matchedCanonicalAdGroupKeys: [],
    exceptionCount: 0,
    adjustedExceptionCount: 0,
    excludedAdSpend: 0,
    exceptions: [],
    latestRunStartedAt: "2026-08-13T14:00:35.142Z",
    ...overrides,
  };
}

function productMapping(
  overrides: Partial<DestinationUrlMapping> = {},
): DestinationUrlMapping {
  return {
    id: "11111111-1111-1111-1111-111111111111",
    destinationUrl: "https://amazon.beautyco.example/nc10",
    channelSlug: "meta",
    countryCode: "USA",
    productSlug: "neck_cream",
    label: "NC-10 / 4 Neck Cream",
    notes: null,
    status: "active",
    version: 1,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    createdByClerkUserId: null,
    updatedByClerkUserId: null,
    createdByEmail: null,
    updatedByEmail: null,
    ...overrides,
  };
}

function adGroupMapping(
  overrides: Partial<MetaAdGroupUrlMapping> = {},
): MetaAdGroupUrlMapping {
  return {
    channelSlug: "meta",
    destinationUrl: "https://amazon.beautyco.example/nc10",
    effectiveFrom: "2026-01-01",
    campaignName: "NECKCREAM_META_USA_20260203",
    adGroupName: "BOF_ENGLISH_CSC",
    canonicalAdGroupKey: "NECKCREAM_META_USA_20260203|BOF_ENGLISH_CSC",
    productSlug: "neck_cream",
    countryCode: "USA",
    label: null,
    uniqueUrlId: null,
    ...overrides,
  };
}

/**
 * The `since` of a run window ending on the read window's last day: seven
 * marketplace-local days, as the cron ingest uses.
 */
const RESTATED_FROM = "2026-08-07";

function draft(input: {
  rows: readonly MetaUrlCoverageReviewRow[];
  mappings?: readonly DestinationUrlMapping[];
  adGroupMappings?: readonly MetaAdGroupUrlMapping[];
  excludedKeys?: ReadonlySet<string>;
  restatedFrom?: string;
  reportedThrough?: ReadonlyMap<string, string>;
}): MappingProposalBatch | null {
  return draftMappingProposals({
    coverageRows: input.rows,
    readWindow: READ_WINDOW,
    restatedFrom: input.restatedFrom ?? RESTATED_FROM,
    mappings: input.mappings ?? [productMapping()],
    adGroupMappings: input.adGroupMappings ?? [],
    ...(input.excludedKeys === undefined
      ? {}
      : { excludedKeys: input.excludedKeys }),
    ...(input.reportedThrough === undefined
      ? {}
      : { reportedThrough: input.reportedThrough }),
  });
}

describe("buildMappingProposalReadWindow", () => {
  it("reads the fourteen days ending on the last date the run restated", () => {
    expect(buildMappingProposalReadWindow("2026-08-13")).toEqual({
      from: "2026-07-31",
      to: "2026-08-13",
    });
  });
});

describe("draftMappingProposals", () => {
  it("drafts the mapping a longer already-mapped URL implies", () => {
    const batch = draft({ rows: [coverageRow()] });

    expect(batch).not.toBeNull();
    expect(batch?.rows).toHaveLength(1);
    expect(batch?.rows[0]?.outcome).toEqual({
      kind: "candidate",
      candidate: {
        channelSlug: "meta",
        countryCode: "USA",
        productSlug: "neck_cream",
        derivedFromUrl: "https://amazon.beautyco.example/nc10",
        adGroupCorroborated: false,
        confidence: "medium",
      },
    });
    expect(batch?.window).toEqual({ start: "2026-08-08", end: "2026-08-13" });
    expect(batch?.totalSpend).toBeCloseTo(2_523.04, 2);
    expect(batch?.readWindow).toEqual(READ_WINDOW);
  });

  it("raises confidence to high when an ad-group mapping corroborates the product", () => {
    const batch = draft({
      rows: [coverageRow()],
      adGroupMappings: [adGroupMapping()],
    });

    const outcome = batch?.rows[0]?.outcome;
    expect(outcome?.kind).toBe("candidate");
    if (outcome?.kind !== "candidate") throw new Error("expected a candidate");
    expect(outcome.candidate.adGroupCorroborated).toBe(true);
    expect(outcome.candidate.confidence).toBe("high");
  });

  it("does not corroborate from an ad-group mapping for a different product", () => {
    const batch = draft({
      rows: [coverageRow()],
      adGroupMappings: [adGroupMapping({ productSlug: "belly_cream" })],
    });

    const outcome = batch?.rows[0]?.outcome;
    if (outcome?.kind !== "candidate") throw new Error("expected a candidate");
    expect(outcome.candidate.adGroupCorroborated).toBe(false);
    expect(outcome.candidate.confidence).toBe("medium");
  });

  it("derives from the longest mapped prefix when several match", () => {
    const batch = draft({
      rows: [
        coverageRow({
          key: "https://amazon.beautyco.example/nc10-reset-v2",
          normalizedDestinationUrl: "https://amazon.beautyco.example/nc10-reset-v2",
        }),
      ],
      mappings: [
        productMapping(),
        productMapping({
          id: "22222222-2222-2222-2222-222222222222",
          destinationUrl: "https://amazon.beautyco.example/nc10-reset",
        }),
      ],
    });

    const outcome = batch?.rows[0]?.outcome;
    if (outcome?.kind !== "candidate") throw new Error("expected a candidate");
    expect(outcome.candidate.derivedFromUrl).toBe(
      "https://amazon.beautyco.example/nc10-reset",
    );
  });

  it("abstains when mapped prefixes disagree about the product", () => {
    const batch = draft({
      rows: [
        coverageRow({
          key: "https://amazon.beautyco.example/nc10-reset-v2",
          normalizedDestinationUrl: "https://amazon.beautyco.example/nc10-reset-v2",
        }),
      ],
      mappings: [
        productMapping(),
        productMapping({
          id: "33333333-3333-3333-3333-333333333333",
          destinationUrl: "https://amazon.beautyco.example/nc10-reset",
          productSlug: "belly_cream",
        }),
      ],
    });

    expect(batch?.rows[0]?.outcome).toEqual({
      kind: "abstained",
      reason: "conflicting_mapped_urls",
    });
  });

  it("abstains when no mapped URL is a prefix at all", () => {
    const batch = draft({
      rows: [
        coverageRow({
          key: "https://amazon.beautyco.example/brand-new-page",
          normalizedDestinationUrl: "https://amazon.beautyco.example/brand-new-page",
        }),
      ],
    });

    expect(batch?.rows[0]?.outcome).toEqual({
      kind: "abstained",
      reason: "no_mapped_url_prefix",
    });
  });

  it("refuses a prefix that ends mid-token, so nc10 never claims nc100", () => {
    const batch = draft({
      rows: [
        coverageRow({
          key: "https://amazon.beautyco.example/nc100",
          normalizedDestinationUrl: "https://amazon.beautyco.example/nc100",
        }),
      ],
    });

    expect(batch?.rows[0]?.outcome).toEqual({
      kind: "abstained",
      reason: "no_mapped_url_prefix",
    });
  });

  it("ignores a mapping with no path of its own rather than letting it claim the host", () => {
    const batch = draft({
      rows: [coverageRow()],
      mappings: [
        productMapping({ destinationUrl: "https://amazon.beautyco.example/" }),
      ],
    });

    expect(batch?.rows[0]?.outcome).toEqual({
      kind: "abstained",
      reason: "no_mapped_url_prefix",
    });
  });

  it("returns null when no row clears the spend threshold", () => {
    const batch = draft({
      rows: [
        coverageRow({
          adSpend: MAPPING_PROPOSAL_SPEND_THRESHOLD_USD - 0.01,
        }),
      ],
    });

    expect(batch).toBeNull();
  });

  it("keeps a row exactly on the threshold", () => {
    const batch = draft({
      rows: [coverageRow({ adSpend: MAPPING_PROPOSAL_SPEND_THRESHOLD_USD })],
    });

    expect(batch?.rows).toHaveLength(1);
  });

  it("ignores rows that are not product-unmapped", () => {
    const batch = draft({
      rows: [
        coverageRow({ status: "needs_review" }),
        coverageRow({ status: "product_mapped_only" }),
        coverageRow({ status: "mapped" }),
        coverageRow({ status: "intentionally_separate" }),
      ],
    });

    expect(batch).toBeNull();
  });

  it("ignores a row with no destination URL to map", () => {
    const batch = draft({
      rows: [
        coverageRow({
          key: "missing-url",
          normalizedDestinationUrl: null,
          rawDestinationUrlSample: null,
        }),
      ],
    });

    expect(batch).toBeNull();
  });

  it("ignores a historically unmapped URL that now has a mapping", () => {
    const batch = draft({
      rows: [coverageRow()],
      mappings: [
        productMapping(),
        productMapping({
          id: "44444444-4444-4444-4444-444444444444",
          destinationUrl: "https://amazon.beautyco.example/nc10-reset",
        }),
      ],
    });

    expect(batch).toBeNull();
  });

  it("ignores rows an unsettled proposal already named", () => {
    const batch = draft({
      rows: [coverageRow()],
      excludedKeys: new Set(["https://amazon.beautyco.example/nc10-reset"]),
    });

    expect(batch).toBeNull();
  });

  it("keeps the highest-spend rows when more are unmapped than one proposal may name", () => {
    const rows = Array.from(
      { length: MAPPING_PROPOSAL_MAX_ROWS + 2 },
      (_, index) => {
        const url = `https://amazon.beautyco.example/nc10-variant-${String(index)}`;
        return coverageRow({
          key: url,
          normalizedDestinationUrl: url,
          adSpend: 100 * (index + 1),
        });
      },
    );

    const batch = draft({ rows });

    const highestSpends = rows
      .map((row) => row.adSpend)
      .sort((left, right) => right - left)
      .slice(0, MAPPING_PROPOSAL_MAX_ROWS);
    expect(batch?.rows).toHaveLength(MAPPING_PROPOSAL_MAX_ROWS);
    expect(batch?.rows.map((row) => row.adSpend)).toEqual(highestSpends);
  });

  it("records the widest date range across the batch as the proposal window", () => {
    const batch = draft({
      rows: [
        coverageRow({
          key: "https://amazon.beautyco.example/nc10-a",
          normalizedDestinationUrl: "https://amazon.beautyco.example/nc10-a",
          firstDate: "2026-08-04",
          lastDate: "2026-08-09",
        }),
        coverageRow({
          key: "https://amazon.beautyco.example/nc10-b",
          normalizedDestinationUrl: "https://amazon.beautyco.example/nc10-b",
          firstDate: "2026-08-02",
          lastDate: "2026-08-07",
        }),
      ],
    });

    expect(batch?.window).toEqual({ start: "2026-08-02", end: "2026-08-09" });
  });

  it("proposes spend that has stopped, but marks it unrecoverable by mapping alone", () => {
    // Worth saying once: the money is missing from the MER denominator whether
    // or not a run will restate the dates. What changes is the claim the message
    // is then allowed to make about approving it.
    const batch = draft({
      rows: [coverageRow({ firstDate: "2026-08-01", lastDate: "2026-08-06" })],
    });

    expect(batch?.rows).toHaveLength(1);
    expect(batch?.rows[0]?.isRestatable).toBe(false);
  });

  it("marks a row a future run will restate as restatable", () => {
    const batch = draft({
      rows: [coverageRow({ firstDate: "2026-08-01", lastDate: "2026-08-08" })],
    });

    expect(batch?.rows[0]?.isRestatable).toBe(true);
  });

  it("does not promise a recapture for the last date only this run covered", () => {
    // The scheduled window slides a day per run, so a row ending exactly on this
    // run's first date is one every future run has already moved past — the
    // boundary `assessIncidentRecovery` calls `backfill_required`. Treating it as
    // restatable would make the proposal promise a recapture that the thread
    // follow-up then has to walk back.
    const batch = draft({
      rows: [coverageRow({ firstDate: "2026-08-01", lastDate: RESTATED_FROM })],
    });

    expect(batch?.rows[0]?.isRestatable).toBe(false);
  });

  it("does not propose a row an earlier proposal already reported through", () => {
    // The rule that makes this once rather than daily. A closed proposal stops
    // suppressing by being unsettled, so what it reported is what has to count.
    const row = coverageRow({
      firstDate: "2026-08-01",
      lastDate: "2026-08-06",
    });
    const batch = draft({
      rows: [row],
      reportedThrough: new Map([[row.key, "2026-08-06"]]),
    });

    expect(batch).toBeNull();
  });

  it("proposes again once a reported URL has spent on a newer date", () => {
    // Still bleeding, and these are dates nobody has been told about yet.
    const row = coverageRow({
      firstDate: "2026-08-01",
      lastDate: "2026-08-12",
    });
    const batch = draft({
      rows: [row],
      reportedThrough: new Map([[row.key, "2026-08-06"]]),
    });

    expect(batch?.rows).toHaveLength(1);
    expect(batch?.window.end).toBe("2026-08-12");
  });

  it("does not let one URL's report suppress another", () => {
    const reported = coverageRow({
      key: "https://amazon.beautyco.example/nc10-a",
      normalizedDestinationUrl: "https://amazon.beautyco.example/nc10-a",
    });
    const fresh = coverageRow({
      key: "https://amazon.beautyco.example/nc10-b",
      normalizedDestinationUrl: "https://amazon.beautyco.example/nc10-b",
    });

    const batch = draft({
      rows: [reported, fresh],
      reportedThrough: new Map([[reported.key, reported.lastDate]]),
    });

    expect(batch?.rows.map((row) => row.coverageRowKey)).toEqual([fresh.key]);
  });

  it("still counts spend from before the run window when deciding the threshold", () => {
    // The wider read is what notices a URL whose spend only crosses $100 once
    // more than a week of it is counted.
    const batch = draft({
      rows: [
        coverageRow({
          firstDate: "2026-07-31",
          lastDate: "2026-08-07",
          adSpend: MAPPING_PROPOSAL_SPEND_THRESHOLD_USD,
        }),
      ],
    });

    expect(batch?.rows).toHaveLength(1);
    expect(batch?.rows[0]?.adSpend).toBe(MAPPING_PROPOSAL_SPEND_THRESHOLD_USD);
  });
});

describe("partitionCoverageRowsByMapping", () => {
  it("splits the keys a mapping now covers from the ones still waiting", () => {
    const result = partitionCoverageRowsByMapping(
      [
        "https://amazon.beautyco.example/nc10-reset",
        "https://amazon.beautyco.example/eg41-new",
      ],
      [
        productMapping({
          destinationUrl: "https://amazon.beautyco.example/nc10-reset/",
        }),
      ],
    );

    expect(result.mapped).toEqual(["https://amazon.beautyco.example/nc10-reset"]);
    expect(result.unmapped).toEqual(["https://amazon.beautyco.example/eg41-new"]);
  });

  it("does not treat a prefix mapping as covering the key", () => {
    const result = partitionCoverageRowsByMapping(
      ["https://amazon.beautyco.example/nc10-reset"],
      [productMapping()],
    );

    expect(result.mapped).toEqual([]);
    expect(result.unmapped).toEqual(["https://amazon.beautyco.example/nc10-reset"]);
  });

  it("treats an unparseable key as still unmapped", () => {
    const result = partitionCoverageRowsByMapping(
      ["missing-url"],
      [productMapping()],
    );

    expect(result.unmapped).toEqual(["missing-url"]);
  });
});
