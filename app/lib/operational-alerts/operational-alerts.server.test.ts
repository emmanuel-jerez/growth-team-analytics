import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";

import type { NarrationFacts } from "~/lib/alert-delivery/narration-contract";
import type {
  OperationalAlertDelivery,
  PostOperationalAlertInput,
} from "~/lib/alert-delivery/slack-delivery.server";
import type {
  AttachSlackThreadInput,
  ListOpenOperationalIncidentsInput,
  ListOperationalIncidentsInAnyStatusInput,
  ListUnsettledOperationalIncidentsInput,
  OpenOperationalIncident,
  OpenOperationalIncidentInput,
  OperationalIncidentsDao,
  UpdateOperationalIncidentStatusInput,
} from "~/lib/operational-incidents/operational-incidents.types";
import {
  META_TOKEN_INCIDENT_SOURCE,
  META_TOKEN_RECOVERY_OBSERVATION,
} from "./alert-classification";
import {
  observeIngestRecovery,
  observeMetaTokenRecovery,
  reportIngestFailure,
  reportMetaTokenFailure,
} from "./operational-alerts.server";
import type { OperationalAlertDependencies } from "./operational-alerts.server";

const CHANNEL_ID = "C0EXAMPLE05";
const RUN_ID = "3f2504e0-4f89-11d3-9a0c-0305e82c3301";

/** An ingest error as the cron routes see it: wrapper, run id, and a cause. */
function ingestError(): Error {
  const cause = new Error("401 Unauthorized: token EAAG-secret-value rejected");
  cause.name = "AmazonLwaTokenError";
  return Object.assign(new Error(`Amazon ingest run ${RUN_ID} failed`), {
    name: "AmazonIngestError",
    ingestRunId: RUN_ID,
    cause,
  });
}

function openIncidentRow(
  overrides: Partial<OpenOperationalIncident> = {},
): OpenOperationalIncident {
  return {
    id: "incident-1",
    kind: "ingest_failure",
    source: "amazon_spapi",
    window: { start: "2026-08-11", end: "2026-08-11" },
    classification: "amazon_spapi_ingest_failed",
    slackChannelId: CHANNEL_ID,
    slackThreadTs: "1754000000.000100",
    evidence: {},
    createdAt: new Date("2026-08-12T00:05:00Z"),
    ...overrides,
  };
}

type MockedDao = {
  [K in keyof OperationalIncidentsDao]: Mock<OperationalIncidentsDao[K]>;
};

interface AlertHarness {
  dao: MockedDao;
  postAlert: Mock<OperationalAlertDelivery["postAlert"]>;
  narrate: Mock<(facts: NarrationFacts) => Promise<{ narration: string }>>;
  logger: {
    warn: Mock<(message: string) => void>;
    error: Mock<(message: string) => void>;
  };
  deps: Partial<OperationalAlertDependencies>;
}

function createHarness(): AlertHarness {
  const dao: MockedDao = {
    openIncident: vi.fn(async (_input: OpenOperationalIncidentInput) => ({
      id: "incident-1",
    })),
    attachSlackThread: vi.fn(
      async (_input: AttachSlackThreadInput): Promise<void> => {},
    ),
    listOpenIncidents: vi.fn(
      async (
        _input: ListOpenOperationalIncidentsInput,
      ): Promise<readonly OpenOperationalIncident[]> => [],
    ),
    // Both present for the interface, unused here on purpose: an ingest or token
    // incident is only ever `open`, and reading a wider set would let a mapping
    // proposal on the same source look like an unrecovered failure.
    listUnsettledIncidents: vi.fn(
      async (
        _input: ListUnsettledOperationalIncidentsInput,
      ): Promise<readonly OpenOperationalIncident[]> => [],
    ),
    listIncidentsInAnyStatus: vi.fn(
      async (
        _input: ListOperationalIncidentsInAnyStatusInput,
      ): Promise<readonly OpenOperationalIncident[]> => [],
    ),
    updateStatus: vi.fn(
      async (_input: UpdateOperationalIncidentStatusInput) => ({
        updated: true,
      }),
    ),
  };
  const postAlert = vi.fn(async (_input: PostOperationalAlertInput) => ({
    channelId: CHANNEL_ID,
    ts: "1754000000.000100",
  }));
  const narrate = vi.fn(async (_facts: NarrationFacts) => ({
    narration: "Amazon revenue ingest failed for 2026-08-11.",
    origin: "model" as const,
  }));
  const logger = { warn: vi.fn(), error: vi.fn() };

  const deps: Partial<OperationalAlertDependencies> = {
    dao,
    delivery: { channelId: CHANNEL_ID, postAlert },
    narrate,
    getIngestRunWindow: vi.fn(async () => ({
      since: "2026-08-05",
      until: "2026-08-11",
    })),
    getLatestCoveredIngestDate: vi.fn(async () => "2026-08-10"),
    logger,
  };

  return { dao, postAlert, narrate, logger, deps };
}

describe("reportIngestFailure", () => {
  let harness: ReturnType<typeof createHarness>;

  beforeEach(() => {
    harness = createHarness();
  });

  it("opens an incident for the dates the failure actually cost", async () => {
    await reportIngestFailure(
      { source: "amazon_spapi", error: ingestError() },
      harness.deps,
    );

    expect(harness.dao.openIncident).toHaveBeenCalledWith({
      kind: "ingest_failure",
      source: "amazon_spapi",
      window: { start: "2026-08-11", end: "2026-08-11" },
      classification: "amazon_spapi_ingest_failed",
      evidence: {
        failureCategory: "upstream_auth_rejected",
        affectedSurfaces: [
          "Amazon Revenue Dashboard",
          "MER numerator (total Amazon revenue)",
          "Unit Demand Dashboard",
        ],
        ingestRunId: RUN_ID,
      },
    });
  });

  it("posts the narrated sentence and stores the thread it landed in", async () => {
    await reportIngestFailure(
      { source: "amazon_spapi", error: ingestError() },
      harness.deps,
    );

    expect(harness.postAlert).toHaveBeenCalledWith({
      text: "Amazon revenue ingest failed for 2026-08-11.",
    });
    expect(harness.dao.attachSlackThread).toHaveBeenCalledWith({
      incidentId: "incident-1",
      channelId: CHANNEL_ID,
      threadTs: "1754000000.000100",
    });
  });

  it("never lets upstream error text reach the narrator or Slack", async () => {
    await reportIngestFailure(
      { source: "amazon_spapi", error: ingestError() },
      harness.deps,
    );

    const seen = JSON.stringify([
      harness.narrate.mock.calls,
      harness.dao.openIncident.mock.calls,
    ]);
    expect(seen).not.toContain("EAAG-secret-value");
    expect(seen).not.toContain("401 Unauthorized");
  });

  it("replies in the open incident's thread instead of raising a second one", async () => {
    harness.dao.listOpenIncidents.mockResolvedValue([openIncidentRow()]);

    await reportIngestFailure(
      { source: "amazon_spapi", error: ingestError() },
      harness.deps,
    );

    expect(harness.dao.openIncident).not.toHaveBeenCalled();
    expect(harness.postAlert).toHaveBeenCalledTimes(1);
    const [call] = harness.postAlert.mock.calls;
    expect(call?.[0].threadTs).toBe("1754000000.000100");
    expect(call?.[0].text).toContain("failed again");
  });

  it("announces an open incident again when its opening alert never landed", async () => {
    // The opening post failed, so the incident has no thread. Replying is
    // impossible, and staying quiet would mute this source until something else
    // closed the incident.
    harness.dao.listOpenIncidents.mockResolvedValue([
      openIncidentRow({ slackThreadTs: null, slackChannelId: null }),
    ]);

    await reportIngestFailure(
      { source: "amazon_spapi", error: ingestError() },
      harness.deps,
    );

    expect(harness.dao.openIncident).not.toHaveBeenCalled();
    const [call] = harness.postAlert.mock.calls;
    expect(call?.[0]).not.toHaveProperty("threadTs");
    expect(harness.dao.attachSlackThread).toHaveBeenCalledWith({
      incidentId: "incident-1",
      channelId: CHANNEL_ID,
      threadTs: "1754000000.000100",
    });
  });

  it("announces again when alerts have moved to a different channel", async () => {
    harness.dao.listOpenIncidents.mockResolvedValue([
      openIncidentRow({ slackChannelId: "C_OLD_CHANNEL" }),
    ]);

    await reportIngestFailure(
      { source: "amazon_spapi", error: ingestError() },
      harness.deps,
    );

    expect(harness.dao.openIncident).not.toHaveBeenCalled();
    expect(harness.postAlert.mock.calls[0]?.[0]).not.toHaveProperty("threadTs");
    expect(harness.dao.attachSlackThread).toHaveBeenCalledTimes(1);
  });

  it("still records the incident when Slack delivery is not configured", async () => {
    await reportIngestFailure(
      { source: "amazon_spapi", error: ingestError() },
      { ...harness.deps, delivery: null },
    );

    expect(harness.dao.openIncident).toHaveBeenCalledTimes(1);
    expect(harness.narrate).not.toHaveBeenCalled();
    expect(harness.logger.warn).toHaveBeenCalledTimes(1);
  });

  it("records no window when the failure never reached a run", async () => {
    await reportIngestFailure(
      { source: "intelligems", error: new Error("could not connect") },
      harness.deps,
    );

    const [call] = harness.dao.openIncident.mock.calls;
    expect(call?.[0]).not.toHaveProperty("window");
    expect(call?.[0].classification).toBe("intelligems_sync_failed");
  });

  it("does not throw when the ledger itself is unavailable", async () => {
    harness.dao.listOpenIncidents.mockRejectedValue(new Error("db down"));

    await expect(
      reportIngestFailure(
        { source: "amazon_spapi", error: ingestError() },
        harness.deps,
      ),
    ).resolves.toBeUndefined();
    expect(harness.logger.error).toHaveBeenCalledTimes(1);
  });
});

describe("observeIngestRecovery", () => {
  let harness: ReturnType<typeof createHarness>;

  beforeEach(() => {
    harness = createHarness();
  });

  it("says nothing on a healthy day", async () => {
    await observeIngestRecovery(
      {
        source: "amazon_spapi",
        window: { since: "2026-08-06", until: "2026-08-12" },
      },
      harness.deps,
    );

    expect(harness.dao.updateStatus).not.toHaveBeenCalled();
    expect(harness.postAlert).not.toHaveBeenCalled();
  });

  it("settles the incident before announcing it, in its own thread", async () => {
    harness.dao.listOpenIncidents.mockResolvedValue([openIncidentRow()]);

    await observeIngestRecovery(
      {
        source: "amazon_spapi",
        window: { since: "2026-08-06", until: "2026-08-12" },
      },
      harness.deps,
    );

    expect(harness.dao.updateStatus).toHaveBeenCalledWith({
      incidentId: "incident-1",
      status: "recovered",
    });
    const [call] = harness.postAlert.mock.calls;
    expect(call?.[0].threadTs).toBe("1754000000.000100");
    expect(call?.[0].text).toContain("Recovered:");
  });

  it("posts nothing when another run already settled the incident", async () => {
    harness.dao.listOpenIncidents.mockResolvedValue([openIncidentRow()]);
    harness.dao.updateStatus.mockResolvedValue({ updated: false });

    await observeIngestRecovery(
      {
        source: "amazon_spapi",
        window: { since: "2026-08-06", until: "2026-08-12" },
      },
      harness.deps,
    );

    expect(harness.postAlert).not.toHaveBeenCalled();
  });

  it("leaves an incident open while the run stops short of its dates", async () => {
    harness.dao.listOpenIncidents.mockResolvedValue([openIncidentRow()]);

    await observeIngestRecovery(
      {
        source: "amazon_spapi",
        window: { since: "2026-08-01", until: "2026-08-07" },
      },
      harness.deps,
    );

    expect(harness.dao.updateStatus).not.toHaveBeenCalled();
    expect(harness.postAlert).not.toHaveBeenCalled();
  });

  it("closes a partly recovered incident as dismissed rather than recovered", async () => {
    harness.dao.listOpenIncidents.mockResolvedValue([
      openIncidentRow({ window: { start: "2026-08-01", end: "2026-08-12" } }),
    ]);

    await observeIngestRecovery(
      {
        source: "amazon_spapi",
        window: { since: "2026-08-06", until: "2026-08-12" },
      },
      harness.deps,
    );

    expect(harness.dao.updateStatus).toHaveBeenCalledWith({
      incidentId: "incident-1",
      status: "dismissed",
    });
    expect(harness.postAlert.mock.calls[0]?.[0].text).toContain(
      "needs a manual backfill",
    );
  });

  it("settles an incident the sliding window has left behind, so alerting stays live", async () => {
    // Left open, this incident would suppress every future top-level alert for
    // the source: `reportIngestFailure` finds it and only replies in its thread.
    harness.dao.listOpenIncidents.mockResolvedValue([openIncidentRow()]);

    await observeIngestRecovery(
      {
        source: "amazon_spapi",
        window: { since: "2026-08-19", until: "2026-08-25" },
      },
      harness.deps,
    );

    expect(harness.dao.updateStatus).toHaveBeenCalledWith({
      incidentId: "incident-1",
      status: "dismissed",
    });
    expect(harness.postAlert.mock.calls[0]?.[0].text).toContain(
      "Not recovered",
    );
  });

  it("does not reject when the ledger is unavailable on the success path", async () => {
    // A throw here would land in the cron route's own catch, which would then
    // alert that a run which succeeded had failed and return a 500 for it.
    harness.dao.listOpenIncidents.mockRejectedValue(new Error("db down"));

    await expect(
      observeIngestRecovery(
        {
          source: "amazon_spapi",
          window: { since: "2026-08-06", until: "2026-08-12" },
        },
        harness.deps,
      ),
    ).resolves.toBeUndefined();
    expect(harness.logger.error).toHaveBeenCalledTimes(1);
  });

  it("does not start a new conversation when the thread is unreachable", async () => {
    harness.dao.listOpenIncidents.mockResolvedValue([
      openIncidentRow({ slackChannelId: "C_OLD_CHANNEL" }),
    ]);

    await observeIngestRecovery(
      {
        source: "amazon_spapi",
        window: { since: "2026-08-06", until: "2026-08-12" },
      },
      harness.deps,
    );

    expect(harness.postAlert).not.toHaveBeenCalled();
    expect(harness.logger.warn).toHaveBeenCalledTimes(1);
  });
});

describe("Meta token health incidents", () => {
  let harness: ReturnType<typeof createHarness>;

  beforeEach(() => {
    harness = createHarness();
  });

  it("names a dead token differently from a check that could not run", async () => {
    await reportMetaTokenFailure(
      { error: new Error("invalid"), manualRotationRequired: true },
      harness.deps,
    );

    const [call] = harness.dao.openIncident.mock.calls;
    expect(call?.[0].kind).toBe("token_health");
    expect(call?.[0].source).toBe(META_TOKEN_INCIDENT_SOURCE);
    expect(call?.[0].classification).toBe(
      "meta_token_manual_rotation_required",
    );
    expect(call?.[0]).not.toHaveProperty("window");
  });

  it("settles the token incident once the poll passes again", async () => {
    harness.dao.listOpenIncidents.mockResolvedValue([
      openIncidentRow({
        kind: "token_health",
        source: META_TOKEN_INCIDENT_SOURCE,
        window: null,
      }),
    ]);

    await observeMetaTokenRecovery(harness.deps);

    expect(harness.dao.updateStatus).toHaveBeenCalledWith({
      incidentId: "incident-1",
      status: "recovered",
    });
    expect(harness.postAlert.mock.calls[0]?.[0].text).toBe(
      META_TOKEN_RECOVERY_OBSERVATION,
    );
  });

  it("announces a token incident again rather than letting a dead token go quiet", async () => {
    // A successful poll is the only thing that closes a token incident, so a
    // thread-less one left alone would mute the check permanently.
    harness.dao.listOpenIncidents.mockResolvedValue([
      openIncidentRow({
        kind: "token_health",
        source: META_TOKEN_INCIDENT_SOURCE,
        window: null,
        slackThreadTs: null,
        slackChannelId: null,
      }),
    ]);

    await reportMetaTokenFailure(
      { error: new Error("invalid"), manualRotationRequired: true },
      harness.deps,
    );

    expect(harness.dao.openIncident).not.toHaveBeenCalled();
    expect(harness.postAlert.mock.calls[0]?.[0]).not.toHaveProperty("threadTs");
    expect(harness.dao.attachSlackThread).toHaveBeenCalledTimes(1);
  });

  it("does not throw when Slack rejects the post", async () => {
    harness.postAlert.mockRejectedValue(new Error("not_in_channel"));

    await expect(
      reportMetaTokenFailure(
        { error: new Error("invalid"), manualRotationRequired: false },
        harness.deps,
      ),
    ).resolves.toBeUndefined();
    expect(harness.logger.error).toHaveBeenCalledTimes(1);
  });
});
