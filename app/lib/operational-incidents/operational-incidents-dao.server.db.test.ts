/**
 * Runs against the shared BWS dev database, so every assertion is fenced to
 * rows this suite created. The fence is the `source` column: each row is
 * written under a `db_test`-prefixed source, which is also how
 * `scripts/db-test-sweep.ts` clears leftovers from an aborted run. No month of
 * the reserved 2100 range is claimed — `operational_incidents` has a
 * test-owned discriminator, so it does not need one.
 *
 * Date windows still stay inside 2100 so a stray row is recognisable as test
 * data even before you look at its source.
 */

import { beforeEach, afterEach, describe, expect, it } from "vitest";
import { inArray, like } from "drizzle-orm";

import { db } from "../db";
import { operationalIncidents } from "../db/schema";
import { createOperationalIncidentsDao } from "./operational-incidents-dao.server";
import type { OpenOperationalIncidentInput } from "./operational-incidents.types";

const SOURCE = "db_test_incidents_meta";
const OTHER_SOURCE = "db_test_incidents_amazon";
const WINDOW = { start: "2100-03-01", end: "2100-03-07" };

const dao = createOperationalIncidentsDao(db);

function ingestFailure(
  overrides: Partial<OpenOperationalIncidentInput> = {},
): OpenOperationalIncidentInput {
  return {
    kind: "ingest_failure",
    source: SOURCE,
    window: WINDOW,
    classification: "meta_url_spend_unavailable",
    ...overrides,
  };
}

/**
 * Asserts that a write was rejected by one named database constraint.
 *
 * Drizzle wraps a failed statement in its own error whose message is just the
 * SQL, and hangs the Postgres error off `cause` — so matching on the top-level
 * message would pass for any rejection at all, including one from a different
 * constraint. Walking the chain is what makes these assertions specific.
 */
async function expectConstraintViolation(
  write: Promise<unknown>,
  constraintName: string,
): Promise<void> {
  let caught: unknown;
  try {
    await write;
  } catch (error: unknown) {
    caught = error;
  }
  expect(
    caught,
    `expected ${constraintName} to reject the write`,
  ).toBeDefined();
  expect(describeErrorChain(caught)).toContain(constraintName);
}

function describeErrorChain(error: unknown): string {
  const messages: string[] = [];
  let current: unknown = error;
  while (current instanceof Error) {
    messages.push(current.message);
    current = current.cause;
  }
  return messages.join(" | ");
}

async function cleanupSeededRows(): Promise<void> {
  // Keyed by the reserved prefix rather than by ids: an aborted run's rows are
  // unreachable by id, and the prefix is the same fence the startup sweep uses.
  await db
    .delete(operationalIncidents)
    .where(like(operationalIncidents.source, "db\\_test%"));
}

beforeEach(cleanupSeededRows);
afterEach(cleanupSeededRows);

describe("createOperationalIncidentsDao", () => {
  it("opens an incident and returns its id", async () => {
    const { id } = await dao.openIncident(ingestFailure());

    expect(id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );

    const open = await dao.listOpenIncidents({ source: SOURCE });
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({
      id,
      kind: "ingest_failure",
      source: SOURCE,
      window: WINDOW,
      classification: "meta_url_spend_unavailable",
      slackChannelId: null,
      slackThreadTs: null,
      evidence: {},
    });
  });

  it("round-trips bounded evidence through jsonb", async () => {
    const evidence = {
      affectedCount: 12,
      amountAtStake: 1240.55,
      failureCategory: "destination_url_unmapped",
      affectedSurfaces: ["Attribution dashboard", "Coverage review"],
    };

    await dao.openIncident(ingestFailure({ evidence }));

    const [incident] = await dao.listOpenIncidents({ source: SOURCE });
    expect(incident?.evidence).toEqual(evidence);
  });

  it("refuses to persist evidence carrying upstream error text", async () => {
    await expect(
      dao.openIncident(
        ingestFailure({
          evidence: { failureCategory: "Error: connection reset by peer" },
        }),
      ),
    ).rejects.toThrow(/Refusing to record operational incident evidence/);

    expect(await dao.listOpenIncidents({ source: SOURCE })).toEqual([]);
  });

  it("stores an incident with no date window", async () => {
    await dao.openIncident({
      kind: "token_health",
      source: SOURCE,
      classification: "meta_token_unauthenticated",
    });

    const [incident] = await dao.listOpenIncidents({ source: SOURCE });
    expect(incident?.window).toBeNull();
    expect(incident?.kind).toBe("token_health");
  });

  it("rejects a half-specified window at the database level", async () => {
    // The consistency check exists so a caller cannot record an affected window
    // that has a start but no end; a recovery observer comparing windows would
    // silently never match it.
    await expectConstraintViolation(
      db.insert(operationalIncidents).values({
        kind: "ingest_failure",
        source: SOURCE,
        windowStart: WINDOW.start,
        windowEnd: null,
        classification: "meta_url_spend_unavailable",
      }),
      "operational_incidents_window_consistency_check",
    );
  });

  it("rejects a window whose end precedes its start", async () => {
    await expectConstraintViolation(
      db.insert(operationalIncidents).values({
        kind: "ingest_failure",
        source: SOURCE,
        windowStart: "2100-03-07",
        windowEnd: "2100-03-01",
        classification: "meta_url_spend_unavailable",
      }),
      "operational_incidents_window_consistency_check",
    );
  });

  it("rejects a kind outside the union", async () => {
    await expectConstraintViolation(
      db.insert(operationalIncidents).values({
        kind: "something_new",
        source: SOURCE,
        classification: "whatever",
      }),
      "operational_incidents_kind_check",
    );
  });

  it("attaches a Slack thread and exposes it to the recovery observer", async () => {
    const { id } = await dao.openIncident(ingestFailure());

    await dao.attachSlackThread({
      incidentId: id,
      channelId: "C0EXAMPLE05",
      threadTs: "1786400000.001900",
    });

    const [incident] = await dao.listOpenIncidents({ source: SOURCE });
    expect(incident).toMatchObject({
      slackChannelId: "C0EXAMPLE05",
      slackThreadTs: "1786400000.001900",
    });
  });

  it("refuses to attach a thread to an unknown incident", async () => {
    await expect(
      dao.attachSlackThread({
        incidentId: "b3f1c2d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
        channelId: "C0EXAMPLE05",
        threadTs: "1786400000.001900",
      }),
    ).rejects.toThrow(/unknown operational incident/);
  });

  it("refuses to give two incidents the same Slack thread", async () => {
    // One incident owns one thread. Without this, a second failure could reply
    // into the first one's thread and the recovery would close the wrong row.
    const first = await dao.openIncident(ingestFailure());
    const second = await dao.openIncident(ingestFailure());

    await dao.attachSlackThread({
      incidentId: first.id,
      channelId: "C0EXAMPLE05",
      threadTs: "1786400000.001900",
    });

    await expectConstraintViolation(
      dao.attachSlackThread({
        incidentId: second.id,
        channelId: "C0EXAMPLE05",
        threadTs: "1786400000.001900",
      }),
      "uq_operational_incidents_slack_thread",
    );
  });

  it("allows many incidents to have no thread yet", async () => {
    await dao.openIncident(ingestFailure());
    await dao.openIncident(ingestFailure());

    expect(await dao.listOpenIncidents({ source: SOURCE })).toHaveLength(2);
  });

  it("scopes the open list to the requested source", async () => {
    await dao.openIncident(ingestFailure());
    await dao.openIncident(ingestFailure({ source: OTHER_SOURCE }));

    const open = await dao.listOpenIncidents({ source: SOURCE });
    expect(open).toHaveLength(1);
    expect(open[0]?.source).toBe(SOURCE);
  });

  it("filters the open list by kind when asked", async () => {
    await dao.openIncident(ingestFailure());
    await dao.openIncident({
      kind: "token_health",
      source: SOURCE,
      classification: "meta_token_unauthenticated",
    });

    const tokenOnly = await dao.listOpenIncidents({
      source: SOURCE,
      kind: "token_health",
    });
    expect(tokenOnly).toHaveLength(1);
    expect(tokenOnly[0]?.kind).toBe("token_health");
    expect(await dao.listOpenIncidents({ source: SOURCE })).toHaveLength(2);
  });

  it("returns open incidents newest first", async () => {
    const older = await dao.openIncident(
      ingestFailure({ classification: "older" }),
    );
    const newer = await dao.openIncident(
      ingestFailure({ classification: "newer" }),
    );

    const open = await dao.listOpenIncidents({ source: SOURCE });
    const ids = open.map((incident) => incident.id);
    expect(ids).toHaveLength(2);
    expect(ids.indexOf(newer.id)).toBeLessThanOrEqual(ids.indexOf(older.id));
  });

  it("drops a settled incident out of the open list", async () => {
    const { id } = await dao.openIncident(ingestFailure());

    expect(
      await dao.updateStatus({ incidentId: id, status: "recovered" }),
    ).toEqual({ updated: true });
    expect(await dao.listOpenIncidents({ source: SOURCE })).toEqual([]);
  });

  it("refuses to persist a classification carrying upstream error text", async () => {
    await expect(
      dao.openIncident(
        ingestFailure({ classification: "Error: connection reset by peer" }),
      ),
    ).rejects.toThrow(/must be a lowercase code-assigned slug/);

    expect(await dao.listOpenIncidents({ source: SOURCE })).toEqual([]);
  });

  it("lets a mapping proposal move through proposal_pending to applied", async () => {
    // proposal_pending is an intermediate, not an endpoint: the triage assistant
    // proposes, then an operator applies or dismisses. If updateStatus only
    // moved rows out of `open`, the status would be unreachable in practice.
    const { id } = await dao.openIncident({
      kind: "mapping_proposal",
      source: SOURCE,
      classification: "unmapped_destination_url",
    });

    expect(
      await dao.updateStatus({ incidentId: id, status: "proposal_pending" }),
    ).toEqual({ updated: true });
    expect(
      await dao.updateStatus({ incidentId: id, status: "applied" }),
    ).toEqual({ updated: true });
    expect(
      await dao.updateStatus({ incidentId: id, status: "dismissed" }),
    ).toEqual({ updated: false });
  });

  it("keeps a pending proposal out of the open list but inside the unsettled one", async () => {
    // The distinction the mapping triage assistant depends on: a proposal a human
    // has been asked about is no longer `open`, but it has not settled either,
    // and an observer that could not see it would propose the same URLs again.
    const { id } = await dao.openIncident({
      kind: "mapping_proposal",
      source: SOURCE,
      window: WINDOW,
      classification: "meta_url_spend_product_unmapped",
      evidence: { coverageRowKeys: ["https://amazon.beautyco.example/nc10-reset"] },
    });
    await dao.updateStatus({ incidentId: id, status: "proposal_pending" });

    expect(await dao.listOpenIncidents({ source: SOURCE })).toEqual([]);
    const unsettled = await dao.listUnsettledIncidents({ source: SOURCE });
    expect(unsettled).toHaveLength(1);
    expect(unsettled[0]).toMatchObject({
      id,
      kind: "mapping_proposal",
      window: WINDOW,
      evidence: { coverageRowKeys: ["https://amazon.beautyco.example/nc10-reset"] },
    });
  });

  it("drops a proposal out of the unsettled list once it is applied", async () => {
    const { id } = await dao.openIncident({
      kind: "mapping_proposal",
      source: SOURCE,
      classification: "meta_url_spend_product_unmapped",
    });
    await dao.updateStatus({ incidentId: id, status: "proposal_pending" });
    await dao.updateStatus({ incidentId: id, status: "applied" });

    expect(await dao.listUnsettledIncidents({ source: SOURCE })).toEqual([]);
  });

  it("scopes and filters the unsettled list the same way as the open one", async () => {
    const proposal = await dao.openIncident({
      kind: "mapping_proposal",
      source: SOURCE,
      classification: "meta_url_spend_product_unmapped",
    });
    await dao.updateStatus({
      incidentId: proposal.id,
      status: "proposal_pending",
    });
    await dao.openIncident(ingestFailure());
    await dao.openIncident(ingestFailure({ source: OTHER_SOURCE }));

    const proposals = await dao.listUnsettledIncidents({
      source: SOURCE,
      kind: "mapping_proposal",
    });
    expect(proposals.map((incident) => incident.id)).toEqual([proposal.id]);
    expect(await dao.listUnsettledIncidents({ source: SOURCE })).toHaveLength(
      2,
    );
  });

  it("still finds a settled proposal when asked across every status", async () => {
    // What makes a condition reportable once: a closed proposal is no longer
    // unsettled, but it is still the record that its dates were reported.
    const { id } = await dao.openIncident({
      kind: "mapping_proposal",
      source: SOURCE,
      window: WINDOW,
      classification: "meta_url_spend_product_unmapped",
      evidence: { coverageRowKeys: ["https://amazon.beautyco.example/nc10-reset"] },
    });
    await dao.updateStatus({ incidentId: id, status: "proposal_pending" });
    await dao.updateStatus({ incidentId: id, status: "dismissed" });

    expect(await dao.listUnsettledIncidents({ source: SOURCE })).toEqual([]);
    const reported = await dao.listIncidentsInAnyStatus({
      source: SOURCE,
      kind: "mapping_proposal",
      windowEndFrom: WINDOW.start,
    });
    expect(reported).toHaveLength(1);
    expect(reported[0]).toMatchObject({
      id,
      window: WINDOW,
      evidence: { coverageRowKeys: ["https://amazon.beautyco.example/nc10-reset"] },
    });
  });

  it("excludes an incident whose window ended before the date asked about", async () => {
    // The bound that keeps the read proportional: an older incident cannot have
    // reported a date the caller is asking about.
    await dao.openIncident({
      kind: "mapping_proposal",
      source: SOURCE,
      window: WINDOW,
      classification: "meta_url_spend_product_unmapped",
    });

    expect(
      await dao.listIncidentsInAnyStatus({
        source: SOURCE,
        kind: "mapping_proposal",
        windowEndFrom: "2100-03-08",
      }),
    ).toEqual([]);
    expect(
      await dao.listIncidentsInAnyStatus({
        source: SOURCE,
        kind: "mapping_proposal",
        windowEndFrom: WINDOW.end,
      }),
    ).toHaveLength(1);
  });

  it("leaves a windowless incident out of a windowed read", async () => {
    // A token-health incident has no window, so it can answer nothing about
    // dates — and must not be silently treated as covering them. The date asked
    // about is before both rows, so the windowed one is returned and the
    // assertion is about the null window rather than about the bound.
    await dao.openIncident({
      kind: "token_health",
      source: SOURCE,
      classification: "meta_token_unauthenticated",
    });
    const windowed = await dao.openIncident(ingestFailure());

    const found = await dao.listIncidentsInAnyStatus({
      source: SOURCE,
      windowEndFrom: "2000-01-01",
    });
    expect(found.map((incident) => incident.id)).toEqual([windowed.id]);
  });

  it("does not re-close an incident that has already settled", async () => {
    // A recovery is posted once, on observation. The recovery observer runs
    // on every successful ingest, so a second pass must report that it changed
    // nothing rather than letting the caller post a duplicate recovery.
    const { id } = await dao.openIncident(ingestFailure());

    await dao.updateStatus({ incidentId: id, status: "recovered" });

    expect(
      await dao.updateStatus({ incidentId: id, status: "recovered" }),
    ).toEqual({ updated: false });
  });

  it("reports no update for an unknown incident id", async () => {
    expect(
      await dao.updateStatus({
        incidentId: "b3f1c2d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
        status: "dismissed",
      }),
    ).toEqual({ updated: false });
  });

  it("advances updated_at when the status settles", async () => {
    const { id } = await dao.openIncident(ingestFailure());

    const before = await db
      .select({ updatedAt: operationalIncidents.updatedAt })
      .from(operationalIncidents)
      .where(inArray(operationalIncidents.id, [id]));

    await dao.updateStatus({ incidentId: id, status: "dismissed" });

    const after = await db
      .select({ updatedAt: operationalIncidents.updatedAt })
      .from(operationalIncidents)
      .where(inArray(operationalIncidents.id, [id]));

    const previous = before[0]?.updatedAt;
    const current = after[0]?.updatedAt;
    expect(previous).toBeInstanceOf(Date);
    expect(current).toBeInstanceOf(Date);
    expect(current?.getTime()).toBeGreaterThanOrEqual(previous?.getTime() ?? 0);
  });
});
