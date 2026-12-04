/**
 * Which dates a failure actually cost us, and when a later run has given them
 * back.
 *
 * Pure date arithmetic and the fixed sentences built from it, so both halves of
 * the recovery rule — never predict a recovery, never post one twice — are
 * decided by testable code rather than by whichever run happens to finish next.
 *
 * The reason this is not simply "does the successful run's window contain the
 * failed run's window" is that the scheduled windows slide. Amazon and Meta
 * restate a trailing seven days ending yesterday, so the day after a
 * failure the successful run's window has already moved one day forward and can
 * never be a superset of the failed one. A containment rule would therefore
 * report that nothing ever recovers.
 *
 * What the failure actually cost is narrower: the restatement of the whole
 * window, plus the dates no earlier run had reached at all. Only the second part
 * is a hole in the data, and it is what `computeUnwrittenWindow` records as the
 * incident's window — usually a single day for a daily ingest. A later run
 * covering that hole is a real, observable recovery.
 *
 * That framing also gives "needs a manual backfill" an honest meaning: it is
 * what happens once a run's window starts later than the hole does, and no
 * scheduled run after it will start any earlier. For Meta and Amazon revenue
 * that takes a seven-day outage and for Attribution PRODUCTS thirty days, but
 * for the Intelligems sync it takes one day — it covers a single snapshot date,
 * so the very next run has already moved past a missed one.
 *
 * Every assessment therefore either waits or settles, and only the "the run has
 * not got there yet" case waits. An incident with no way to settle would stay
 * open forever, and an open incident suppresses the next top-level alert for its
 * source — so one unrecoverable date would have silently taken that source's
 * alerting with it.
 */

import { addDays } from "~/lib/time/marketplace-date.server";
import type { IngestWindow } from "~/lib/ingest/ingest-lifecycle.types";
import type { OperationalIncidentWindow } from "~/lib/operational-incidents/operational-incidents.types";

export type IncidentRecoveryAssessment =
  /** This run has not reached the dates the incident is about — yet. */
  | { outcome: "not_yet" }
  /** Every date the incident recorded as missing was written again. */
  | { outcome: "recovered"; restated: OperationalIncidentWindow | null }
  /**
   * Some or none of the missing dates came back, and the rest have fallen out
   * of every future scheduled window. `restated` is `null` when the run's
   * window had already slid entirely past the hole and gave back nothing.
   */
  | {
      outcome: "backfill_required";
      restated: OperationalIncidentWindow | null;
      residual: OperationalIncidentWindow;
    };

/**
 * The dates a failed run left with no data at all.
 *
 * `latestCoveredDate` is the newest date any successful run of this source has
 * covered. Everything at or before it already holds data from an earlier run —
 * a day stale, but present — so only what lies beyond it is a hole. Returns
 * `null` when the failure opened no hole, which happens whenever a source runs
 * more than once over the same window in a day: the run still failed and still
 * deserves an alert, it just cost no dates.
 */
export function computeUnwrittenWindow(input: {
  attempted: IngestWindow;
  latestCoveredDate: string | null;
}): OperationalIncidentWindow | null {
  const { attempted, latestCoveredDate } = input;
  const firstUnwritten =
    latestCoveredDate === null
      ? attempted.since
      : maxDate(attempted.since, addDays(latestCoveredDate, 1));
  if (firstUnwritten > attempted.until) return null;
  return { start: firstUnwritten, end: attempted.until };
}

/**
 * Whether a successful run settles an open incident, and how much of it.
 *
 * An incident with no window at all — a token-health check, which covers no
 * reporting dates — is settled by the next success outright.
 */
export function assessIncidentRecovery(input: {
  incidentWindow: OperationalIncidentWindow | null;
  runWindow: IngestWindow;
}): IncidentRecoveryAssessment {
  const { incidentWindow, runWindow } = input;
  if (incidentWindow === null) return { outcome: "recovered", restated: null };

  // The freshest affected date is the one that must be back before anything is
  // claimed. A manual backfill of older dates is real work, but it is not this
  // incident recovering. This is the only branch that stays open, and it has to
  // be: the scheduled windows move forward, so a run short of the hole today
  // will reach it tomorrow.
  if (runWindow.until < incidentWindow.end) return { outcome: "not_yet" };

  // Slid entirely past. Every future scheduled run starts later still, so
  // nothing will ever give these dates back on its own — settling the incident
  // here is what stops it staying open forever and, because an open incident
  // suppresses the next top-level alert for its source, taking that source's
  // alerting down with it. Intelligems reaches this within a day: it syncs one
  // snapshot date at a time, so the very next run has already moved past.
  if (runWindow.since > incidentWindow.end) {
    return {
      outcome: "backfill_required",
      restated: null,
      residual: incidentWindow,
    };
  }

  if (runWindow.since <= incidentWindow.start) {
    return { outcome: "recovered", restated: incidentWindow };
  }

  return {
    outcome: "backfill_required",
    restated: { start: runWindow.since, end: incidentWindow.end },
    residual: {
      start: incidentWindow.start,
      end: addDays(runWindow.since, -1),
    },
  };
}

/**
 * The reply posted into an incident's thread once a run has settled it.
 *
 * Deliberately assembled here rather than narrated. A recovery message is the
 * one sentence in this system that is load-bearing as evidence — it is what
 * tells an operator to stop worrying — so it says exactly what was observed and
 * nothing that was not.
 */
export function buildIngestRecoveryObservation(input: {
  label: string;
  runWindow: IngestWindow;
  assessment: Exclude<IncidentRecoveryAssessment, { outcome: "not_yet" }>;
}): string {
  const { label, runWindow, assessment } = input;
  const ran = `The ${label} succeeded, restating ${runWindow.since} to ${runWindow.until}.`;

  if (assessment.outcome === "recovered") {
    if (assessment.restated === null) return `Recovered: ${lowerFirst(ran)}`;
    return `Recovered: ${lowerFirst(ran)} That covers ${describeRange(
      assessment.restated,
    )}, which this incident recorded as missing, so those dates hold data again.`;
  }

  // Never "recovered", in either shape: some of these dates did not come back
  // and no scheduled run will bring them. Saying otherwise would be predicting
  // a recovery instead of reporting an observed one.
  if (assessment.restated === null) {
    return `Not recovered: ${lowerFirst(ran)} Its window has already moved past ${describeRange(
      assessment.residual,
    )}, which this incident recorded as missing, so no scheduled run will fill those dates. Closing this incident; recovering them needs a manual backfill, where one is possible.`;
  }

  return `Partly recovered: ${lowerFirst(ran)} That covers ${describeRange(
    assessment.restated,
  )}, but ${describeRange(
    assessment.residual,
  )} now falls outside every scheduled window and needs a manual backfill before those dates are complete.`;
}

/**
 * The reply posted when a source that is already the subject of an open
 * incident fails again.
 *
 * It goes in the thread rather than the channel on purpose. A second top-level
 * alert would say nothing the first one did not, and the daily watchdog verdict
 * already carries "this is still broken" to the same channel; what the thread
 * adds is that the incident has not quietly been forgotten.
 */
export function buildRepeatFailureObservation(input: {
  label: string;
  attempted: IngestWindow | null;
  incidentWindow: OperationalIncidentWindow | null;
}): string {
  const { label, attempted, incidentWindow } = input;
  const attempt =
    attempted === null
      ? `The ${label} failed again.`
      : `The ${label} failed again, attempting ${attempted.since} to ${attempted.until}.`;
  if (incidentWindow === null) return `${attempt} This incident is still open.`;
  return `${attempt} The dates this incident recorded as missing (${describeRange(
    incidentWindow,
  )}) still hold no data.`;
}

function describeRange(range: OperationalIncidentWindow): string {
  if (range.start === range.end) return range.start;
  return `${range.start} to ${range.end}`;
}

function maxDate(left: string, right: string): string {
  return left >= right ? left : right;
}

function lowerFirst(value: string): string {
  return value.charAt(0).toLowerCase() + value.slice(1);
}
