import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";

import type { NarrationFacts } from "../alert-delivery/narration-contract";
import type {
  DestinationUrlMapping,
  MetaAdGroupUrlMapping,
} from "../db/db.types";
import type { NarrationResult } from "../alert-delivery/narration.server";
import type { OperationalAlertDelivery } from "../alert-delivery/slack-delivery.server";
import type {
  MetaUrlCoverageReview,
  MetaUrlCoverageReviewRow,
} from "../meta-url-coverage/meta-url-coverage.types";
import { META_URL_COVERAGE_STATUS_OPTIONS } from "../meta-url-coverage/coverage-review";
import type {
  OpenOperationalIncident,
  OperationalIncidentsDao,
} from "../operational-incidents/operational-incidents.types";
import { runMappingTriage } from "./mapping-triage.server";
import type { MappingTriageDependencies } from "./mapping-triage.server";

const CHANNEL_ID = "C0EXAMPLE05";
const UNMAPPED_URL = "https://amazon.beautyco.example/nc10-reset";
const RUN_WINDOW = { since: "2026-08-07", until: "2026-08-13" };

type MockedDao = {
  [K in keyof OperationalIncidentsDao]: Mock<OperationalIncidentsDao[K]>;
};

interface Harness {
  dao: MockedDao;
  delivery: OperationalAlertDelivery;
  postAlert: Mock<OperationalAlertDelivery["postAlert"]>;
  narrate: Mock<(facts: NarrationFacts) => Promise<NarrationResult>>;
  logger: {
    warn: Mock<(message: string) => void>;
    error: Mock<(message: string) => void>;
  };
}

function coverageRow(
  overrides: Partial<MetaUrlCoverageReviewRow> = {},
): MetaUrlCoverageReviewRow {
  const url = overrides.normalizedDestinationUrl ?? UNMAPPED_URL;
  return {
    key: url,
    normalizedDestinationUrl: url,
    rawDestinationUrlSample: url,
    displayUrl: url,
    status: "unmapped",
    statusLabel: "Unmapped",
    reviewReasons: [],
    firstDate: "2026-08-08",
    lastDate: "2026-08-12",
    adSpend: 2_523.04,
    impressions: 1_000,
    clicks: 10,
    outboundClicks: null,
    landingPageViews: null,
    adCount: 12,
    adIds: [],
    campaignNames: [],
    adSetNames: [],
    adNames: [],
    matchedChannelSlugs: [],
    matchedCountryCodes: [],
    matchedProductSlugs: [],
    matchedCanonicalAdGroupKeys: [],
    exceptionCount: 0,
    adjustedExceptionCount: 0,
    excludedAdSpend: 0,
    exceptions: [],
    latestRunStartedAt: "2026-08-13T14:00:00.000Z",
    ...overrides,
  };
}

function coverageReview(
  rows: readonly MetaUrlCoverageReviewRow[],
  overrides: Partial<MetaUrlCoverageReview> = {},
): MetaUrlCoverageReview {
  return {
    filters: {
      from: "2026-07-31",
      to: "2026-08-13",
      status: "all",
      search: "",
    },
    rows: [...rows],
    totals: {
      urlCount: rows.length,
      adSpend: 0,
      impressions: 0,
      clicks: 0,
      outboundClicks: null,
      landingPageViews: null,
      mappedCount: 0,
      intentionallySeparateCount: 0,
      productMappedOnlyCount: 0,
      unmappedCount: rows.length,
      needsReviewCount: 0,
      exceptionCount: 0,
      adjustedExceptionCount: 0,
      excludedAdSpend: 0,
    },
    coverageAlert: { status: "clear", warnings: [], totalWarningCount: 0 },
    hasDiagnostics: true,
    isTruncated: false,
    isDiagnosticLimitReached: false,
    isRowLimitReached: false,
    displayedRowLimit: 200,
    latestRunStartedAt: "2026-08-13T14:00:00.000Z",
    statusOptions: META_URL_COVERAGE_STATUS_OPTIONS,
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

function pendingProposal(
  overrides: Partial<OpenOperationalIncident> = {},
): OpenOperationalIncident {
  return {
    id: "99999999-9999-9999-9999-999999999999",
    kind: "mapping_proposal",
    source: "meta_ads",
    window: { start: "2026-08-08", end: "2026-08-12" },
    classification: "meta_url_spend_product_unmapped",
    slackChannelId: CHANNEL_ID,
    slackThreadTs: "1723550000.000100",
    evidence: { coverageRowKeys: [UNMAPPED_URL] },
    createdAt: new Date("2026-08-12T14:00:00.000Z"),
    ...overrides,
  };
}

function makeHarness(): Harness {
  const postAlert: Harness["postAlert"] = vi.fn(async () => ({
    channelId: CHANNEL_ID,
    ts: "1723550000.000200",
  }));
  const narrate: Harness["narrate"] = vi.fn(async () => ({
    narration: "Unmapped Meta spend needs a mapping.",
    origin: "model" as const,
  }));
  const dao: MockedDao = {
    openIncident: vi.fn(async () => ({
      id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
    })),
    attachSlackThread: vi.fn(async (): Promise<void> => {}),
    listOpenIncidents: vi.fn(
      async (): Promise<readonly OpenOperationalIncident[]> => [],
    ),
    listUnsettledIncidents: vi.fn(
      async (): Promise<readonly OpenOperationalIncident[]> => [],
    ),
    listIncidentsInAnyStatus: vi.fn(
      async (): Promise<readonly OpenOperationalIncident[]> => [],
    ),
    updateStatus: vi.fn(async () => ({ updated: true })),
  };
  return {
    dao,
    delivery: { channelId: CHANNEL_ID, postAlert },
    postAlert,
    narrate,
    logger: { warn: vi.fn(), error: vi.fn() },
  };
}

function overridesFor(
  harness: Harness,
  input: {
    rows?: readonly MetaUrlCoverageReviewRow[];
    review?: MetaUrlCoverageReview;
    mappings?: readonly DestinationUrlMapping[];
    adGroupMappings?: readonly MetaAdGroupUrlMapping[];
    delivery?: OperationalAlertDelivery | null;
  } = {},
): Partial<MappingTriageDependencies> & {
  loadCoverageReview: Mock<MappingTriageDependencies["loadCoverageReview"]>;
} {
  return {
    dao: harness.dao,
    delivery: input.delivery === undefined ? harness.delivery : input.delivery,
    narrate: harness.narrate,
    loadCoverageReview: vi.fn(
      async () => input.review ?? coverageReview(input.rows ?? []),
    ),
    loadMappings: vi.fn(async () => ({
      mappings: [...(input.mappings ?? [productMapping()])],
      adGroupMappings: [...(input.adGroupMappings ?? [])],
    })),
    logger: harness.logger,
  };
}

describe("runMappingTriage", () => {
  let harness: Harness;

  beforeEach(() => {
    harness = makeHarness();
  });

  it("posts nothing and writes nothing when no unmapped spend clears the threshold", async () => {
    await runMappingTriage(
      { runWindow: RUN_WINDOW },
      overridesFor(harness, { rows: [coverageRow({ adSpend: 12.5 })] }),
    );

    expect(harness.dao.openIncident).not.toHaveBeenCalled();
    expect(harness.postAlert).not.toHaveBeenCalled();
    expect(harness.narrate).not.toHaveBeenCalled();
  });

  it("opens a proposal, posts it, records its thread, then marks it pending", async () => {
    await runMappingTriage(
      {
        runWindow: RUN_WINDOW,
        ingestRunId: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
      },
      overridesFor(harness, { rows: [coverageRow()] }),
    );

    expect(harness.dao.openIncident).toHaveBeenCalledTimes(1);
    expect(harness.dao.openIncident).toHaveBeenCalledWith({
      kind: "mapping_proposal",
      source: "meta_ads",
      window: { start: "2026-08-08", end: "2026-08-12" },
      classification: "meta_url_spend_product_unmapped",
      evidence: {
        affectedCount: 1,
        amountAtStake: 2_523.04,
        affectedSurfaces: [
          "MER denominator (mapped Meta/USA spend)",
          "Attribution dashboard spend",
          "Coverage review",
        ],
        coverageRowKeys: [UNMAPPED_URL],
        ingestRunId: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
      },
    });

    const posted = harness.postAlert.mock.calls[0]?.[0];
    expect(posted?.threadTs).toBeUndefined();
    expect(posted?.text).toContain("Unmapped Meta spend needs a mapping.");
    expect(posted?.text).toContain("Drafted mapping: meta / USA / neck_cream");
    expect(harness.dao.attachSlackThread).toHaveBeenCalledWith({
      incidentId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
      channelId: CHANNEL_ID,
      threadTs: "1723550000.000200",
    });
    expect(harness.dao.updateStatus).toHaveBeenCalledWith({
      incidentId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
      status: "proposal_pending",
    });
  });

  it("records the proposal but leaves it open when Slack delivery is unconfigured", async () => {
    await runMappingTriage(
      { runWindow: RUN_WINDOW },
      overridesFor(harness, { rows: [coverageRow()], delivery: null }),
    );

    expect(harness.dao.openIncident).toHaveBeenCalledTimes(1);
    expect(harness.dao.updateStatus).not.toHaveBeenCalled();
    expect(harness.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining("Slack delivery is not configured"),
    );
  });

  it("does not propose a URL an unsettled proposal already named", async () => {
    harness.dao.listUnsettledIncidents.mockResolvedValueOnce([
      pendingProposal(),
    ]);

    await runMappingTriage(
      { runWindow: RUN_WINDOW },
      overridesFor(harness, { rows: [coverageRow()] }),
    );

    expect(harness.dao.openIncident).not.toHaveBeenCalled();
    expect(harness.postAlert).not.toHaveBeenCalled();
    expect(harness.dao.updateStatus).not.toHaveBeenCalled();
  });

  it("still proposes a different URL while an earlier proposal waits", async () => {
    harness.dao.listUnsettledIncidents.mockResolvedValueOnce([
      pendingProposal(),
    ]);
    const other = "https://amazon.beautyco.example/nc10-summer";

    await runMappingTriage(
      { runWindow: RUN_WINDOW },
      overridesFor(harness, {
        rows: [
          coverageRow(),
          coverageRow({ key: other, normalizedDestinationUrl: other }),
        ],
      }),
    );

    expect(harness.dao.openIncident).toHaveBeenCalledTimes(1);
    const evidence = harness.dao.openIncident.mock.calls[0]?.[0]?.evidence;
    expect(evidence?.coverageRowKeys).toEqual([other]);
  });

  it("settles a proposal as applied and replies in its thread once the mapping exists", async () => {
    harness.dao.listUnsettledIncidents.mockResolvedValueOnce([
      pendingProposal(),
    ]);

    await runMappingTriage(
      { runWindow: RUN_WINDOW },
      overridesFor(harness, {
        rows: [],
        mappings: [
          productMapping(),
          productMapping({
            id: "22222222-2222-2222-2222-222222222222",
            destinationUrl: UNMAPPED_URL,
          }),
        ],
      }),
    );

    expect(harness.dao.updateStatus).toHaveBeenCalledWith({
      incidentId: pendingProposal().id,
      status: "applied",
    });
    const reply = harness.postAlert.mock.calls[0]?.[0];
    expect(reply?.threadTs).toBe("1723550000.000100");
    expect(reply?.text).toContain("Recaptured:");
    expect(reply?.text).toContain("2026-08-08 to 2026-08-12");
  });

  it("settles the status before posting, so a refused transition posts nothing", async () => {
    harness.dao.listUnsettledIncidents.mockResolvedValueOnce([
      pendingProposal(),
    ]);
    harness.dao.updateStatus.mockResolvedValueOnce({ updated: false });

    await runMappingTriage(
      { runWindow: RUN_WINDOW },
      overridesFor(harness, {
        rows: [],
        mappings: [
          productMapping(),
          productMapping({
            id: "22222222-2222-2222-2222-222222222222",
            destinationUrl: UNMAPPED_URL,
          }),
        ],
      }),
    );

    expect(harness.postAlert).not.toHaveBeenCalled();
  });

  it("waits rather than claiming a recapture the run has not reached yet", async () => {
    harness.dao.listUnsettledIncidents.mockResolvedValueOnce([
      pendingProposal({ window: { start: "2026-08-08", end: "2026-08-20" } }),
    ]);

    await runMappingTriage(
      { runWindow: RUN_WINDOW },
      overridesFor(harness, {
        rows: [],
        mappings: [
          productMapping(),
          productMapping({
            id: "22222222-2222-2222-2222-222222222222",
            destinationUrl: UNMAPPED_URL,
          }),
        ],
      }),
    );

    expect(harness.dao.updateStatus).not.toHaveBeenCalled();
    expect(harness.postAlert).not.toHaveBeenCalled();
  });

  it("says a mapped proposal's oldest dates need a manual backfill", async () => {
    harness.dao.listUnsettledIncidents.mockResolvedValueOnce([
      pendingProposal({ window: { start: "2026-07-20", end: "2026-07-26" } }),
    ]);

    await runMappingTriage(
      { runWindow: RUN_WINDOW },
      overridesFor(harness, {
        rows: [],
        mappings: [
          productMapping(),
          productMapping({
            id: "22222222-2222-2222-2222-222222222222",
            destinationUrl: UNMAPPED_URL,
          }),
        ],
      }),
    );

    expect(harness.dao.updateStatus).toHaveBeenCalledWith({
      incidentId: pendingProposal().id,
      status: "applied",
    });
    const reply = harness.postAlert.mock.calls[0]?.[0];
    expect(reply?.text).toContain("spend not recaptured");
    expect(reply?.text).toContain("manual backfill");
  });

  it("closes an unanswered proposal once its dates leave every scheduled window", async () => {
    harness.dao.listUnsettledIncidents.mockResolvedValueOnce([
      pendingProposal({
        window: { start: "2026-07-20", end: "2026-07-26" },
        // Raised while those dates were current, so it has had its week.
        createdAt: new Date("2026-07-26T14:00:00.000Z"),
      }),
    ]);

    await runMappingTriage(
      { runWindow: RUN_WINDOW },
      overridesFor(harness, { rows: [coverageRow()] }),
    );

    expect(harness.dao.updateStatus).toHaveBeenCalledWith({
      incidentId: pendingProposal().id,
      status: "dismissed",
    });
    const reply = harness.postAlert.mock.calls[0]?.[0];
    expect(reply?.threadTs).toBe("1723550000.000100");
    expect(reply?.text).toContain("Closing this proposal unanswered");
    // The URL has spent again inside this run's window, so the closure's own
    // promise applies: a fresh proposal follows for the dates still in range.
    expect(harness.dao.openIncident).toHaveBeenCalledTimes(1);
  });

  it("does not re-raise a proposal it just closed", async () => {
    // The read window is twice the run window, so a row whose spend stopped a
    // week ago is still read long after the proposal about it has aged out.
    // Closing frees the URL, so what the closed proposal already reported is
    // what has to keep it quiet — otherwise this run posts a closure and its
    // replacement together, and the next six runs do it again.
    const closing = pendingProposal({
      window: { start: "2026-08-01", end: "2026-08-06" },
      createdAt: new Date("2026-08-06T14:00:00.000Z"),
    });
    harness.dao.listUnsettledIncidents.mockResolvedValueOnce([closing]);
    harness.dao.listIncidentsInAnyStatus.mockResolvedValueOnce([closing]);

    await runMappingTriage(
      { runWindow: RUN_WINDOW },
      overridesFor(harness, {
        rows: [
          coverageRow({ firstDate: "2026-08-01", lastDate: "2026-08-06" }),
        ],
      }),
    );

    expect(harness.dao.updateStatus).toHaveBeenCalledWith({
      incidentId: closing.id,
      status: "dismissed",
    });
    expect(harness.dao.openIncident).not.toHaveBeenCalled();
    expect(harness.postAlert).toHaveBeenCalledTimes(1);
    expect(harness.postAlert.mock.calls[0]?.[0].text).toContain(
      "Closing this proposal unanswered",
    );
  });

  it("stays quiet about a URL a settled proposal already reported", async () => {
    // Nothing is pending, so only the ledger's memory of what was reported can
    // stop this. Said once means once, not once per status.
    harness.dao.listIncidentsInAnyStatus.mockResolvedValueOnce([
      pendingProposal({ window: { start: "2026-08-01", end: "2026-08-06" } }),
    ]);

    await runMappingTriage(
      { runWindow: RUN_WINDOW },
      overridesFor(harness, {
        rows: [
          coverageRow({ firstDate: "2026-08-01", lastDate: "2026-08-06" }),
        ],
      }),
    );

    expect(harness.dao.openIncident).not.toHaveBeenCalled();
    expect(harness.postAlert).not.toHaveBeenCalled();
  });

  it("says it again if the first proposal never reached Slack", async () => {
    // A ledger row with no thread told nobody anything. Letting it count as said
    // would mean the row written to preserve history is the thing that silences
    // the first real announcement — permanently, once it closes.
    harness.dao.listIncidentsInAnyStatus.mockResolvedValueOnce([
      pendingProposal({
        window: { start: "2026-08-01", end: "2026-08-06" },
        slackChannelId: null,
        slackThreadTs: null,
      }),
    ]);

    await runMappingTriage(
      { runWindow: RUN_WINDOW },
      overridesFor(harness, {
        rows: [
          coverageRow({ firstDate: "2026-08-01", lastDate: "2026-08-06" }),
        ],
      }),
    );

    expect(harness.dao.openIncident).toHaveBeenCalledTimes(1);
    expect(harness.postAlert).toHaveBeenCalledTimes(1);
  });

  it("proposes spend that has stopped, saying it needs a manual backfill", async () => {
    await runMappingTriage(
      { runWindow: RUN_WINDOW },
      overridesFor(harness, {
        rows: [
          coverageRow({ firstDate: "2026-08-01", lastDate: "2026-08-06" }),
        ],
      }),
    );

    expect(harness.dao.openIncident).toHaveBeenCalledTimes(1);
    const posted = harness.postAlert.mock.calls[0]?.[0];
    expect(posted?.text).toContain("manual backfill");
    // The claim it must not make: this mapping cannot bring these dates back.
    expect(posted?.text).not.toContain("restores both the MER denominator");
  });

  it("dates a proposal's own posting in marketplace-local terms", async () => {
    // 02:00 UTC is the previous evening in Pacific, which is the date space
    // `runWindow.since` is in, so read as UTC this proposal looks a day younger
    // than it is and survives a run that should have closed it. The scheduled
    // 14:00 UTC hour is the same date in both spaces — the neighbouring closing
    // tests use it — so this is a manually triggered run, which the route
    // supports.
    harness.dao.listUnsettledIncidents.mockResolvedValueOnce([
      pendingProposal({
        window: { start: "2026-08-01", end: "2026-08-01" },
        createdAt: new Date("2026-08-08T02:00:00.000Z"),
      }),
    ]);

    await runMappingTriage(
      { runWindow: { since: "2026-08-08", until: "2026-08-14" } },
      overridesFor(harness, { rows: [] }),
    );

    expect(harness.dao.updateStatus).toHaveBeenCalledWith({
      incidentId: pendingProposal().id,
      status: "dismissed",
    });
  });

  it("gives a proposal about stopped spend its own week before closing it", async () => {
    // Raised today about dates that had already aged out. Ageing out cannot also
    // be the reason to close it, or it would be closed tomorrow.
    const raisedToday = pendingProposal({
      window: { start: "2026-08-01", end: "2026-08-06" },
      createdAt: new Date("2026-08-13T14:00:00.000Z"),
    });
    harness.dao.listUnsettledIncidents.mockResolvedValueOnce([raisedToday]);
    harness.dao.listIncidentsInAnyStatus.mockResolvedValueOnce([raisedToday]);

    await runMappingTriage(
      { runWindow: RUN_WINDOW },
      overridesFor(harness, {
        rows: [
          coverageRow({ firstDate: "2026-08-01", lastDate: "2026-08-06" }),
        ],
      }),
    );

    expect(harness.dao.updateStatus).not.toHaveBeenCalled();
    expect(harness.postAlert).not.toHaveBeenCalled();
  });

  it("asks the ledger only about proposals naming dates it read", async () => {
    await runMappingTriage(
      { runWindow: RUN_WINDOW },
      overridesFor(harness, { rows: [] }),
    );

    expect(harness.dao.listIncidentsInAnyStatus).toHaveBeenCalledWith({
      source: "meta_ads",
      kind: "mapping_proposal",
      windowEndFrom: "2026-07-31",
    });
  });

  it("does not reply into a thread that belongs to another channel", async () => {
    harness.dao.listUnsettledIncidents.mockResolvedValueOnce([
      pendingProposal({ slackChannelId: "C0OTHERCHANNEL" }),
    ]);

    await runMappingTriage(
      { runWindow: RUN_WINDOW },
      overridesFor(harness, {
        rows: [],
        mappings: [
          productMapping(),
          productMapping({
            id: "22222222-2222-2222-2222-222222222222",
            destinationUrl: UNMAPPED_URL,
          }),
        ],
      }),
    );

    expect(harness.postAlert).not.toHaveBeenCalled();
    expect(harness.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining("unreachable"),
    );
  });

  it("warns about a truncated read even when it drafts nothing", async () => {
    // The case that most needs saying. The read's caps drop rows in
    // destination-URL order, not by spend, so a truncated read can hide the only
    // bleeding URL — and the resulting silence would otherwise be
    // indistinguishable from a healthy day.
    await runMappingTriage(
      { runWindow: RUN_WINDOW },
      overridesFor(harness, {
        review: coverageReview([], {
          isTruncated: true,
          isDiagnosticLimitReached: true,
        }),
      }),
    );

    expect(harness.dao.openIncident).not.toHaveBeenCalled();
    expect(harness.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining("may be missing"),
    );
  });

  it("opens one ledger row a week, not one a day, when delivery is unconfigured", async () => {
    // The accepted cost of not letting an undelivered proposal count as said.
    // While the thread-less row is still open it suppresses a duplicate the
    // ordinary way, so the re-raise happens when it closes rather than tomorrow.
    const undelivered = pendingProposal({
      slackChannelId: null,
      slackThreadTs: null,
      window: { start: "2026-08-08", end: "2026-08-12" },
      createdAt: new Date("2026-08-12T14:00:00.000Z"),
    });
    harness.dao.listUnsettledIncidents.mockResolvedValueOnce([undelivered]);
    harness.dao.listIncidentsInAnyStatus.mockResolvedValueOnce([undelivered]);

    await runMappingTriage(
      { runWindow: RUN_WINDOW },
      overridesFor(harness, { rows: [coverageRow()], delivery: null }),
    );

    expect(harness.dao.openIncident).not.toHaveBeenCalled();
    expect(harness.dao.updateStatus).not.toHaveBeenCalled();
  });

  it("logs when the coverage read was truncated but still proposes", async () => {
    await runMappingTriage(
      { runWindow: RUN_WINDOW },
      overridesFor(harness, {
        review: coverageReview([coverageRow()], {
          isTruncated: true,
          isRowLimitReached: true,
        }),
      }),
    );

    expect(harness.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining("truncated"),
    );
    expect(harness.dao.openIncident).toHaveBeenCalledTimes(1);
  });

  it("never lets its own failure escape into the ingest's success path", async () => {
    const overrides = overridesFor(harness, { rows: [coverageRow()] });
    overrides.loadCoverageReview = vi.fn(async () => {
      throw new TypeError("coverage read exploded");
    });

    await expect(
      runMappingTriage({ runWindow: RUN_WINDOW }, overrides),
    ).resolves.toBeUndefined();
    expect(harness.logger.error).toHaveBeenCalledWith(
      expect.stringContaining("TypeError"),
    );
  });

  it("reads coverage over the fourteen days ending on the run's last date", async () => {
    const overrides = overridesFor(harness, { rows: [] });

    await runMappingTriage({ runWindow: RUN_WINDOW }, overrides);

    expect(overrides.loadCoverageReview).toHaveBeenCalledWith({
      from: "2026-07-31",
      to: "2026-08-13",
      status: "all",
      search: "",
    });
  });
});
