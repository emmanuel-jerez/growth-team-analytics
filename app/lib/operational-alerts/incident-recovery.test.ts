import { describe, expect, it } from "vitest";

import {
  assessIncidentRecovery,
  buildIngestRecoveryObservation,
  buildRepeatFailureObservation,
  computeUnwrittenWindow,
} from "./incident-recovery";

describe("computeUnwrittenWindow", () => {
  it("records only the dates no earlier run had reached", () => {
    // The everyday case: a daily seven-day restatement window fails, but only
    // yesterday had never been written before.
    expect(
      computeUnwrittenWindow({
        attempted: { since: "2026-08-05", until: "2026-08-11" },
        latestCoveredDate: "2026-08-10",
      }),
    ).toEqual({ start: "2026-08-11", end: "2026-08-11" });
  });

  it("records the whole window when the source has never completed a run", () => {
    expect(
      computeUnwrittenWindow({
        attempted: { since: "2026-08-05", until: "2026-08-11" },
        latestCoveredDate: null,
      }),
    ).toEqual({ start: "2026-08-05", end: "2026-08-11" });
  });

  it("grows as an outage lasts, anchored at the last date ever covered", () => {
    expect(
      computeUnwrittenWindow({
        attempted: { since: "2026-08-08", until: "2026-08-14" },
        latestCoveredDate: "2026-08-10",
      }),
    ).toEqual({ start: "2026-08-11", end: "2026-08-14" });
  });

  it("never claims dates older than the run actually attempted", () => {
    expect(
      computeUnwrittenWindow({
        attempted: { since: "2026-08-05", until: "2026-08-11" },
        latestCoveredDate: "2026-07-01",
      }),
    ).toEqual({ start: "2026-08-05", end: "2026-08-11" });
  });

  it("reports no missing dates when a repeat run over the same window fails", () => {
    // Intelligems runs four times a day over one window: the second failure of
    // the day costs no dates, even though the run still failed.
    expect(
      computeUnwrittenWindow({
        attempted: { since: "2026-08-05", until: "2026-08-11" },
        latestCoveredDate: "2026-08-11",
      }),
    ).toBeNull();
  });
});

describe("assessIncidentRecovery", () => {
  const incidentWindow = { start: "2026-08-11", end: "2026-08-11" };

  it("recovers when the later run's sliding window reaches the missing date", () => {
    // The point of the whole design: the next day's window is not a superset of
    // the failed one, and this must still count as recovery.
    expect(
      assessIncidentRecovery({
        incidentWindow,
        runWindow: { since: "2026-08-06", until: "2026-08-12" },
      }),
    ).toEqual({ outcome: "recovered", restated: incidentWindow });
  });

  it("waits while a run stops short of the freshest missing date", () => {
    expect(
      assessIncidentRecovery({
        incidentWindow,
        runWindow: { since: "2026-08-04", until: "2026-08-10" },
      }),
    ).toEqual({ outcome: "not_yet" });
  });

  it("settles rather than waiting once the window has slid past the missing dates", () => {
    // Waiting here would wait forever: every later scheduled run starts later
    // still. An incident with no way to settle stays open, and an open incident
    // suppresses the next top-level alert for its source.
    expect(
      assessIncidentRecovery({
        incidentWindow,
        runWindow: { since: "2026-08-12", until: "2026-08-18" },
      }),
    ).toEqual({
      outcome: "backfill_required",
      restated: null,
      residual: incidentWindow,
    });
  });

  it("settles a single-snapshot-day source on its very next run", () => {
    // Intelligems syncs one Pacific date at a time, so a missed day is already
    // outside the next run's window. This is the shape that would have wedged
    // within a day of merge.
    expect(
      assessIncidentRecovery({
        incidentWindow: { start: "2026-08-11", end: "2026-08-11" },
        runWindow: { since: "2026-08-12", until: "2026-08-12" },
      }),
    ).toEqual({
      outcome: "backfill_required",
      restated: null,
      residual: { start: "2026-08-11", end: "2026-08-11" },
    });
  });

  it("splits restated from residual once the outage outran the window", () => {
    expect(
      assessIncidentRecovery({
        incidentWindow: { start: "2026-08-01", end: "2026-08-12" },
        runWindow: { since: "2026-08-06", until: "2026-08-12" },
      }),
    ).toEqual({
      outcome: "backfill_required",
      restated: { start: "2026-08-06", end: "2026-08-12" },
      residual: { start: "2026-08-01", end: "2026-08-05" },
    });
  });

  it("settles an incident that covers no dates at all", () => {
    expect(
      assessIncidentRecovery({
        incidentWindow: null,
        runWindow: { since: "2026-08-06", until: "2026-08-12" },
      }),
    ).toEqual({ outcome: "recovered", restated: null });
  });
});

describe("buildIngestRecoveryObservation", () => {
  it("names what was observed rather than predicting anything", () => {
    const observation = buildIngestRecoveryObservation({
      label: "Amazon revenue ingest",
      runWindow: { since: "2026-08-06", until: "2026-08-12" },
      assessment: {
        outcome: "recovered",
        restated: { start: "2026-08-11", end: "2026-08-11" },
      },
    });
    expect(observation).toBe(
      "Recovered: the Amazon revenue ingest succeeded, restating 2026-08-06 to 2026-08-12. That covers 2026-08-11, which this incident recorded as missing, so those dates hold data again.",
    );
  });

  it("does not claim a full recovery when dates were left behind", () => {
    const observation = buildIngestRecoveryObservation({
      label: "Meta URL-matched spend ingest",
      runWindow: { since: "2026-08-06", until: "2026-08-12" },
      assessment: {
        outcome: "backfill_required",
        restated: { start: "2026-08-06", end: "2026-08-12" },
        residual: { start: "2026-08-01", end: "2026-08-05" },
      },
    });
    expect(observation).toContain("Partly recovered");
    expect(observation).toContain("2026-08-01 to 2026-08-05");
    expect(observation).toContain("needs a manual backfill");
    expect(observation).not.toContain("Recovered:");
  });

  it("never says recovered when the run gave none of the dates back", () => {
    const observation = buildIngestRecoveryObservation({
      label: "scheduled Intelligems job",
      runWindow: { since: "2026-08-12", until: "2026-08-12" },
      assessment: {
        outcome: "backfill_required",
        restated: null,
        residual: { start: "2026-08-11", end: "2026-08-11" },
      },
    });
    expect(observation).toContain("Not recovered");
    expect(observation).toContain("2026-08-11");
    expect(observation).toContain("no scheduled run will fill those dates");
    expect(observation).not.toContain("Recovered:");
    expect(observation).not.toContain("Partly recovered");
  });

  it("stays plain for an incident that covered no dates", () => {
    expect(
      buildIngestRecoveryObservation({
        label: "Intelligems sync",
        runWindow: { since: "2026-08-06", until: "2026-08-12" },
        assessment: { outcome: "recovered", restated: null },
      }),
    ).toBe(
      "Recovered: the Intelligems sync succeeded, restating 2026-08-06 to 2026-08-12.",
    );
  });
});

describe("buildRepeatFailureObservation", () => {
  it("says the incident is still open and which dates are still missing", () => {
    expect(
      buildRepeatFailureObservation({
        label: "Meta URL-matched spend ingest",
        attempted: { since: "2026-08-06", until: "2026-08-12" },
        incidentWindow: { start: "2026-08-11", end: "2026-08-12" },
      }),
    ).toBe(
      "The Meta URL-matched spend ingest failed again, attempting 2026-08-06 to 2026-08-12. The dates this incident recorded as missing (2026-08-11 to 2026-08-12) still hold no data.",
    );
  });

  it("copes with a failure that never got as far as opening a run", () => {
    expect(
      buildRepeatFailureObservation({
        label: "Amazon Attribution ingest",
        attempted: null,
        incidentWindow: null,
      }),
    ).toBe(
      "The Amazon Attribution ingest failed again. This incident is still open.",
    );
  });
});
