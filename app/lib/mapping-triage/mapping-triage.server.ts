/**
 * The mapping triage assistant: unmapped Meta spend gets a drafted, evidenced
 * proposal instead of waiting for somebody to open the coverage page.
 *
 * Runs app-side, inside the Meta URL-matched spend cron's success path. It reads
 * the Clerk-protected coverage internals directly — no HTTP hop, no bearer
 * token, no change to the read-only agent-tools surface, and no new data
 * exposure. Graduating this to an external agent would need a bounded read-only
 * coverage endpoint and its own data-exposure review, and is deliberately left
 * until the proposal format and the abstention behaviour have proven themselves
 * in use.
 *
 * Everything here is orchestration and ordering. The drafting rules are in
 * `mapping-candidates.server.ts`, the sentences in `mapping-proposal-message.ts`,
 * the date arithmetic in the alerting layer's `incident-recovery.ts`, and the
 * durable state in the incident ledger. Four rules hold this seam together:
 *
 * 1. **Triage never breaks the ingest it rides on.** Every failure is swallowed
 *    and logged. This runs on the success path, so an escaping throw would land
 *    in the cron route's catch and alert that a run which succeeded had failed.
 * 2. **Settle before posting.** `updateStatus` refuses to move an incident that
 *    has already settled, so claiming the transition first is what makes a
 *    duplicate reply impossible if two runs ever overlap.
 * 3. **Reply only into the proposal's own thread.** A follow-up that landed
 *    top-level would read as a second, unrelated proposal.
 * 4. **A proposal must always be able to settle.** One nobody answers is closed
 *    out once its dates age past every scheduled window and it has had that long
 *    to be answered — with a reply that says exactly that, rather than a silent
 *    status change.
 * 5. **Say it once.** Suppression cannot rest on a proposal staying unsettled,
 *    because closing one would make its URLs new again. What a proposal reports
 *    is remembered through its ledger row, settled or not, so a row comes back
 *    only when it has unmapped spend on a date no proposal has reported yet.
 *
 * Silence on a healthy day is a property of the drafting rules, not of anything
 * here: with no unmapped spend above the threshold there is no batch, and
 * nothing is written or posted.
 *
 * Server-only: the ledger, the Slack token, and the Anthropic key all sit behind
 * this seam.
 */

import { db } from "~/lib/db";
import { narrateIncident } from "~/lib/alert-delivery/narration.server";
import type { NarrationResult } from "~/lib/alert-delivery/narration.server";
import type { NarrationFacts } from "~/lib/alert-delivery/narration-contract";
import { resolveOperationalAlertDelivery } from "~/lib/alert-delivery/slack-delivery.server";
import type { OperationalAlertDelivery } from "~/lib/alert-delivery/slack-delivery.server";
import type { IngestWindow } from "~/lib/ingest/ingest-lifecycle.types";
import { META_ADS_SOURCE } from "~/lib/ingest/meta-url-matched-spend.types";
import { loadMetaUrlCoverageReview } from "~/lib/meta-url-coverage/coverage-review.server";
import type {
  MetaUrlCoverageReview,
  MetaUrlCoverageReviewFilters,
} from "~/lib/meta-url-coverage/meta-url-coverage.types";
import { assessIncidentRecovery } from "~/lib/operational-alerts/incident-recovery";
import { createOperationalIncidentsDao } from "~/lib/operational-incidents/operational-incidents-dao.server";
import { pacificDateString } from "~/lib/time/marketplace-date.server";
import type {
  OpenOperationalIncident,
  OperationalIncidentsDao,
} from "~/lib/operational-incidents/operational-incidents.types";

import {
  buildMappingProposalReadWindow,
  draftMappingProposals,
  partitionCoverageRowsByMapping,
} from "./mapping-candidates.server";
import type { MappingTriageMappings } from "./mapping-triage-dao.server";
import { createMappingTriageDao } from "./mapping-triage-dao.server";
import {
  buildMappingProposalMessage,
  buildMappingProposalNarrationFacts,
  buildMappingProposalStaleObservation,
  buildMappingRecaptureObservation,
  MAPPING_PROPOSAL_AFFECTED_SURFACES,
  MAPPING_PROPOSAL_CLASSIFICATION,
} from "./mapping-proposal-message";
import type { MappingProposalBatch } from "./mapping-triage.types";

const LOG_PREFIX = "[mapping-triage]";

export interface MappingTriageDependencies {
  dao: OperationalIncidentsDao;
  /** `null` when the Slack bot token or channel is not configured. */
  delivery: OperationalAlertDelivery | null;
  narrate: (facts: NarrationFacts) => Promise<NarrationResult>;
  loadCoverageReview: (
    filters: MetaUrlCoverageReviewFilters,
  ) => Promise<MetaUrlCoverageReview>;
  loadMappings: () => Promise<MappingTriageMappings>;
  logger: Pick<Console, "warn" | "error">;
}

/**
 * Built per call rather than at module load, so a deployment that gains the
 * Slack token does not need a cold start to notice it.
 */
function resolveDependencies(
  overrides?: Partial<MappingTriageDependencies>,
): MappingTriageDependencies {
  return {
    dao: overrides?.dao ?? createOperationalIncidentsDao(db),
    delivery:
      overrides?.delivery === undefined
        ? resolveOperationalAlertDelivery()
        : overrides.delivery,
    narrate: overrides?.narrate ?? narrateIncident,
    loadCoverageReview:
      overrides?.loadCoverageReview ??
      ((filters) => loadMetaUrlCoverageReview(filters)),
    loadMappings:
      overrides?.loadMappings ?? createMappingTriageDao(db).loadMappings,
    logger: overrides?.logger ?? console,
  };
}

/**
 * One pass of triage for a successful Meta URL-matched spend run: settle the
 * proposals this run answered, then draft one for whatever is still unmapped.
 *
 * Settling runs first so a URL an operator has just mapped stops being counted
 * as pending before the new batch is drafted.
 */
export async function runMappingTriage(
  input: { runWindow: IngestWindow; ingestRunId?: string },
  overrides?: Partial<MappingTriageDependencies>,
): Promise<void> {
  const logger = overrides?.logger ?? console;
  try {
    const deps = resolveDependencies(overrides);
    const readWindow = buildMappingProposalReadWindow(input.runWindow.until);
    const [review, mappings] = await Promise.all([
      deps.loadCoverageReview({
        from: readWindow.from,
        to: readWindow.to,
        status: "all",
        search: "",
      }),
      deps.loadMappings(),
    ]);

    if (review.isTruncated) {
      // Logged before anything is drafted, because the case that most needs
      // saying is the one where nothing is: the read's caps drop rows in
      // destination-URL order rather than by spend, so a truncated read can hide
      // an unmapped URL outright and produce a silence indistinguishable from a
      // healthy day. When rows do survive, their spend figures are floors.
      deps.logger.warn(
        `${LOG_PREFIX} the coverage read for ${readWindow.from}..${readWindow.to} was truncated, so some destination URLs may be missing from it and the spend on the rest is a lower bound.`,
      );
    }

    const pendingKeys = await settleAnsweredProposals(deps, {
      runWindow: input.runWindow,
      mappings,
    });
    const reportedThrough = await loadReportedThrough(deps, {
      windowEndFrom: readWindow.from,
    });

    const batch = draftMappingProposals({
      coverageRows: review.rows,
      readWindow,
      // Marks which rows a mapping could still recapture; every row above the
      // threshold is proposed once either way.
      restatedFrom: input.runWindow.since,
      mappings: mappings.mappings,
      adGroupMappings: mappings.adGroupMappings,
      excludedKeys: pendingKeys,
      reportedThrough,
    });
    if (batch === null) return;

    await raiseProposal(deps, {
      batch,
      ...(input.ingestRunId === undefined
        ? {}
        : { ingestRunId: input.ingestRunId }),
    });
  } catch (error: unknown) {
    logger.error(
      `${LOG_PREFIX} could not run mapping triage for the Meta URL-matched spend run: ${describeError(error)}`,
    );
  }
}

/**
 * Settles every proposal this run answered, and returns the coverage rows that
 * are still waiting on a human.
 *
 * A proposal is answered in one of two ways. Either every URL it named now has a
 * product mapping — the only approval path there is — in which case the dates
 * decide what to claim; or its dates have aged past every scheduled window while
 * the URLs stayed unmapped, in which case there is nothing left to recapture and
 * the proposal closes saying so.
 */
async function settleAnsweredProposals(
  deps: MappingTriageDependencies,
  input: { runWindow: IngestWindow; mappings: MappingTriageMappings },
): Promise<ReadonlySet<string>> {
  const unsettled = await deps.dao.listUnsettledIncidents({
    source: META_ADS_SOURCE,
    kind: "mapping_proposal",
  });
  const pendingKeys = new Set<string>();

  for (const incident of unsettled) {
    const keys = incident.evidence.coverageRowKeys ?? [];
    const { mapped, unmapped } = partitionCoverageRowsByMapping(
      keys,
      input.mappings.mappings,
    );

    if (keys.length > 0 && unmapped.length === 0) {
      await settleAppliedProposal(deps, {
        incident,
        runWindow: input.runWindow,
        mappedUrlCount: mapped.length,
      });
      continue;
    }

    if (hasAgedOutOfEveryWindow(incident, input.runWindow)) {
      await settleStaleProposal(deps, {
        incident,
        unmappedUrlCount: unmapped.length,
      });
      continue;
    }

    for (const key of unmapped) pendingKeys.add(key);
  }

  return pendingKeys;
}

/**
 * The last date every coverage row has already been reported through, across
 * every proposal that named it and reached somebody, settled or not.
 *
 * This is what makes a condition reported once rather than every run. A closed
 * proposal stops suppressing anything by being unsettled, so without this a row
 * whose spend has stopped would be closed and proposed again, run after run.
 * Reading only proposals that name dates in this read window keeps the query
 * proportional: an older one cannot have reported a date this window contains.
 *
 * A proposal with no thread was never delivered — an unconfigured channel, or a
 * post that failed after the ledger write — and cannot have told anybody
 * anything, so it does not count as said. Otherwise the ledger row written to
 * preserve history would be the thing that permanently silenced the first real
 * announcement of a bleeding URL. The cost is the honest one: a deployment
 * without a channel re-opens a ledger row for that URL about weekly instead of
 * once, and starts posting for real as soon as delivery exists.
 */
async function loadReportedThrough(
  deps: MappingTriageDependencies,
  input: { windowEndFrom: string },
): Promise<ReadonlyMap<string, string>> {
  const proposals = await deps.dao.listIncidentsInAnyStatus({
    source: META_ADS_SOURCE,
    kind: "mapping_proposal",
    windowEndFrom: input.windowEndFrom,
  });

  const reportedThrough = new Map<string, string>();
  for (const proposal of proposals) {
    if (proposal.slackThreadTs === null) continue;
    const end = proposal.window?.end;
    if (end === undefined) continue;
    for (const key of proposal.evidence.coverageRowKeys ?? []) {
      const known = reportedThrough.get(key);
      if (known === undefined || end > known) reportedThrough.set(key, end);
    }
  }
  return reportedThrough;
}

async function settleAppliedProposal(
  deps: MappingTriageDependencies,
  input: {
    incident: OpenOperationalIncident;
    runWindow: IngestWindow;
    mappedUrlCount: number;
  },
): Promise<void> {
  const assessment = assessIncidentRecovery({
    incidentWindow: input.incident.window,
    runWindow: input.runWindow,
  });
  // The mapping is in place but this run has not reached the dates yet. Leaving
  // it pending is what keeps the recapture claim honest; the windows move
  // forward daily, so the next run reaches them.
  if (assessment.outcome === "not_yet") return;

  const { updated } = await deps.dao.updateStatus({
    incidentId: input.incident.id,
    // `applied` either way: the proposal was accepted, and whether every date
    // came back is what the reply states rather than what the status implies.
    status: "applied",
  });
  if (!updated) return;

  await postIntoThread(
    deps,
    input.incident,
    buildMappingRecaptureObservation({
      runWindow: input.runWindow,
      assessment,
      mappedUrlCount: input.mappedUrlCount,
    }),
  );
}

async function settleStaleProposal(
  deps: MappingTriageDependencies,
  input: { incident: OpenOperationalIncident; unmappedUrlCount: number },
): Promise<void> {
  const window = input.incident.window;
  if (window === null) return;

  const { updated } = await deps.dao.updateStatus({
    incidentId: input.incident.id,
    status: "dismissed",
  });
  if (!updated) return;

  await postIntoThread(
    deps,
    input.incident,
    buildMappingProposalStaleObservation({
      unmappedUrlCount: input.unmappedUrlCount,
      window,
    }),
  );
}

/**
 * Whether a proposal has had its run and nothing came of it: every date it
 * recorded now falls before the earliest date a future scheduled run will
 * restate, and it has been posted long enough for that to be a fair conclusion.
 *
 * The second half matters because a proposal can be raised about spend that has
 * already aged out — those are worth saying once — and such a proposal would
 * otherwise be born eligible to close, so a run would post it and the next run
 * would close it a day later. Counting from whichever is later, the dates or the
 * posting, gives every proposal the same restatement window's worth of time to
 * be answered.
 */
function hasAgedOutOfEveryWindow(
  incident: OpenOperationalIncident,
  runWindow: IngestWindow,
): boolean {
  if (incident.window === null) return false;
  // Marketplace-local, not UTC. `runWindow.since` and `incident.window` are both
  // marketplace dates, so `created_at` has to be read in the same space or the
  // comparison is between two different calendars.
  //
  // At the 14:00 UTC cron hour the two agree — that is 07:00 Pacific in summer
  // and 06:00 in winter, the same calendar day — so on the scheduled path this is
  // a no-op. They diverge for a timestamp before about 07:00 UTC, where the
  // Pacific date is still the previous day: reading it as UTC would put the date
  // a day ahead, making the proposal look younger and letting it survive a run
  // that should have closed it. Only a manual off-hour trigger of the route
  // reaches that, which the route documents as supported.
  const raisedOn = pacificDateString(incident.createdAt);
  const answerableThrough =
    raisedOn > incident.window.end ? raisedOn : incident.window.end;
  return runWindow.since > answerableThrough;
}

async function raiseProposal(
  deps: MappingTriageDependencies,
  input: { batch: MappingProposalBatch; ingestRunId?: string },
): Promise<void> {
  const { batch } = input;

  // Recorded whether or not delivery is configured: the ledger is the durable
  // record, and a channel provisioned later should start from a true history
  // rather than from the moment its token appeared.
  const { id } = await deps.dao.openIncident({
    kind: "mapping_proposal",
    source: META_ADS_SOURCE,
    window: batch.window,
    classification: MAPPING_PROPOSAL_CLASSIFICATION,
    evidence: {
      affectedCount: batch.rows.length,
      amountAtStake: batch.totalSpend,
      affectedSurfaces: MAPPING_PROPOSAL_AFFECTED_SURFACES,
      coverageRowKeys: batch.rows.map((row): string => row.coverageRowKey),
      ...(input.ingestRunId === undefined
        ? {}
        : { ingestRunId: input.ingestRunId }),
    },
  });

  if (deps.delivery === null) {
    deps.logger.warn(
      `${LOG_PREFIX} recorded mapping proposal ${id} but Slack delivery is not configured, so nobody was asked to review it.`,
    );
    return;
  }

  // Narration is presentation only. The helper falls back to a code-assembled
  // sentence on a missing key, an API failure, a refusal, or a contract
  // violation, so it can never be the reason a proposal goes unsent.
  const { narration } = await deps.narrate(
    buildMappingProposalNarrationFacts(batch),
  );
  const posted = await deps.delivery.postAlert({
    text: buildMappingProposalMessage({ narration, batch }),
  });
  await deps.dao.attachSlackThread({
    incidentId: id,
    channelId: posted.channelId,
    threadTs: posted.ts,
  });
  // Only now is a human actually waiting on it. A proposal that never reached a
  // channel stays `open`, which is the honest distinction to leave in the ledger.
  await deps.dao.updateStatus({ incidentId: id, status: "proposal_pending" });
}

/**
 * Replies inside a proposal's own thread, or explains in the log why it could
 * not. Silence is the right answer when the thread is unreachable: this is only
 * used to close a proposal out, and a top-level "recaptured" for a proposal the
 * channel never saw would announce the end of something nobody knew had started.
 */
async function postIntoThread(
  deps: MappingTriageDependencies,
  incident: OpenOperationalIncident,
  text: string,
): Promise<void> {
  const { delivery } = deps;
  if (delivery === null) {
    deps.logger.warn(
      `${LOG_PREFIX} had nothing to post to for mapping proposal ${incident.id}: Slack delivery is not configured.`,
    );
    return;
  }
  if (incident.slackThreadTs === null) {
    deps.logger.warn(
      `${LOG_PREFIX} mapping proposal ${incident.id} has no Slack thread to reply in; it was never delivered.`,
    );
    return;
  }
  if (incident.slackChannelId !== delivery.channelId) {
    deps.logger.warn(
      `${LOG_PREFIX} mapping proposal ${incident.id} was posted in a different channel than alerts now post to, so its thread is unreachable.`,
    );
    return;
  }
  await delivery.postAlert({ text, threadTs: incident.slackThreadTs });
}

function describeError(error: unknown): string {
  // The class, never the message: this reaches a log, and upstream text must not
  // travel with anything this layer writes.
  return error instanceof Error ? error.constructor.name : "unknown error";
}
