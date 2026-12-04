import type { Database } from "../db";
import type { IntelligemsLandingPageResolver } from "../intelligems-url-testing/landing-page-resolver.types";
import type { AppendIntelligemsResolutionObservationInput } from "../intelligems-url-testing/resolution-state.types";
import type { AssertProdSafetyInput } from "./amazon-ingest.types";
import type { IngestSource } from "./ingest.types";
import type {
  IntelligemsExperience,
  IntelligemsExperienceCategory,
  IntelligemsExperienceStatus,
  IntelligemsRequestOptions,
  IntelligemsResponseEvent,
  IntelligemsRetryEvent,
  ListIntelligemsExperiencesInput,
  ResolvedIntelligemsEnv,
} from "./intelligems-client.types";

export const INTELLIGEMS_SOURCE: IngestSource = "intelligems";

export interface IntelligemsSnapshotRow {
  experienceId: string;
  name: string;
  type: string;
  category: IntelligemsExperienceCategory;
  status: IntelligemsExperienceStatus;
  startedAt: Date | null;
  pausedAt: Date | null;
  endedAt: Date | null;
  lastUpdatedAt: Date | null;
  fetchedAt: Date;
  rawPayload: unknown;
  syncStatus: "synced";
  syncErrorMessage: null;
  lastIngestRunId: string;
}

export interface IntelligemsSplitUrlMemberRow {
  experienceId: string;
  variationId: string;
  redirectId: string;
  variationName: string;
  isControl: boolean;
  splitPercentage: string | null;
  displayOrder: number | null;
  redirectGroup: number | null;
  originUrl: string | null;
  destinationUrl: string | null;
  queryParams: unknown[];
  redirectType: string | null;
  filterType: string | null;
  redirectOnce: boolean | null;
  skip: boolean | null;
  normalizedOriginUrl: string | null;
  normalizedDestinationUrl: string | null;
  fetchedAt: Date;
  ingestRunId: string;
}

export interface PersistIntelligemsSnapshotsInput {
  snapshots: IntelligemsSnapshotRow[];
  splitUrlMembers: IntelligemsSplitUrlMemberRow[];
  seenExperienceIds?: string[];
  resolutionObservations?: AppendIntelligemsResolutionObservationInput[];
}

export interface IntelligemsResolutionCandidate {
  experienceId: string;
  status: "started" | "ended";
  variationId: string;
  redirectId: string;
  isControl: boolean;
  skip: boolean | null;
  normalizedOriginUrl: string | null;
  normalizedDestinationUrl: string | null;
}

export interface IntelligemsSuccessfulLiveCaptureKey {
  experienceId: string;
  variationId: string;
  redirectId: string;
}

export interface CommitIntelligemsSyncFailureInput {
  runId: string;
  errorMessage: string;
}

export interface IntelligemsIngestDao {
  loadExperienceVersions: () => Promise<
    Array<{
      experienceId: string;
      status: IntelligemsExperienceStatus;
      lastUpdatedAt: Date | null;
      fetchedAt: Date;
    }>
  >;
  loadResolutionCandidates: (
    experienceIds: readonly string[],
  ) => Promise<IntelligemsResolutionCandidate[]>;
  loadSuccessfulLiveCaptureKeys: (
    experienceIds: readonly string[],
  ) => Promise<IntelligemsSuccessfulLiveCaptureKey[]>;
  startRun: (input: {
    source: IngestSource;
    windowStart: string;
    windowEnd: string;
  }) => Promise<{ id: string }>;
  commitSuccess: (
    input: PersistIntelligemsSnapshotsInput & {
      runId: string;
      sourceAsOf: Date | null;
    },
  ) => Promise<{
    experienceRowsWritten: number;
    splitUrlMemberRowsWritten: number;
    resolutionObservationRowsWritten: number;
  }>;
  commitFailure: (input: CommitIntelligemsSyncFailureInput) => Promise<void>;
}

export interface IntelligemsSyncClient {
  listExperiences: (
    input: ListIntelligemsExperiencesInput,
    options: IntelligemsRequestOptions,
  ) => Promise<{
    experiencesList: IntelligemsExperience[];
  }>;
  fetchExperience: (
    experienceId: string,
    options: IntelligemsRequestOptions,
  ) => Promise<{ experience: IntelligemsExperience }>;
}

export interface RunIntelligemsSyncInput {
  dao: IntelligemsIngestDao;
  client: IntelligemsSyncClient;
  now: Date;
  pageSize?: number | undefined;
  maxPages?: number | undefined;
  deadlineAtMs?: number | undefined;
  forceRefresh?: boolean | undefined;
  resolveLandingPage?: IntelligemsLandingPageResolver | undefined;
  logger?: Pick<Console, "log" | "warn"> | undefined;
}

export interface RunIntelligemsSyncResult {
  ingestRunId: string;
  status: "succeeded";
  window: {
    since: string;
    until: string;
  };
  experiencesSynced: number;
  splitUrlMembersWritten: number;
  resolutionObservationsWritten: number;
  captureOutcomes: {
    capturedTag: number;
    blocked: number;
    failed: number;
    missingLiveEvidence: number;
  };
  sourceAsOf: Date | null;
}

export interface RunIntelligemsSyncWithDefaultsInput {
  databaseUrl?: string | undefined;
  target?: string | undefined;
  unattended?: boolean | undefined;
  isTty?: boolean | undefined;
  prompt?: AssertProdSafetyInput["prompt"] | undefined;
  prodHosts?: readonly string[] | undefined;
  now?: Date | undefined;
  pageSize?: number | undefined;
  maxPages?: number | undefined;
  deadlineAtMs?: number | undefined;
  forceRefresh?: boolean | undefined;
  resolveLandingPage?: IntelligemsLandingPageResolver | undefined;
  logger?: Pick<Console, "log" | "warn"> | undefined;
  resolveEnv?: (() => ResolvedIntelligemsEnv) | undefined;
  loadDb?: (() => Promise<Database>) | undefined;
  dao?: IntelligemsIngestDao | undefined;
  createClient?:
    ((env: ResolvedIntelligemsEnv) => IntelligemsSyncClient) | undefined;
}

export interface IntelligemsSyncBuildResult {
  snapshots: IntelligemsSnapshotRow[];
  splitUrlMembers: IntelligemsSplitUrlMemberRow[];
  sourceAsOf: Date | null;
}

export interface IntelligemsRateLimitLogState {
  lastResponse: IntelligemsResponseEvent | null;
  retryCount: number;
}

export class IntelligemsSyncError extends Error {
  readonly ingestRunId: string;
  override readonly cause: unknown;

  constructor(message: string, ingestRunId: string, cause: unknown) {
    super(message);
    this.name = "IntelligemsSyncError";
    this.ingestRunId = ingestRunId;
    this.cause = cause;
  }
}

export type { IntelligemsRetryEvent, IntelligemsResponseEvent };
