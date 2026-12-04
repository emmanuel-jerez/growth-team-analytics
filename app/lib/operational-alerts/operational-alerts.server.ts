/**
 * The first consumer of the operational incident ledger: an interrupt channel
 * for scheduled jobs that fail.
 *
 * Everything here is orchestration. The facts come from `alert-classification`,
 * the date arithmetic from `incident-recovery`, the durable state from the
 * ledger DAO, and the sentence from the narration helper — this module only
 * decides the order and holds the two rules that matter at the seam:
 *
 * 1. **An alert never breaks the job it is reporting on.** Every exported
 *    function swallows its own failures, resolving its dependencies inside that
 *    guard rather than before it. A Slack outage, a missing token, or a ledger
 *    write that fails must not turn a recovered ingest into a failed cron
 *    response, and must not mask the original error in a failing one. The
 *    success path is the sharper edge: a throw escaping the recovery observer
 *    would land in the cron route's own catch, which would then alert that a
 *    run that succeeded had failed.
 * 2. **Recovery is settled before it is announced.** `updateStatus` refuses to
 *    move an already-terminal incident, so claiming the transition first and
 *    posting second means two overlapping runs cannot both post a recovery into
 *    the same thread. The cost is that a post which fails after the status
 *    moved leaves a settled incident with no visible reply, which is logged and
 *    is the better half of the trade.
 *
 * Alerts are an interrupt channel, so a healthy day has to produce zero
 * messages. That silence is a property of where this is called from, not of
 * anything here: the recovery observer only posts when it settles an incident
 * that was open, and nothing is open on a healthy day.
 *
 * Server-only: the ledger, the Slack token, and the Anthropic key are all
 * behind this seam.
 */

import { db } from "~/lib/db";
import { resolveOperationalAlertDelivery } from "~/lib/alert-delivery/slack-delivery.server";
import type { OperationalAlertDelivery } from "~/lib/alert-delivery/slack-delivery.server";
import { narrateIncident } from "~/lib/alert-delivery/narration.server";
import type { NarrationResult } from "~/lib/alert-delivery/narration.server";
import type { NarrationFacts } from "~/lib/alert-delivery/narration-contract";
import {
  getIngestRunWindow,
  getLatestCoveredIngestDate,
} from "~/lib/ingest/ingest-run-coverage.server";
import type { IngestWindow } from "~/lib/ingest/ingest-lifecycle.types";
import { createOperationalIncidentsDao } from "~/lib/operational-incidents/operational-incidents-dao.server";
import type {
  OpenOperationalIncident,
  OperationalIncidentsDao,
  OperationalIncidentWindow,
} from "~/lib/operational-incidents/operational-incidents.types";
import {
  extractIngestRunId,
  INGEST_ALERT_PROFILES,
  META_TOKEN_ALERT_PROFILE,
  META_TOKEN_INCIDENT_SOURCE,
  META_TOKEN_RECOVERY_OBSERVATION,
  META_TOKEN_REPEAT_OBSERVATION,
  META_TOKEN_ROTATION_ALERT_PROFILE,
  resolveFailureCategory,
} from "./alert-classification";
import type {
  AlertProfile,
  AlertingIngestSource,
} from "./alert-classification";
import {
  assessIncidentRecovery,
  buildIngestRecoveryObservation,
  buildRepeatFailureObservation,
  computeUnwrittenWindow,
} from "./incident-recovery";

const LOG_PREFIX = "[operational-alerts]";

/**
 * Every outside edge this module touches, injectable so the orchestration can
 * be tested without a database, a Slack workspace, or an API key.
 */
export interface OperationalAlertDependencies {
  dao: OperationalIncidentsDao;
  /** `null` when the Slack bot token or channel is not configured. */
  delivery: OperationalAlertDelivery | null;
  narrate: (facts: NarrationFacts) => Promise<NarrationResult>;
  getIngestRunWindow: (runId: string) => Promise<IngestWindow | null>;
  getLatestCoveredIngestDate: (source: string) => Promise<string | null>;
  logger: Pick<Console, "warn" | "error">;
}

/**
 * Built per call rather than at module load so a deployment that gains the
 * Slack token does not need a cold start to notice, and so a test that sets the
 * environment sees it.
 */
function resolveDependencies(
  overrides?: Partial<OperationalAlertDependencies>,
): OperationalAlertDependencies {
  return {
    dao: overrides?.dao ?? createOperationalIncidentsDao(db),
    delivery:
      overrides?.delivery === undefined
        ? resolveOperationalAlertDelivery()
        : overrides.delivery,
    narrate: overrides?.narrate ?? narrateIncident,
    getIngestRunWindow: overrides?.getIngestRunWindow ?? getIngestRunWindow,
    getLatestCoveredIngestDate:
      overrides?.getLatestCoveredIngestDate ?? getLatestCoveredIngestDate,
    logger: overrides?.logger ?? console,
  };
}

/**
 * Opens (or updates) an incident for a scheduled ingest that just failed.
 *
 * Called from the cron route's catch block, after the ingest has already
 * recorded its own failure in `ingest_runs`. The error is read for its shape
 * only — the run id it carries and the class of the cause — never for its
 * message, which must not reach Slack.
 */
export async function reportIngestFailure(
  input: { source: AlertingIngestSource; error: unknown },
  overrides?: Partial<OperationalAlertDependencies>,
): Promise<void> {
  const logger = overrides?.logger ?? console;
  try {
    const deps = resolveDependencies(overrides);
    const profile = INGEST_ALERT_PROFILES[input.source];
    const ingestRunId = extractIngestRunId(input.error);
    const attempted =
      ingestRunId === null ? null : await deps.getIngestRunWindow(ingestRunId);
    const window =
      attempted === null
        ? null
        : computeUnwrittenWindow({
            attempted,
            latestCoveredDate: await deps.getLatestCoveredIngestDate(
              input.source,
            ),
          });

    const existing = await findOpenIncident(deps, {
      source: input.source,
      kind: "ingest_failure",
    });
    const failureCategory = resolveFailureCategory(input.error);
    if (existing !== null) {
      await reportRepeatFailure(deps, {
        incident: existing,
        profile,
        failureCategory,
        observation: buildRepeatFailureObservation({
          label: profile.label,
          attempted,
          incidentWindow: existing.window,
        }),
      });
      return;
    }

    await raiseIncident(deps, {
      kind: "ingest_failure",
      source: input.source,
      profile,
      window,
      failureCategory,
      ...(ingestRunId === null ? {} : { ingestRunId }),
    });
  } catch (error: unknown) {
    logger.error(
      `${LOG_PREFIX} could not report the ${input.source} ingest failure: ${describeError(error)}`,
    );
  }
}

/**
 * Settles any open ingest incident whose missing dates this run has written.
 *
 * Called from the cron route's success path on every run, including the very
 * many where nothing is open and this does nothing at all.
 */
export async function observeIngestRecovery(
  input: { source: AlertingIngestSource; window: IngestWindow },
  overrides?: Partial<OperationalAlertDependencies>,
): Promise<void> {
  const logger = overrides?.logger ?? console;
  try {
    const deps = resolveDependencies(overrides);
    const profile = INGEST_ALERT_PROFILES[input.source];
    const open = await deps.dao.listOpenIncidents({
      source: input.source,
      kind: "ingest_failure",
    });

    for (const incident of open) {
      const assessment = assessIncidentRecovery({
        incidentWindow: incident.window,
        runWindow: input.window,
      });
      if (assessment.outcome === "not_yet") continue;

      // `backfill_required` is settled rather than left open because no future
      // scheduled run will ever reach the residual dates; the reply says so
      // explicitly instead of claiming a recovery that did not happen.
      const { updated } = await deps.dao.updateStatus({
        incidentId: incident.id,
        status: assessment.outcome === "recovered" ? "recovered" : "dismissed",
      });
      if (!updated) continue;

      await postIntoThread(
        deps,
        incident,
        buildIngestRecoveryObservation({
          label: profile.label,
          runWindow: input.window,
          assessment,
        }),
      );
    }
  } catch (error: unknown) {
    logger.error(
      `${LOG_PREFIX} could not observe ${input.source} ingest recovery: ${describeError(error)}`,
    );
  }
}

/**
 * Opens (or updates) an incident for a failed Meta system-user token poll.
 *
 * The token is non-expiring and manually managed, so there is no expiry event
 * to react to and this scheduled check is the only thing that notices before
 * the next Meta ingest does.
 */
export async function reportMetaTokenFailure(
  input: { error: unknown; manualRotationRequired: boolean },
  overrides?: Partial<OperationalAlertDependencies>,
): Promise<void> {
  const logger = overrides?.logger ?? console;
  try {
    const deps = resolveDependencies(overrides);
    const profile = input.manualRotationRequired
      ? META_TOKEN_ROTATION_ALERT_PROFILE
      : META_TOKEN_ALERT_PROFILE;
    const failureCategory = resolveFailureCategory(input.error);

    const existing = await findOpenIncident(deps, {
      source: META_TOKEN_INCIDENT_SOURCE,
      kind: "token_health",
    });
    if (existing !== null) {
      await reportRepeatFailure(deps, {
        incident: existing,
        profile,
        failureCategory,
        observation: META_TOKEN_REPEAT_OBSERVATION,
      });
      return;
    }

    await raiseIncident(deps, {
      kind: "token_health",
      source: META_TOKEN_INCIDENT_SOURCE,
      profile,
      window: null,
      failureCategory,
    });
  } catch (error: unknown) {
    logger.error(
      `${LOG_PREFIX} could not report the Meta token health failure: ${describeError(error)}`,
    );
  }
}

/** Settles an open token incident once the scheduled poll passes again. */
export async function observeMetaTokenRecovery(
  overrides?: Partial<OperationalAlertDependencies>,
): Promise<void> {
  const logger = overrides?.logger ?? console;
  try {
    const deps = resolveDependencies(overrides);
    const open = await deps.dao.listOpenIncidents({
      source: META_TOKEN_INCIDENT_SOURCE,
      kind: "token_health",
    });
    for (const incident of open) {
      const { updated } = await deps.dao.updateStatus({
        incidentId: incident.id,
        status: "recovered",
      });
      if (!updated) continue;
      await postIntoThread(deps, incident, META_TOKEN_RECOVERY_OBSERVATION);
    }
  } catch (error: unknown) {
    logger.error(
      `${LOG_PREFIX} could not observe Meta token health recovery: ${describeError(error)}`,
    );
  }
}

async function findOpenIncident(
  deps: OperationalAlertDependencies,
  input: { source: string; kind: "ingest_failure" | "token_health" },
): Promise<OpenOperationalIncident | null> {
  const open = await deps.dao.listOpenIncidents(input);
  // Newest first, and there should only ever be one: an ongoing outage stays a
  // single incident with a growing thread rather than a fresh alert a day.
  return open[0] ?? null;
}

async function raiseIncident(
  deps: OperationalAlertDependencies,
  input: {
    kind: "ingest_failure" | "token_health";
    source: string;
    profile: AlertProfile;
    window: OperationalIncidentWindow | null;
    failureCategory: string;
    ingestRunId?: string;
  },
): Promise<void> {
  const { profile, window } = input;

  // The ledger row is written whether or not delivery is configured. It is the
  // durable record, it costs nothing, and it means a channel provisioned later
  // starts from a true history rather than from the moment its token appeared.
  const { id } = await deps.dao.openIncident({
    kind: input.kind,
    source: input.source,
    ...(window === null ? {} : { window }),
    classification: profile.classification,
    evidence: {
      failureCategory: input.failureCategory,
      affectedSurfaces: profile.affectedSurfaces,
      ...(input.ingestRunId === undefined
        ? {}
        : { ingestRunId: input.ingestRunId }),
    },
  });

  await announceIncident(deps, {
    incidentId: id,
    source: input.source,
    profile,
    window,
    failureCategory: input.failureCategory,
  });
}

/**
 * Handles a source failing again while its incident is still open.
 *
 * Usually a reply in the incident's thread: a second top-level alert would say
 * nothing the first one did not, and the daily watchdog verdict already carries
 * "this is still broken" to the same channel.
 *
 * When that thread is not reachable, the incident is announced again from the
 * top instead. Unreachable means the opening alert never landed — Slack refused
 * it, or the process died between posting and recording the thread — or that
 * alerts have since been pointed at a different channel. Replying is impossible
 * either way, and staying quiet would be the worst outcome available: an open
 * incident is what suppresses the next top-level alert, so a single failed
 * delivery would mute this source until something else closed the incident. For
 * the Meta token, whose only closer is a successful poll, that would be
 * permanent — and a token that cannot authenticate is exactly what the poll
 * exists to announce.
 */
async function reportRepeatFailure(
  deps: OperationalAlertDependencies,
  input: {
    incident: OpenOperationalIncident;
    profile: AlertProfile;
    failureCategory: string;
    observation: string;
  },
): Promise<void> {
  const { incident, profile } = input;
  if (deps.delivery === null) {
    deps.logger.warn(
      `${LOG_PREFIX} ${incident.source} failed again while incident ${incident.id} is open, but Slack delivery is not configured.`,
    );
    return;
  }

  const threadTs = incident.slackThreadTs;
  if (
    threadTs !== null &&
    incident.slackChannelId === deps.delivery.channelId
  ) {
    await deps.delivery.postAlert({ text: input.observation, threadTs });
    return;
  }

  deps.logger.warn(
    `${LOG_PREFIX} incident ${incident.id} has no reachable Slack thread; announcing it again rather than letting ${incident.source} fall silent.`,
  );
  await announceIncident(deps, {
    incidentId: incident.id,
    source: incident.source,
    profile,
    window: incident.window,
    failureCategory: input.failureCategory,
  });
}

/**
 * Posts an incident as a new top-level alert and records the thread it landed
 * in. Narration is presentation only: it never gates the post, because the
 * helper falls back to a code-assembled sentence on any failure.
 */
async function announceIncident(
  deps: OperationalAlertDependencies,
  input: {
    incidentId: string;
    source: string;
    profile: AlertProfile;
    window: OperationalIncidentWindow | null;
    failureCategory: string;
  },
): Promise<void> {
  const { profile, window } = input;
  if (deps.delivery === null) {
    deps.logger.warn(
      `${LOG_PREFIX} recorded incident ${input.incidentId} for ${input.source} but Slack delivery is not configured, so nobody was told.`,
    );
    return;
  }

  const { narration } = await deps.narrate({
    headline: profile.headline,
    source: input.source,
    ...(window === null ? {} : { window }),
    affectedSurfaces: profile.affectedSurfaces,
    failureCategory: input.failureCategory,
  });

  const posted = await deps.delivery.postAlert({ text: narration });
  await deps.dao.attachSlackThread({
    incidentId: input.incidentId,
    channelId: posted.channelId,
    threadTs: posted.ts,
  });
}

/**
 * Replies inside a settled incident's own thread, or explains in the log why it
 * could not.
 *
 * Unlike a repeat failure, an unreachable thread here means silence and that is
 * the right answer: this is only ever used to close an incident out, and a
 * top-level "Recovered" for a failure the channel was never told about would
 * announce the end of something nobody knew had started.
 */
async function postIntoThread(
  deps: OperationalAlertDependencies,
  incident: OpenOperationalIncident,
  text: string,
): Promise<void> {
  const { delivery } = deps;
  if (delivery === null) {
    deps.logger.warn(
      `${LOG_PREFIX} had nothing to post to for incident ${incident.id}: Slack delivery is not configured.`,
    );
    return;
  }
  if (incident.slackThreadTs === null) {
    deps.logger.warn(
      `${LOG_PREFIX} incident ${incident.id} has no Slack thread to reply in; its opening alert was never delivered.`,
    );
    return;
  }
  if (incident.slackChannelId !== delivery.channelId) {
    deps.logger.warn(
      `${LOG_PREFIX} incident ${incident.id} was announced in a different channel than alerts now post to, so its thread is unreachable.`,
    );
    return;
  }
  await delivery.postAlert({ text, threadTs: incident.slackThreadTs });
}

function describeError(error: unknown): string {
  // The class, never the message: this string reaches a log, and upstream
  // error text is the one thing that must not travel with an alert. Ingest
  // `error_message` stays server-side.
  return error instanceof Error ? error.constructor.name : "unknown error";
}
