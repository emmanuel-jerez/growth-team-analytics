import * as readline from "node:readline/promises";
import { pathToFileURL } from "node:url";
import { resolveIntelligemsLandingPage } from "../intelligems-url-testing/landing-page-resolver.server";
import type { IntelligemsLandingPageResolver } from "../intelligems-url-testing/landing-page-resolver.types";
import type { AppendIntelligemsResolutionObservationInput } from "../intelligems-url-testing/resolution-state.types";
import { pacificDateString } from "../time/marketplace-date.server";
import {
  fetchIntelligemsExperience,
  listIntelligemsExperiences,
  resolveIntelligemsEnv,
} from "./intelligems-client.server";
import { createIntelligemsIngestDao } from "./intelligems-dao.server";
import { normalizeDestinationUrl } from "./meta-creative-url.server";
import { truncateBytes } from "./ingest-lifecycle.server";
import type {
  IntelligemsExperience,
  IntelligemsRequestOptions,
  IntelligemsResponseEvent,
  IntelligemsRetryEvent,
  ListIntelligemsExperiencesInput,
  ResolvedIntelligemsEnv,
} from "./intelligems-client.types";
import {
  INTELLIGEMS_SOURCE,
  IntelligemsSyncError,
  type IntelligemsRateLimitLogState,
  type IntelligemsResolutionCandidate,
  type IntelligemsSnapshotRow,
  type IntelligemsSplitUrlMemberRow,
  type IntelligemsSyncBuildResult,
  type IntelligemsSyncClient,
  type RunIntelligemsSyncInput,
  type RunIntelligemsSyncResult,
  type RunIntelligemsSyncWithDefaultsInput,
} from "./intelligems-ingest.types";
import { assertProdSafety } from "./prod-safety.server";

export { createIntelligemsIngestDao } from "./intelligems-dao.server";
export {
  fetchIntelligemsExperience,
  listIntelligemsExperiences,
  resolveIntelligemsEnv,
} from "./intelligems-client.server";
export { PROD_DB_HOSTS } from "./prod-safety.server";

const ERROR_MESSAGE_MAX_BYTES = 1024;
const DEFAULT_PAGE_SIZE = 20;
const DEFAULT_MAX_PAGES = 25;
const MAX_DETAIL_FETCHES_PER_SYNC = 40;
const MAX_DETAIL_REUSE_AGE_MS = 7 * 24 * 60 * 60 * 1_000;

export function createDefaultIntelligemsSyncClient(
  env: ResolvedIntelligemsEnv,
): IntelligemsSyncClient {
  return {
    listExperiences: (input, options) =>
      listIntelligemsExperiences(env, input, options),
    fetchExperience: (experienceId, options) =>
      fetchIntelligemsExperience(env, experienceId, options),
  };
}

export async function runIntelligemsSync(
  input: RunIntelligemsSyncInput,
): Promise<RunIntelligemsSyncResult> {
  const logger = input.logger ?? console;
  const syncDate = pacificDateString(input.now);
  const window = { since: syncDate, until: syncDate };
  const { id: ingestRunId } = await input.dao.startRun({
    source: INTELLIGEMS_SOURCE,
    windowStart: window.since,
    windowEnd: window.until,
  });
  logger.log(
    `[intelligems-sync] started ingest_runs.id=${ingestRunId} source=${INTELLIGEMS_SOURCE} snapshotDate=${syncDate}`,
  );

  const rateLimitState: IntelligemsRateLimitLogState = {
    lastResponse: null,
    retryCount: 0,
  };
  const requestOptions = buildRequestOptions(
    logger,
    rateLimitState,
    input.deadlineAtMs,
  );

  try {
    const listedExperiences = await listAllExperiences({
      client: input.client,
      pageSize: input.pageSize ?? DEFAULT_PAGE_SIZE,
      maxPages: input.maxPages ?? DEFAULT_MAX_PAGES,
      requestOptions,
      logger,
    });
    logger.log(
      `[intelligems-sync] discovered ${listedExperiences.length} experiences`,
    );

    const listedExperienceIds = listedExperiences.map(
      (experience): string => experience.id,
    );
    const [storedVersionRows, storedResolutionCandidates, successfulKeys] =
      await Promise.all([
        input.dao.loadExperienceVersions(),
        input.dao.loadResolutionCandidates(listedExperienceIds),
        input.dao.loadSuccessfulLiveCaptureKeys(listedExperienceIds),
      ]);
    const storedVersions = new Map(
      storedVersionRows.map((version) => [version.experienceId, version]),
    );
    const refreshCandidates = listedExperiences
      .filter((experience) => {
        if (input.forceRefresh === true) return true;
        const storedVersion = storedVersions.get(experience.id);
        if (storedVersion === undefined) return true;
        if (storedVersion.status !== experience.status) return true;
        if (
          input.now.getTime() - storedVersion.fetchedAt.getTime() >=
          MAX_DETAIL_REUSE_AGE_MS
        ) {
          return true;
        }
        const listedTimestamp = experience.lastUpdateTs;
        if (listedTimestamp === null || listedTimestamp === undefined)
          return true;
        return storedVersion.lastUpdatedAt?.getTime() !== listedTimestamp;
      })
      .sort(
        (left, right): number =>
          detailRefreshPriority(left, storedVersions.get(left.id)?.status) -
          detailRefreshPriority(right, storedVersions.get(right.id)?.status),
      );
    const experiencesToRefresh = refreshCandidates.slice(
      0,
      MAX_DETAIL_FETCHES_PER_SYNC,
    );
    logger.log(
      `[intelligems-sync] detail fetches=${experiencesToRefresh.length}; deferred=${refreshCandidates.length - experiencesToRefresh.length}; unchanged=${listedExperiences.length - refreshCandidates.length}; forceRefresh=${input.forceRefresh === true}`,
    );

    const experiences: IntelligemsExperience[] = [];
    for (const listedExperience of experiencesToRefresh) {
      const detail = await input.client.fetchExperience(
        listedExperience.id,
        requestOptions,
      );
      experiences.push(detail.experience);
    }

    const fetchedAt = input.now;
    const builtRows = buildIntelligemsSyncRows({
      experiences,
      ingestRunId,
      fetchedAt,
    });
    const snapshots = applyListedLifecycleToSnapshots(
      builtRows.snapshots,
      listedExperiences,
    );
    const { splitUrlMembers } = builtRows;
    const sourceAsOf = latestListedUpdate(listedExperiences);
    logger.log(
      `[intelligems-sync] validated ${snapshots.length} experience snapshots and ${splitUrlMembers.length} split URL members`,
    );

    const refreshedExperienceIds = new Set(
      snapshots.map((snapshot): string => snapshot.experienceId),
    );
    const successfulCandidateKeys = new Set(
      successfulKeys.map((key): string => resolutionCandidateKey(key)),
    );
    const listedResolutionStatuses = new Map<
      string,
      IntelligemsResolutionCandidate["status"]
    >();
    for (const experience of listedExperiences) {
      if (
        experience.type === "content/url" &&
        (experience.status === "started" || experience.status === "ended")
      ) {
        listedResolutionStatuses.set(experience.id, experience.status);
      }
    }
    const resolutionCandidates = prioritizeResolutionCandidates(
      dedupeResolutionCandidates([
        ...storedResolutionCandidates.flatMap(
          (candidate): IntelligemsResolutionCandidate[] => {
            const currentStatus = listedResolutionStatuses.get(
              candidate.experienceId,
            );
            return refreshedExperienceIds.has(candidate.experienceId) ||
              currentStatus === undefined
              ? []
              : [{ ...candidate, status: currentStatus }];
          },
        ),
        ...buildResolutionCandidates(snapshots, splitUrlMembers).flatMap(
          (candidate): IntelligemsResolutionCandidate[] => {
            const currentStatus = listedResolutionStatuses.get(
              candidate.experienceId,
            );
            return currentStatus === undefined
              ? []
              : [{ ...candidate, status: currentStatus }];
          },
        ),
      ]),
      refreshedExperienceIds,
      successfulCandidateKeys,
    );
    const resolutionObservations = await captureResolutionObservations({
      candidates: resolutionCandidates,
      successfulKeys: successfulCandidateKeys,
      ingestRunId,
      observedAt: input.now,
      deadlineAtMs: input.deadlineAtMs,
      resolver: input.resolveLandingPage ?? resolveIntelligemsLandingPage,
    });
    const captureOutcomes = countCaptureOutcomes(resolutionObservations);
    logger.log(
      `[intelligems-sync] capture observations=${resolutionObservations.length}; capturedTag=${captureOutcomes.capturedTag}; blocked=${captureOutcomes.blocked}; failed=${captureOutcomes.failed}; missingLiveEvidence=${captureOutcomes.missingLiveEvidence}`,
    );

    const persisted = await input.dao.commitSuccess({
      runId: ingestRunId,
      snapshots,
      splitUrlMembers,
      seenExperienceIds: listedExperienceIds,
      resolutionObservations,
      sourceAsOf,
    });
    logger.log(
      `[intelligems-sync] ingest_runs.id=${ingestRunId} succeeded; experiencesSynced=${persisted.experienceRowsWritten}; splitUrlMembersWritten=${persisted.splitUrlMemberRowsWritten}; ${formatRateLimitState(rateLimitState)}`,
    );
    return {
      ingestRunId,
      status: "succeeded",
      window,
      experiencesSynced: persisted.experienceRowsWritten,
      splitUrlMembersWritten: persisted.splitUrlMemberRowsWritten,
      resolutionObservationsWritten: persisted.resolutionObservationRowsWritten,
      captureOutcomes,
      sourceAsOf,
    };
  } catch (error: unknown) {
    const errorMessage = tokenSafeErrorMessage(error);
    await input.dao.commitFailure({ runId: ingestRunId, errorMessage });
    logger.log(
      `[intelligems-sync] ingest_runs.id=${ingestRunId} FAILED: ${errorMessage}`,
    );
    throw new IntelligemsSyncError(
      `Intelligems sync run ${ingestRunId} failed: ${errorMessage}`,
      ingestRunId,
      error,
    );
  }
}

export async function runIntelligemsSyncWithDefaults(
  input: RunIntelligemsSyncWithDefaultsInput = {},
): Promise<RunIntelligemsSyncResult> {
  const logger = input.logger ?? console;
  const now = input.now ?? new Date();
  const syncDate = pacificDateString(now);
  const window = { since: syncDate, until: syncDate };
  const unattended =
    input.unattended ?? process.env["INGEST_PROD_UNATTENDED"] === "1";
  const resolveEnvFn = input.resolveEnv ?? resolveIntelligemsEnv;
  const loadDb =
    input.loadDb ??
    (async () => {
      const mod = await import("../db");
      return mod.db;
    });
  const env = resolveEnvFn();
  logger.log(`[intelligems-sync] using Intelligems baseUrl=${env.baseUrl}`);
  await assertProdSafety({
    databaseUrl: input.databaseUrl ?? process.env["DATABASE_URL"] ?? "",
    target: input.target ?? process.env["INGEST_TARGET"] ?? "dev",
    unattended,
    window,
    isTty: input.isTty ?? Boolean(process.stdin.isTTY),
    prompt:
      input.prompt ??
      (async (): Promise<string> => {
        throw new Error(
          "Prod safety prompt is unavailable. Call runIntelligemsSyncWithDefaults with a prompt when targeting prod from a TTY.",
        );
      }),
    log: (message: string): void => logger.log(message),
    prodCommand: "pnpm intelligems:sync:prod",
    logPrefix: "intelligems-sync",
    ...(input.prodHosts !== undefined ? { prodHosts: input.prodHosts } : {}),
  });
  const client =
    input.createClient !== undefined
      ? input.createClient(env)
      : createDefaultIntelligemsSyncClient(env);
  const dao = input.dao ?? createIntelligemsIngestDao(await loadDb());
  return runIntelligemsSync({
    dao,
    client,
    now,
    pageSize: input.pageSize,
    maxPages: input.maxPages,
    deadlineAtMs: input.deadlineAtMs,
    forceRefresh: input.forceRefresh,
    resolveLandingPage: input.resolveLandingPage,
    logger,
  });
}

function buildResolutionCandidates(
  snapshots: readonly IntelligemsSnapshotRow[],
  members: readonly IntelligemsSplitUrlMemberRow[],
): IntelligemsResolutionCandidate[] {
  const eligibleStatuses = new Map<
    string,
    IntelligemsResolutionCandidate["status"]
  >();
  for (const snapshot of snapshots) {
    if (
      snapshot.type === "content/url" &&
      (snapshot.status === "started" || snapshot.status === "ended")
    ) {
      eligibleStatuses.set(snapshot.experienceId, snapshot.status);
    }
  }

  return members.flatMap((member): IntelligemsResolutionCandidate[] => {
    const status = eligibleStatuses.get(member.experienceId);
    if (status === undefined) return [];
    return [
      {
        experienceId: member.experienceId,
        status,
        variationId: member.variationId,
        redirectId: member.redirectId,
        isControl: member.isControl,
        skip: member.skip,
        normalizedOriginUrl: member.normalizedOriginUrl,
        normalizedDestinationUrl: member.normalizedDestinationUrl,
      },
    ];
  });
}

function dedupeResolutionCandidates(
  candidates: readonly IntelligemsResolutionCandidate[],
): IntelligemsResolutionCandidate[] {
  const byKey = new Map<string, IntelligemsResolutionCandidate>();
  for (const candidate of candidates) {
    byKey.set(resolutionCandidateKey(candidate), candidate);
  }
  return [...byKey.values()];
}

function prioritizeResolutionCandidates(
  candidates: readonly IntelligemsResolutionCandidate[],
  refreshedExperienceIds: ReadonlySet<string>,
  successfulCandidateKeys: ReadonlySet<string>,
): IntelligemsResolutionCandidate[] {
  return [...candidates].sort(
    (left, right): number =>
      resolutionCapturePriority(
        left,
        refreshedExperienceIds,
        successfulCandidateKeys,
      ) -
      resolutionCapturePriority(
        right,
        refreshedExperienceIds,
        successfulCandidateKeys,
      ),
  );
}

function resolutionCapturePriority(
  candidate: IntelligemsResolutionCandidate,
  refreshedExperienceIds: ReadonlySet<string>,
  successfulCandidateKeys: ReadonlySet<string>,
): number {
  if (candidate.status !== "started") return 4;
  const refreshed = refreshedExperienceIds.has(candidate.experienceId);
  const missingSuccessfulCapture = !successfulCandidateKeys.has(
    resolutionCandidateKey(candidate),
  );
  if (refreshed && missingSuccessfulCapture) return 0;
  if (refreshed) return 1;
  if (missingSuccessfulCapture) return 2;
  return 3;
}

function applyListedLifecycleToSnapshots(
  snapshots: readonly IntelligemsSnapshotRow[],
  listedExperiences: readonly IntelligemsExperience[],
): IntelligemsSnapshotRow[] {
  const listedById = new Map(
    listedExperiences.map((experience) => [experience.id, experience]),
  );
  return snapshots.map((snapshot): IntelligemsSnapshotRow => {
    const listed = listedById.get(snapshot.experienceId);
    return listed === undefined
      ? snapshot
      : {
          ...snapshot,
          status: listed.status,
          startedAt: dateFromUnixMilliseconds(listed.startedAtTs),
          pausedAt: dateFromUnixMilliseconds(listed.pausedAtTs),
          endedAt: dateFromUnixMilliseconds(listed.endedAtTs),
          lastUpdatedAt: dateFromUnixMilliseconds(listed.lastUpdateTs),
        };
  });
}

async function captureResolutionObservations(input: {
  candidates: readonly IntelligemsResolutionCandidate[];
  successfulKeys: ReadonlySet<string>;
  ingestRunId: string;
  observedAt: Date;
  deadlineAtMs?: number | undefined;
  resolver: IntelligemsLandingPageResolver;
}): Promise<AppendIntelligemsResolutionObservationInput[]> {
  const observations: AppendIntelligemsResolutionObservationInput[] = [];
  for (const candidate of input.candidates) {
    const effectiveUrl = candidate.isControl
      ? candidate.normalizedOriginUrl
      : candidate.skip === true
        ? null
        : candidate.normalizedDestinationUrl;
    const base = {
      experienceId: candidate.experienceId,
      variationId: candidate.variationId,
      redirectId: candidate.redirectId,
      ingestRunId: input.ingestRunId,
      effectiveUrl,
      observedAt: input.observedAt,
    };

    if (candidate.status === "ended") {
      if (!input.successfulKeys.has(resolutionCandidateKey(candidate))) {
        observations.push({
          ...base,
          captureStatus: "blocked",
          liveCapture: false,
          errorCode: "missing_live_evidence",
          sanitizedEvidence: { historicalFetchProhibited: true },
        });
      }
      continue;
    }

    if (!candidate.isControl && candidate.skip === true) {
      observations.push({
        ...base,
        captureStatus: "blocked",
        liveCapture: true,
        errorCode: "skipped_redirect",
        sanitizedEvidence: { skippedRedirect: true },
      });
      continue;
    }

    if (effectiveUrl === null) {
      observations.push({
        ...base,
        captureStatus: "blocked",
        resolutionMethod: "live_http",
        liveCapture: true,
        errorCode: "missing_effective_url",
        sanitizedEvidence: { effectiveUrlAvailable: false },
      });
      continue;
    }

    const result = await input.resolver({
      effectiveUrl,
      deadlineAtMs: input.deadlineAtMs,
    });
    if (result.captureStatus === "captured_tag") {
      observations.push({
        ...base,
        captureStatus: "captured_tag",
        urlGeniusUrl: result.urlGeniusUrl,
        finalAllowedUrl: result.finalAllowedUrl,
        attributionTag: result.attributionTag,
        resolutionMethod: "live_http",
        sanitizedEvidence: result.sanitizedEvidence,
        observedAt: input.observedAt,
        liveCapture: true,
      });
    } else {
      observations.push({
        ...base,
        captureStatus: result.captureStatus,
        resolutionMethod: "live_http",
        sanitizedEvidence: result.sanitizedEvidence,
        observedAt: input.observedAt,
        liveCapture: true,
        errorCode: result.errorCode,
      });
    }
  }
  return observations;
}

function countCaptureOutcomes(
  observations: readonly AppendIntelligemsResolutionObservationInput[],
): {
  capturedTag: number;
  blocked: number;
  failed: number;
  missingLiveEvidence: number;
} {
  let capturedTag = 0;
  let blocked = 0;
  let failed = 0;
  let missingLiveEvidence = 0;
  for (const observation of observations) {
    if (observation.captureStatus === "captured_tag") capturedTag += 1;
    if (observation.captureStatus === "blocked") blocked += 1;
    if (observation.captureStatus === "failed") failed += 1;
    if (observation.errorCode === "missing_live_evidence") {
      missingLiveEvidence += 1;
    }
  }
  return { capturedTag, blocked, failed, missingLiveEvidence };
}

function resolutionCandidateKey(input: {
  experienceId: string;
  variationId: string;
  redirectId: string;
}): string {
  return `${input.experienceId}\u0000${input.variationId}\u0000${input.redirectId}`;
}

export function buildIntelligemsSyncRows(input: {
  experiences: readonly IntelligemsExperience[];
  ingestRunId: string;
  fetchedAt: Date;
}): IntelligemsSyncBuildResult {
  const snapshots: IntelligemsSnapshotRow[] = [];
  const splitUrlMembers: IntelligemsSplitUrlMemberRow[] = [];
  let sourceAsOf: Date | null = null;

  for (const experience of input.experiences) {
    const lastUpdatedAt = dateFromUnixMilliseconds(experience.lastUpdateTs);
    if (
      lastUpdatedAt !== null &&
      (sourceAsOf === null || lastUpdatedAt > sourceAsOf)
    ) {
      sourceAsOf = lastUpdatedAt;
    }

    snapshots.push({
      experienceId: experience.id,
      name: experience.name,
      type: experience.type,
      category: experience.category,
      status: experience.status,
      startedAt: dateFromUnixMilliseconds(experience.startedAtTs),
      pausedAt: dateFromUnixMilliseconds(experience.pausedAtTs),
      endedAt: dateFromUnixMilliseconds(experience.endedAtTs),
      lastUpdatedAt,
      fetchedAt: input.fetchedAt,
      rawPayload: redactSensitiveIntelligemsPayload(experience),
      syncStatus: "synced",
      syncErrorMessage: null,
      lastIngestRunId: input.ingestRunId,
    });

    for (const variation of experience.variations ?? []) {
      for (const redirect of variation.redirects ?? []) {
        const originUrl = redactSensitiveStringOrNull(
          redirect.originUrl ?? null,
        );
        const destinationUrl = redactSensitiveStringOrNull(
          redirect.destinationUrl ?? null,
        );
        splitUrlMembers.push({
          experienceId: experience.id,
          variationId: variation.id,
          redirectId: redirect.id,
          variationName: variation.name,
          isControl: variation.isControl ?? false,
          splitPercentage: decimalStringOrNull(variation.percentage),
          displayOrder: variation.order ?? null,
          redirectGroup: redirect.group ?? null,
          originUrl,
          destinationUrl,
          queryParams: redactSensitiveArray(redirect.queryParams ?? []),
          redirectType: redirect.redirectType ?? null,
          filterType: redirect.filter ?? null,
          redirectOnce: redirect.redirectOnce ?? null,
          skip: redirect.skip ?? null,
          normalizedOriginUrl: normalizeNullableDestinationUrl(originUrl),
          normalizedDestinationUrl:
            normalizeNullableDestinationUrl(destinationUrl),
          fetchedAt: input.fetchedAt,
          ingestRunId: input.ingestRunId,
        });
      }
    }
  }

  return { snapshots, splitUrlMembers, sourceAsOf };
}

export function redactSensitiveIntelligemsPayload(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((entry: unknown): unknown =>
      redactSensitiveIntelligemsPayload(entry),
    );
  }
  if (typeof value === "string") return redactSensitiveString(value);
  if (!isRecord(value)) return value;

  const redacted: Record<string, unknown> = {};
  const keyField = value["key"];
  const nameField = value["name"];
  const shouldRedactValueField =
    (typeof keyField === "string" && isSensitiveKey(keyField)) ||
    (typeof nameField === "string" && isSensitiveKey(nameField));
  for (const [key, child] of Object.entries(value)) {
    redacted[key] = isSensitiveKey(key)
      ? "[REDACTED]"
      : shouldRedactValueField && key === "value"
        ? "[REDACTED]"
        : redactSensitiveIntelligemsPayload(child);
  }
  return redacted;
}

function buildRequestOptions(
  logger: Pick<Console, "warn">,
  rateLimitState: IntelligemsRateLimitLogState,
  deadlineAtMs: number | undefined,
): IntelligemsRequestOptions {
  return {
    ...(deadlineAtMs === undefined ? {} : { deadlineAtMs }),
    onResponse: (event: IntelligemsResponseEvent): void => {
      rateLimitState.lastResponse = event;
    },
    onRetry: (event: IntelligemsRetryEvent): void => {
      rateLimitState.retryCount += 1;
      logger.warn(
        `[intelligems-sync] Intelligems request retry path=${event.path} status=${event.status} attempt=${event.attempt}/${event.maxAttempts} delayMs=${event.delayMs} retryAfter=${event.retryAfterHeader ?? "none"} rateLimitRemaining=${event.rateLimitRemaining ?? "unknown"} rateLimitReset=${event.rateLimitReset ?? "unknown"}`,
      );
    },
  };
}

async function listAllExperiences(input: {
  client: IntelligemsSyncClient;
  pageSize: number;
  maxPages: number;
  requestOptions: IntelligemsRequestOptions;
  logger: Pick<Console, "log" | "warn">;
}): Promise<IntelligemsExperience[]> {
  const experiencesById = new Map<string, IntelligemsExperience>();
  for (let page = 1; page <= input.maxPages; page += 1) {
    const listInput: ListIntelligemsExperiencesInput = {
      limit: input.pageSize,
      page,
    };
    const response = await input.client.listExperiences(
      listInput,
      input.requestOptions,
    );
    for (const experience of response.experiencesList) {
      experiencesById.set(experience.id, experience);
    }
    input.logger.log(
      `[intelligems-sync] listed page=${page} count=${response.experiencesList.length}`,
    );
    if (response.experiencesList.length < input.pageSize) break;
    if (page === input.maxPages) {
      throw new Error(
        `Intelligems sync reached maxPages=${input.maxPages} while page=${page} still returned ${response.experiencesList.length} experiences. Rerun with a higher --max-pages so the latest snapshot is not marked complete from a truncated listing.`,
      );
    }
  }
  return [...experiencesById.values()];
}

function detailRefreshPriority(
  experience: IntelligemsExperience,
  storedStatus: IntelligemsExperience["status"] | undefined,
): number {
  if (experience.type === "content/url" && experience.status === "started") {
    return storedStatus === "started" ? 1 : 0;
  }
  if (experience.status === "started") return 2;
  if (experience.type === "content/url" && experience.status === "ended") {
    return 3;
  }
  return 4;
}

function dateFromUnixMilliseconds(
  value: number | null | undefined,
): Date | null {
  if (value === null || value === undefined) return null;
  return new Date(value);
}

function latestListedUpdate(
  experiences: readonly { lastUpdateTs?: number | null | undefined }[],
): Date | null {
  let latest: number | null = null;
  for (const experience of experiences) {
    const timestamp = experience.lastUpdateTs;
    if (timestamp === null || timestamp === undefined) continue;
    if (latest === null || timestamp > latest) latest = timestamp;
  }
  return latest === null ? null : new Date(latest);
}

function decimalStringOrNull(value: number | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return value.toFixed(2);
}

function normalizeNullableDestinationUrl(value: string | null): string | null {
  if (value === null) return null;
  return normalizeDestinationUrl(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSensitiveKey(key: string): boolean {
  return /token|secret|password|authorization|auth|credentials?|jwt|session|signature|api.?key/i.test(
    key,
  );
}

function redactSensitiveArray(value: unknown[]): unknown[] {
  const redacted = redactSensitiveIntelligemsPayload(value);
  return Array.isArray(redacted) ? redacted : [];
}

function redactSensitiveStringOrNull(value: string | null): string | null {
  if (value === null) return null;
  return redactSensitiveString(value);
}

function redactSensitiveString(value: string): string {
  const redactedUrls = value.replace(
    /https?:\/\/[^\s"'<>]+/g,
    (match: string): string => redactSensitiveUrl(match) ?? match,
  );
  return redactedUrls.replace(
    /\b(token|secret|password|authorization|auth|credentials?|jwt|session|signature|api[_\-. ]?key|access[_\-. ]?token|session[_\-. ]?id|intelligems-access-token)\b(\s*[:=]\s*)([^\s,;&]+)/gi,
    (_match: string, key: string, separator: string): string =>
      `${key}${separator}[REDACTED]`,
  );
}

function redactSensitiveUrl(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }

  let changed = false;
  if (url.username.length > 0) {
    url.username = "[REDACTED]";
    changed = true;
  }
  if (url.password.length > 0) {
    url.password = "[REDACTED]";
    changed = true;
  }

  for (const key of Array.from(url.searchParams.keys())) {
    if (!isSensitiveKey(key)) continue;
    url.searchParams.set(key, "[REDACTED]");
    changed = true;
  }

  return changed ? url.toString() : value;
}

function formatRateLimitState(state: IntelligemsRateLimitLogState): string {
  const response = state.lastResponse;
  if (response === null) {
    return `rateLimitRemaining=unknown; rateLimitReset=unknown; retries=${state.retryCount}`;
  }
  return `rateLimitRemaining=${response.rateLimitRemaining ?? "unknown"}; rateLimitReset=${response.rateLimitReset ?? "unknown"}; retries=${state.retryCount}`;
}

function tokenSafeErrorMessage(error: unknown): string {
  const rawMessage = error instanceof Error ? error.message : String(error);
  return truncateBytes(
    redactSensitiveString(rawMessage),
    ERROR_MESSAGE_MAX_BYTES,
  );
}

function parseCliOptions(argv: readonly string[]): {
  pageSize: number | undefined;
  maxPages: number | undefined;
  forceRefresh: boolean;
} {
  return {
    pageSize: parsePositiveIntegerOption(argv, "--page-size"),
    maxPages: parsePositiveIntegerOption(argv, "--max-pages"),
    forceRefresh: argv.includes("--force-refresh"),
  };
}

function parsePositiveIntegerOption(
  argv: readonly string[],
  flag: string,
): number | undefined {
  const flagIndex = argv.indexOf(flag);
  if (flagIndex === -1) return undefined;
  const rawValue = argv[flagIndex + 1];
  if (rawValue === undefined) {
    throw new Error(`${flag} requires a positive integer value.`);
  }
  const value = Number.parseInt(rawValue, 10);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${flag} requires a positive integer value.`);
  }
  return value;
}

const entryArg: string | undefined = process.argv[1];
const isDirectInvocation =
  entryArg !== undefined && import.meta.url === pathToFileURL(entryArg).href;

if (isDirectInvocation) {
  void (async (): Promise<void> => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    try {
      const options = parseCliOptions(process.argv.slice(2));
      const result = await runIntelligemsSyncWithDefaults({
        ...options,
        databaseUrl: process.env["DATABASE_URL"] ?? "",
        target: process.env["INGEST_TARGET"] ?? "dev",
        unattended: process.env["INGEST_PROD_UNATTENDED"] === "1",
        isTty: Boolean(process.stdin.isTTY),
        prompt: (question) => rl.question(question),
      });
      console.log(
        `[intelligems-sync] DONE. ingest_runs.id=${result.ingestRunId} status=${result.status} experiencesSynced=${result.experiencesSynced} splitUrlMembersWritten=${result.splitUrlMembersWritten} snapshotDate=${result.window.since}`,
      );
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[intelligems-sync] failed: ${message}`);
      process.exit(1);
    } finally {
      rl.close();
    }
  })();
}
