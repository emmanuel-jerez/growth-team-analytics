import { describe, expect, it } from "vitest";
import type { IntelligemsLandingPageResolver } from "../intelligems-url-testing/landing-page-resolver.types";
import type { AppendIntelligemsResolutionObservationInput } from "../intelligems-url-testing/resolution-state.types";
import type { IngestSource } from "./ingest.types";
import type {
  IntelligemsExperience,
  ResolvedIntelligemsEnv,
} from "./intelligems-client.types";
import {
  INTELLIGEMS_SOURCE,
  IntelligemsSyncError,
  type IntelligemsIngestDao,
  type IntelligemsResolutionCandidate,
  type IntelligemsSnapshotRow,
  type IntelligemsSuccessfulLiveCaptureKey,
  type IntelligemsSplitUrlMemberRow,
  type IntelligemsSyncClient,
} from "./intelligems-ingest.types";
import {
  buildIntelligemsSyncRows,
  runIntelligemsSync,
  runIntelligemsSyncWithDefaults,
} from "./intelligems-ingest.server";

const EXPERIENCE_ID = "123e4567-e89b-12d3-a456-426614174000";
const VARIATION_ID = "223e4567-e89b-12d3-a456-426614174000";
const REDIRECT_ID = "323e4567-e89b-12d3-a456-426614174000";
const STARTED_AT_MS = 1_783_440_000_000;
const LAST_UPDATED_AT_MS = 1_783_526_400_000;
const PROD_URL =
  "postgres://user:password@ep-example-bbbb2222-pooler.c-3.us-west-2.aws.neon.tech/db";
const DEV_URL = "postgres://user:password@dev-host.example.invalid/db";
const SILENT_LOGGER = { log: () => undefined, warn: () => undefined };
const CAPTURED_RESOLVER: IntelligemsLandingPageResolver = async () => ({
  captureStatus: "captured_tag",
  urlGeniusUrl: "https://geni.us/test-arm",
  finalAllowedUrl: "https://www.amazon.com/dp/TEST?maas=maas_adg_test_arm",
  attributionTag: "maas_adg_test_arm",
  sanitizedEvidence: { supportedLinkCount: 1 },
  errorCode: null,
});

interface FakeDao extends IntelligemsIngestDao {
  started: Array<{
    source: IngestSource;
    windowStart: string;
    windowEnd: string;
  }>;
  successes: Array<{ runId: string; rowsWritten: number }>;
  failures: Array<{ runId: string; errorMessage: string }>;
  committedSeenExperienceIds: string[];
  committedSnapshots: IntelligemsSnapshotRow[];
  committedResolutionObservations: AppendIntelligemsResolutionObservationInput[];
  resolutionCandidates: IntelligemsResolutionCandidate[];
  successfulLiveCaptureKeys: IntelligemsSuccessfulLiveCaptureKey[];
}

function buildExperience(
  overrides: Partial<IntelligemsExperience> = {},
): IntelligemsExperience {
  return {
    id: EXPERIENCE_ID,
    name: "NC URL Test",
    type: "content/url",
    category: "experiment",
    status: "started",
    startedAtTs: STARTED_AT_MS,
    pausedAtTs: null,
    endedAtTs: null,
    lastUpdateTs: LAST_UPDATED_AT_MS,
    variations: [
      {
        id: VARIATION_ID,
        experienceId: EXPERIENCE_ID,
        name: "Variant",
        percentage: 50,
        isControl: false,
        order: 2,
        redirects: [
          {
            id: REDIRECT_ID,
            variationId: VARIATION_ID,
            group: 1,
            originUrl: "https://amazon.beautyco.example/nc10",
            destinationUrl: "https://amazon.beautyco.example/nc10-v2",
            queryParams: [{ key: "utm_source", value: "meta" }],
            skip: false,
            redirectOnce: true,
            filter: "matchesExactly",
            redirectType: "fullReplacement",
          },
        ],
      },
    ],
    experienceIntegrations: [
      {
        integration: {
          apis: [{ accessToken: "nested-secret-token" }],
        },
      },
    ],
    ...overrides,
  };
}

function createFakeDao(): FakeDao {
  const dao: FakeDao = {
    started: [],
    successes: [],
    failures: [],
    committedSeenExperienceIds: [],
    committedSnapshots: [],
    committedResolutionObservations: [],
    resolutionCandidates: [],
    successfulLiveCaptureKeys: [],
    async loadExperienceVersions() {
      return [];
    },
    async loadResolutionCandidates() {
      return dao.resolutionCandidates;
    },
    async loadSuccessfulLiveCaptureKeys() {
      return dao.successfulLiveCaptureKeys;
    },
    async startRun(input) {
      dao.started.push(input);
      return { id: "run-123" };
    },
    async commitSuccess(input) {
      dao.committedSeenExperienceIds = input.seenExperienceIds ?? [];
      dao.committedSnapshots = input.snapshots;
      dao.committedResolutionObservations = input.resolutionObservations ?? [];
      const rowsWritten =
        input.snapshots.length +
        input.splitUrlMembers.length +
        dao.committedResolutionObservations.length;
      dao.successes.push({
        runId: input.runId,
        rowsWritten,
      });
      return {
        experienceRowsWritten: input.snapshots.length,
        splitUrlMemberRowsWritten: input.splitUrlMembers.length,
        resolutionObservationRowsWritten:
          dao.committedResolutionObservations.length,
      };
    },
    async commitFailure(input) {
      dao.failures.push(input);
    },
  };
  return dao;
}

function createClient(
  experiences: IntelligemsExperience[],
): IntelligemsSyncClient {
  return {
    async listExperiences(input) {
      const page = input.page ?? 1;
      const limit = input.limit ?? 20;
      const start = (page - 1) * limit;
      const pageExperiences = experiences.slice(start, start + limit);
      return {
        experiencesList: pageExperiences,
      };
    },
    async fetchExperience(experienceId) {
      const experience = experiences.find(
        (candidate: IntelligemsExperience): boolean =>
          candidate.id === experienceId,
      );
      if (experience === undefined) {
        throw new Error(`Missing fake experience ${experienceId}`);
      }
      return { experience };
    },
  };
}

function fakeEnv(): ResolvedIntelligemsEnv {
  return {
    baseUrl: "https://api.intelligems.io",
    accessToken: "test-token",
  };
}

function failingPrompt(): () => Promise<string> {
  return async () => {
    throw new Error("prompt should not be called in unattended mode");
  };
}

describe("buildIntelligemsSyncRows", () => {
  it("builds sanitized snapshots and flattened split URL members", () => {
    const fetchedAt = new Date("2026-07-07T12:00:00.000Z");
    const result = buildIntelligemsSyncRows({
      experiences: [buildExperience()],
      ingestRunId: "run-123",
      fetchedAt,
    });

    expect(result.sourceAsOf).toEqual(new Date(LAST_UPDATED_AT_MS));
    expect(result.snapshots).toHaveLength(1);
    const snapshot: IntelligemsSnapshotRow | undefined = result.snapshots[0];
    expect(snapshot?.experienceId).toBe(EXPERIENCE_ID);
    expect(snapshot?.startedAt).toEqual(new Date(STARTED_AT_MS));
    expect(JSON.stringify(snapshot?.rawPayload)).not.toContain(
      "nested-secret-token",
    );
    expect(JSON.stringify(snapshot?.rawPayload)).toContain("[REDACTED]");

    const member: IntelligemsSplitUrlMemberRow | undefined =
      result.splitUrlMembers[0];
    expect(member).toEqual({
      experienceId: EXPERIENCE_ID,
      variationId: VARIATION_ID,
      redirectId: REDIRECT_ID,
      variationName: "Variant",
      isControl: false,
      splitPercentage: "50.00",
      displayOrder: 2,
      redirectGroup: 1,
      originUrl: "https://amazon.beautyco.example/nc10",
      destinationUrl: "https://amazon.beautyco.example/nc10-v2",
      queryParams: [{ key: "utm_source", value: "meta" }],
      redirectType: "fullReplacement",
      filterType: "matchesExactly",
      redirectOnce: true,
      skip: false,
      normalizedOriginUrl: "https://amazon.beautyco.example/nc10",
      normalizedDestinationUrl: "https://amazon.beautyco.example/nc10-v2",
      fetchedAt,
      ingestRunId: "run-123",
    });
  });

  it("redacts sensitive key-value pairs and URL query params before persistence", () => {
    const fetchedAt = new Date("2026-07-07T12:00:00.000Z");
    const result = buildIntelligemsSyncRows({
      experiences: [
        buildExperience({
          variations: [
            {
              id: VARIATION_ID,
              experienceId: EXPERIENCE_ID,
              name: "Variant",
              percentage: 50,
              isControl: false,
              order: 2,
              redirects: [
                {
                  id: REDIRECT_ID,
                  variationId: VARIATION_ID,
                  group: 1,
                  originUrl:
                    "https://amazon.beautyco.example/nc10?access_token=origin-secret&session_id=session-secret&utm_source=meta",
                  destinationUrl:
                    "https://amazon.beautyco.example/nc10-v2?api_key=destination-secret&signature=signature-secret",
                  queryParams: [
                    { key: "token", value: "query-param-secret" },
                    {
                      key: "custom",
                      name: "credential",
                      value: "credential-secret",
                    },
                    { key: "utm_source", value: "meta" },
                  ],
                  skip: false,
                  redirectOnce: true,
                  filter: "matchesExactly",
                  redirectType: "fullReplacement",
                },
              ],
            },
          ],
        }),
      ],
      ingestRunId: "run-123",
      fetchedAt,
    });

    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain("origin-secret");
    expect(serialized).not.toContain("session-secret");
    expect(serialized).not.toContain("destination-secret");
    expect(serialized).not.toContain("signature-secret");
    expect(serialized).not.toContain("query-param-secret");
    expect(serialized).not.toContain("credential-secret");
    expect(serialized).toContain("REDACTED");
    expect(result.splitUrlMembers[0]?.queryParams).toEqual([
      { key: "token", value: "[REDACTED]" },
      { key: "custom", name: "credential", value: "[REDACTED]" },
      { key: "utm_source", value: "meta" },
    ]);
    expect(result.splitUrlMembers[0]?.normalizedOriginUrl).toBe(
      "https://amazon.beautyco.example/nc10",
    );
    expect(result.splitUrlMembers[0]?.normalizedDestinationUrl).toBe(
      "https://amazon.beautyco.example/nc10-v2",
    );
  });
});

describe("runIntelligemsSync", () => {
  it("lists, fetches, persists, and commits a successful run", async () => {
    const dao = createFakeDao();
    const now = new Date("2026-07-07T19:00:00.000Z");
    const result = await runIntelligemsSync({
      dao,
      client: createClient([buildExperience()]),
      now,
      pageSize: 20,
      resolveLandingPage: CAPTURED_RESOLVER,
      logger: { log: () => undefined, warn: () => undefined },
    });

    expect(result.status).toBe("succeeded");
    expect(result.experiencesSynced).toBe(1);
    expect(result.splitUrlMembersWritten).toBe(1);
    expect(dao.started).toEqual([
      {
        source: INTELLIGEMS_SOURCE,
        windowStart: "2026-07-07",
        windowEnd: "2026-07-07",
      },
    ]);
    expect(result.resolutionObservationsWritten).toBe(1);
    expect(result.captureOutcomes.capturedTag).toBe(1);
    expect(dao.successes).toEqual([{ runId: "run-123", rowsWritten: 3 }]);
    expect(dao.failures).toEqual([]);
  });

  it("uses a skipped control's normalized origin as its live effective URL", async () => {
    const dao = createFakeDao();
    const effectiveUrls: string[] = [];
    const resolver: IntelligemsLandingPageResolver = async (input) => {
      effectiveUrls.push(input.effectiveUrl);
      return CAPTURED_RESOLVER(input);
    };
    const control = buildExperience({
      variations: [
        {
          id: VARIATION_ID,
          experienceId: EXPERIENCE_ID,
          name: "Control",
          percentage: 50,
          isControl: true,
          order: 1,
          redirects: [
            {
              id: REDIRECT_ID,
              variationId: VARIATION_ID,
              group: 1,
              originUrl: "https://amazon.beautyco.example/eye-gel-control",
              destinationUrl: null,
              queryParams: [],
              skip: true,
              redirectOnce: true,
              filter: "matchesExactly",
              redirectType: "fullReplacement",
            },
          ],
        },
      ],
    });

    const result = await runIntelligemsSync({
      dao,
      client: createClient([control]),
      now: new Date("2026-07-07T19:00:00.000Z"),
      resolveLandingPage: resolver,
      logger: SILENT_LOGGER,
    });

    expect(effectiveUrls).toEqual([
      "https://amazon.beautyco.example/eye-gel-control",
    ]);
    expect(result.captureOutcomes).toEqual({
      capturedTag: 1,
      blocked: 0,
      failed: 0,
      missingLiveEvidence: 0,
    });
    expect(dao.committedResolutionObservations[0]).toMatchObject({
      effectiveUrl: "https://amazon.beautyco.example/eye-gel-control",
      captureStatus: "captured_tag",
      liveCapture: true,
    });
  });

  it("blocks a skipped non-control without fetching its configured destination", async () => {
    const dao = createFakeDao();
    const skippedVariant = buildExperience({
      variations: [
        {
          id: VARIATION_ID,
          experienceId: EXPERIENCE_ID,
          name: "Skipped variant",
          percentage: 50,
          isControl: false,
          order: 2,
          redirects: [
            {
              id: REDIRECT_ID,
              variationId: VARIATION_ID,
              group: 1,
              originUrl: "https://amazon.beautyco.example/eye-gel-control",
              destinationUrl: "https://amazon.beautyco.example/eye-gel-skipped",
              queryParams: [],
              skip: true,
              redirectOnce: true,
              filter: "matchesExactly",
              redirectType: "fullReplacement",
            },
          ],
        },
      ],
    });
    let resolverCalled = false;

    const result = await runIntelligemsSync({
      dao,
      client: createClient([skippedVariant]),
      now: new Date("2026-07-07T19:00:00.000Z"),
      resolveLandingPage: async () => {
        resolverCalled = true;
        return CAPTURED_RESOLVER({
          effectiveUrl: "https://amazon.beautyco.example/unreachable",
        });
      },
      logger: SILENT_LOGGER,
    });

    expect(resolverCalled).toBe(false);
    expect(result.captureOutcomes).toEqual({
      capturedTag: 0,
      blocked: 1,
      failed: 0,
      missingLiveEvidence: 0,
    });
    expect(dao.committedResolutionObservations[0]).toMatchObject({
      effectiveUrl: null,
      captureStatus: "blocked",
      liveCapture: true,
      errorCode: "skipped_redirect",
      sanitizedEvidence: { skippedRedirect: true },
    });
  });

  it("captures unchanged stored live members on every sync", async () => {
    const dao = createFakeDao();
    dao.loadExperienceVersions = async () => [
      {
        experienceId: EXPERIENCE_ID,
        status: "started",
        lastUpdatedAt: new Date(LAST_UPDATED_AT_MS),
        fetchedAt: new Date("2026-07-07T18:00:00.000Z"),
      },
    ];
    dao.resolutionCandidates = [
      {
        experienceId: EXPERIENCE_ID,
        status: "started",
        variationId: VARIATION_ID,
        redirectId: REDIRECT_ID,
        isControl: false,
        skip: false,
        normalizedOriginUrl: "https://amazon.beautyco.example/eye-gel-control",
        normalizedDestinationUrl: "https://amazon.beautyco.example/eye-gel-variant",
      },
    ];
    const effectiveUrls: string[] = [];

    const result = await runIntelligemsSync({
      dao,
      client: createClient([buildExperience()]),
      now: new Date("2026-07-07T19:00:00.000Z"),
      resolveLandingPage: async (input) => {
        effectiveUrls.push(input.effectiveUrl);
        return CAPTURED_RESOLVER(input);
      },
      logger: SILENT_LOGGER,
    });

    expect(result.experiencesSynced).toBe(0);
    expect(result.resolutionObservationsWritten).toBe(1);
    expect(effectiveUrls).toEqual([
      "https://amazon.beautyco.example/eye-gel-variant",
    ]);
  });

  it("captures a newly refreshed start before an unchanged member can consume the shared deadline budget", async () => {
    const dao = createFakeDao();
    const newlyStartedExperienceId = "423e4567-e89b-12d3-a456-426614174000";
    const storedDestinationUrl =
      "https://amazon.beautyco.example/slow-stored-variant";
    const refreshedDestinationUrl = "https://amazon.beautyco.example/nc10-v2";
    dao.loadExperienceVersions = async () => [
      {
        experienceId: EXPERIENCE_ID,
        status: "started",
        lastUpdatedAt: new Date(LAST_UPDATED_AT_MS),
        fetchedAt: new Date("2026-07-07T18:00:00.000Z"),
      },
    ];
    dao.resolutionCandidates = [
      {
        experienceId: EXPERIENCE_ID,
        status: "started",
        variationId: VARIATION_ID,
        redirectId: REDIRECT_ID,
        isControl: false,
        skip: false,
        normalizedOriginUrl: "https://amazon.beautyco.example/slow-stored-control",
        normalizedDestinationUrl: storedDestinationUrl,
      },
    ];
    dao.successfulLiveCaptureKeys = [
      {
        experienceId: EXPERIENCE_ID,
        variationId: VARIATION_ID,
        redirectId: REDIRECT_ID,
      },
    ];
    const attemptedUrls: string[] = [];
    let deadlineBudgetAvailable = true;

    const result = await runIntelligemsSync({
      dao,
      client: createClient([
        buildExperience(),
        buildExperience({ id: newlyStartedExperienceId }),
      ]),
      now: new Date("2026-07-07T19:00:00.000Z"),
      deadlineAtMs: 1_783_526_500_000,
      resolveLandingPage: async (input) => {
        attemptedUrls.push(input.effectiveUrl);
        if (input.effectiveUrl === storedDestinationUrl) {
          deadlineBudgetAvailable = false;
          return {
            captureStatus: "failed",
            urlGeniusUrl: null,
            finalAllowedUrl: null,
            attributionTag: null,
            sanitizedEvidence: { redirectCount: 1 },
            errorCode: "timeout",
          };
        }
        if (!deadlineBudgetAvailable) {
          return {
            captureStatus: "failed",
            urlGeniusUrl: null,
            finalAllowedUrl: null,
            attributionTag: null,
            sanitizedEvidence: { redirectCount: 0 },
            errorCode: "timeout",
          };
        }
        return CAPTURED_RESOLVER(input);
      },
      logger: SILENT_LOGGER,
    });

    expect(attemptedUrls).toEqual([
      refreshedDestinationUrl,
      storedDestinationUrl,
    ]);
    expect(result.captureOutcomes).toMatchObject({
      capturedTag: 1,
      failed: 1,
    });
    expect(dao.committedResolutionObservations[0]).toMatchObject({
      experienceId: newlyStartedExperienceId,
      captureStatus: "captured_tag",
    });
  });

  it("never fetches ended members and records missing live evidence", async () => {
    const dao = createFakeDao();
    let resolverCalled = false;
    const ended = buildExperience({
      status: "ended",
      endedAtTs: LAST_UPDATED_AT_MS,
    });

    const result = await runIntelligemsSync({
      dao,
      client: createClient([ended]),
      now: new Date("2026-07-07T19:00:00.000Z"),
      resolveLandingPage: async () => {
        resolverCalled = true;
        return CAPTURED_RESOLVER({
          effectiveUrl: "https://amazon.beautyco.example/unreachable",
        });
      },
      logger: SILENT_LOGGER,
    });

    expect(resolverCalled).toBe(false);
    expect(result.status).toBe("succeeded");
    expect(result.captureOutcomes).toEqual({
      capturedTag: 0,
      blocked: 1,
      failed: 0,
      missingLiveEvidence: 1,
    });
    expect(dao.committedResolutionObservations[0]).toMatchObject({
      captureStatus: "blocked",
      liveCapture: false,
      errorCode: "missing_live_evidence",
      sanitizedEvidence: { historicalFetchProhibited: true },
    });
    expect(dao.committedSnapshots[0]).toMatchObject({
      status: "ended",
      endedAt: new Date(LAST_UPDATED_AT_MS),
    });
  });

  it("uses current list status to prohibit fetching a stale stored live member", async () => {
    const dao = createFakeDao();
    dao.loadExperienceVersions = async () => [
      {
        experienceId: EXPERIENCE_ID,
        status: "started",
        lastUpdatedAt: new Date(LAST_UPDATED_AT_MS),
        fetchedAt: new Date("2026-07-07T18:00:00.000Z"),
      },
    ];
    dao.resolutionCandidates = [
      {
        experienceId: EXPERIENCE_ID,
        status: "started",
        variationId: VARIATION_ID,
        redirectId: REDIRECT_ID,
        isControl: false,
        skip: false,
        normalizedOriginUrl: "https://amazon.beautyco.example/control",
        normalizedDestinationUrl: "https://amazon.beautyco.example/variant",
      },
    ];
    let resolverCalled = false;

    const result = await runIntelligemsSync({
      dao,
      client: createClient([
        buildExperience({
          status: "ended",
          endedAtTs: LAST_UPDATED_AT_MS,
        }),
      ]),
      now: new Date("2026-07-07T19:00:00.000Z"),
      resolveLandingPage: async () => {
        resolverCalled = true;
        return CAPTURED_RESOLVER({
          effectiveUrl: "https://amazon.beautyco.example/unreachable",
        });
      },
      logger: SILENT_LOGGER,
    });

    expect(result.experiencesSynced).toBe(1);
    expect(resolverCalled).toBe(false);
    expect(result.captureOutcomes.missingLiveEvidence).toBe(1);
  });

  it("uses ended list status when refreshed detail still reports started", async () => {
    const dao = createFakeDao();
    const listedEnded = buildExperience({
      status: "ended",
      endedAtTs: LAST_UPDATED_AT_MS,
    });
    const staleStartedDetail = buildExperience({
      status: "started",
      endedAtTs: null,
    });
    let resolverCalled = false;

    const result = await runIntelligemsSync({
      dao,
      client: {
        async listExperiences() {
          return { experiencesList: [listedEnded] };
        },
        async fetchExperience() {
          return { experience: staleStartedDetail };
        },
      },
      now: new Date("2026-07-07T19:00:00.000Z"),
      resolveLandingPage: async () => {
        resolverCalled = true;
        return CAPTURED_RESOLVER({
          effectiveUrl: "https://amazon.beautyco.example/unreachable",
        });
      },
      logger: SILENT_LOGGER,
    });

    expect(result.experiencesSynced).toBe(1);
    expect(resolverCalled).toBe(false);
    expect(result.captureOutcomes).toEqual({
      capturedTag: 0,
      blocked: 1,
      failed: 0,
      missingLiveEvidence: 1,
    });
    expect(dao.committedResolutionObservations[0]).toMatchObject({
      captureStatus: "blocked",
      liveCapture: false,
      errorCode: "missing_live_evidence",
      sanitizedEvidence: { historicalFetchProhibited: true },
    });
    expect(dao.committedSnapshots[0]).toMatchObject({
      status: "ended",
      endedAt: new Date(LAST_UPDATED_AT_MS),
    });
  });

  it("does not turn a member resolver failure into a raw sync failure", async () => {
    const dao = createFakeDao();

    const result = await runIntelligemsSync({
      dao,
      client: createClient([buildExperience()]),
      now: new Date("2026-07-07T19:00:00.000Z"),
      resolveLandingPage: async () => ({
        captureStatus: "failed",
        urlGeniusUrl: null,
        finalAllowedUrl: null,
        attributionTag: null,
        sanitizedEvidence: { landingStatus: 404 },
        errorCode: "http_error",
      }),
      logger: SILENT_LOGGER,
    });

    expect(result.status).toBe("succeeded");
    expect(result.captureOutcomes.failed).toBe(1);
    expect(dao.failures).toEqual([]);
    expect(dao.committedResolutionObservations[0]).toMatchObject({
      captureStatus: "failed",
      errorCode: "http_error",
    });
  });

  it("bounds detail refreshes and prioritizes a newly started URL test", async () => {
    const dao = createFakeDao();
    const staleStartedExperiences = Array.from(
      { length: 40 },
      (_unused, index) =>
        buildExperience({
          id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
          status: "started",
        }),
    );
    dao.loadExperienceVersions = async () =>
      staleStartedExperiences.map((experience) => ({
        experienceId: experience.id,
        status: "started",
        lastUpdatedAt: new Date(LAST_UPDATED_AT_MS),
        fetchedAt: new Date("2026-06-30T18:59:59.999Z"),
      }));
    const newlyStartedExperienceId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
    const client = createClient([
      ...staleStartedExperiences,
      buildExperience({
        id: newlyStartedExperienceId,
        status: "started",
      }),
    ]);
    const fetchedIds: string[] = [];
    const originalFetchExperience = client.fetchExperience;
    client.fetchExperience = async (experienceId, options) => {
      fetchedIds.push(experienceId);
      return originalFetchExperience(experienceId, options);
    };

    const result = await runIntelligemsSync({
      dao,
      client,
      now: new Date("2026-07-07T19:00:00.000Z"),
      resolveLandingPage: CAPTURED_RESOLVER,
      logger: SILENT_LOGGER,
    });

    expect(fetchedIds).toHaveLength(40);
    expect(fetchedIds[0]).toBe(newlyStartedExperienceId);
    expect(fetchedIds).not.toContain(staleStartedExperiences[39]?.id);
    expect(result.experiencesSynced).toBe(40);
    expect(result.captureOutcomes.capturedTag).toBe(40);
  });

  it("marks the ingest run failed when detail fetch fails", async () => {
    const dao = createFakeDao();
    const client: IntelligemsSyncClient = {
      async listExperiences() {
        return { experiencesList: [buildExperience()] };
      },
      async fetchExperience() {
        throw new Error("detail failed");
      },
    };

    await expect(
      runIntelligemsSync({
        dao,
        client,
        now: new Date("2026-07-07T19:00:00.000Z"),
        resolveLandingPage: CAPTURED_RESOLVER,
        logger: { log: () => undefined, warn: () => undefined },
      }),
    ).rejects.toThrow(IntelligemsSyncError);

    expect(dao.successes).toEqual([]);
    expect(dao.failures).toEqual([
      { runId: "run-123", errorMessage: "detail failed" },
    ]);
  });

  it("skips detail fetches when the validated list timestamp is unchanged", async () => {
    const dao = createFakeDao();
    dao.loadExperienceVersions = async () => [
      {
        experienceId: EXPERIENCE_ID,
        status: "started",
        lastUpdatedAt: new Date(LAST_UPDATED_AT_MS),
        fetchedAt: new Date("2026-07-07T18:00:00.000Z"),
      },
    ];
    const client = createClient([buildExperience()]);
    let detailFetches = 0;
    const originalFetchExperience = client.fetchExperience;
    client.fetchExperience = async (experienceId, options) => {
      detailFetches += 1;
      return originalFetchExperience(experienceId, options);
    };

    const result = await runIntelligemsSync({
      dao,
      client,
      now: new Date("2026-07-07T19:00:00.000Z"),
      resolveLandingPage: CAPTURED_RESOLVER,
      logger: { log: () => undefined, warn: () => undefined },
    });

    expect(detailFetches).toBe(0);
    expect(result.experiencesSynced).toBe(0);
    expect(result.sourceAsOf).toEqual(new Date(LAST_UPDATED_AT_MS));
    expect(dao.committedSeenExperienceIds).toEqual([EXPERIENCE_ID]);
  });

  it("refreshes and captures a lifecycle transition with an unchanged timestamp", async () => {
    const dao = createFakeDao();
    dao.loadExperienceVersions = async () => [
      {
        experienceId: EXPERIENCE_ID,
        status: "paused",
        lastUpdatedAt: new Date(LAST_UPDATED_AT_MS),
        fetchedAt: new Date("2026-07-07T18:00:00.000Z"),
      },
    ];
    const client = createClient([buildExperience({ status: "started" })]);
    let detailFetches = 0;
    const effectiveUrls: string[] = [];
    const originalFetchExperience = client.fetchExperience;
    client.fetchExperience = async (experienceId, options) => {
      detailFetches += 1;
      return originalFetchExperience(experienceId, options);
    };

    const result = await runIntelligemsSync({
      dao,
      client,
      now: new Date("2026-07-07T19:00:00.000Z"),
      resolveLandingPage: async (input) => {
        effectiveUrls.push(input.effectiveUrl);
        return CAPTURED_RESOLVER(input);
      },
      logger: SILENT_LOGGER,
    });

    expect(detailFetches).toBe(1);
    expect(effectiveUrls).toEqual(["https://amazon.beautyco.example/nc10-v2"]);
    expect(result.captureOutcomes.capturedTag).toBe(1);
    expect(dao.committedSnapshots[0]?.status).toBe("started");
  });

  it("force-refreshes details even when list timestamps are unchanged", async () => {
    const dao = createFakeDao();
    dao.loadExperienceVersions = async () => [
      {
        experienceId: EXPERIENCE_ID,
        status: "started",
        lastUpdatedAt: new Date(LAST_UPDATED_AT_MS),
        fetchedAt: new Date("2026-07-07T18:00:00.000Z"),
      },
    ];
    const client = createClient([buildExperience()]);
    let detailFetches = 0;
    const originalFetchExperience = client.fetchExperience;
    client.fetchExperience = async (experienceId, options) => {
      detailFetches += 1;
      return originalFetchExperience(experienceId, options);
    };

    await runIntelligemsSync({
      dao,
      client,
      now: new Date("2026-07-07T19:00:00.000Z"),
      forceRefresh: true,
      resolveLandingPage: CAPTURED_RESOLVER,
      logger: { log: () => undefined, warn: () => undefined },
    });

    expect(detailFetches).toBe(1);
  });

  it("refreshes details when the list timestamp is missing", async () => {
    const dao = createFakeDao();
    dao.loadExperienceVersions = async () => [
      {
        experienceId: EXPERIENCE_ID,
        status: "started",
        lastUpdatedAt: new Date(LAST_UPDATED_AT_MS),
        fetchedAt: new Date("2026-07-07T18:00:00.000Z"),
      },
    ];
    const experience = buildExperience({ lastUpdateTs: null });
    const client = createClient([experience]);
    let detailFetches = 0;
    const originalFetchExperience = client.fetchExperience;
    client.fetchExperience = async (experienceId, options) => {
      detailFetches += 1;
      return originalFetchExperience(experienceId, options);
    };

    await runIntelligemsSync({
      dao,
      client,
      now: new Date("2026-07-07T19:00:00.000Z"),
      resolveLandingPage: CAPTURED_RESOLVER,
      logger: { log: () => undefined, warn: () => undefined },
    });

    expect(detailFetches).toBe(1);
  });

  it("refreshes details after the maximum reuse age", async () => {
    const dao = createFakeDao();
    dao.loadExperienceVersions = async () => [
      {
        experienceId: EXPERIENCE_ID,
        status: "started",
        lastUpdatedAt: new Date(LAST_UPDATED_AT_MS),
        fetchedAt: new Date("2026-06-30T18:59:59.999Z"),
      },
    ];
    const client = createClient([buildExperience()]);
    let detailFetches = 0;
    const originalFetchExperience = client.fetchExperience;
    client.fetchExperience = async (experienceId, options) => {
      detailFetches += 1;
      return originalFetchExperience(experienceId, options);
    };

    await runIntelligemsSync({
      dao,
      client,
      now: new Date("2026-07-07T19:00:00.000Z"),
      resolveLandingPage: CAPTURED_RESOLVER,
      logger: { log: () => undefined, warn: () => undefined },
    });

    expect(detailFetches).toBe(1);
  });

  it("persists every listed id across pages when only some details refresh", async () => {
    const refreshedExperienceId = "423e4567-e89b-12d3-a456-426614174000";
    const dao = createFakeDao();
    dao.loadExperienceVersions = async () => [
      {
        experienceId: EXPERIENCE_ID,
        status: "started",
        lastUpdatedAt: new Date(LAST_UPDATED_AT_MS),
        fetchedAt: new Date("2026-07-07T18:00:00.000Z"),
      },
    ];
    const client = createClient([
      buildExperience(),
      buildExperience({ id: refreshedExperienceId }),
    ]);
    const fetchedIds: string[] = [];
    const originalFetchExperience = client.fetchExperience;
    client.fetchExperience = async (experienceId, options) => {
      fetchedIds.push(experienceId);
      return originalFetchExperience(experienceId, options);
    };

    await runIntelligemsSync({
      dao,
      client,
      now: new Date("2026-07-07T19:00:00.000Z"),
      pageSize: 1,
      resolveLandingPage: CAPTURED_RESOLVER,
      logger: { log: () => undefined, warn: () => undefined },
    });

    expect(fetchedIds).toEqual([refreshedExperienceId]);
    expect(dao.committedSeenExperienceIds).toEqual([
      EXPERIENCE_ID,
      refreshedExperienceId,
    ]);
  });

  it.each([200, 201])(
    "completes the scheduled-default listing at %i experiences",
    async (experienceCount) => {
      const dao = createFakeDao();
      const experiences = Array.from(
        { length: experienceCount },
        (_value, index) =>
          buildExperience({
            id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
          }),
      );
      const client = createClient(experiences);
      let listRequests = 0;
      let detailFetches = 0;
      const originalListExperiences = client.listExperiences;
      const originalFetchExperience = client.fetchExperience;
      client.listExperiences = async (input, options) => {
        listRequests += 1;
        return originalListExperiences(input, options);
      };
      client.fetchExperience = async (experienceId, options) => {
        detailFetches += 1;
        return originalFetchExperience(experienceId, options);
      };

      const result = await runIntelligemsSync({
        dao,
        client,
        now: new Date("2026-07-07T19:00:00.000Z"),
        resolveLandingPage: CAPTURED_RESOLVER,
        logger: SILENT_LOGGER,
      });

      expect(result.status).toBe("succeeded");
      expect(listRequests).toBe(11);
      expect(detailFetches).toBe(40);
      expect(result.experiencesSynced).toBe(40);
      expect(result.resolutionObservationsWritten).toBe(40);
      expect(dao.committedSeenExperienceIds).toHaveLength(experienceCount);
    },
  );

  it("redacts sensitive failure details before persisting or logging", async () => {
    const dao = createFakeDao();
    const logs: string[] = [];
    const client: IntelligemsSyncClient = {
      async listExperiences() {
        return { experiencesList: [buildExperience()] };
      },
      async fetchExperience() {
        throw new Error(
          "upstream failed access_token=body-secret https://example.test/path?api_key=url-secret",
        );
      },
    };

    await expect(
      runIntelligemsSync({
        dao,
        client,
        now: new Date("2026-07-07T19:00:00.000Z"),
        resolveLandingPage: CAPTURED_RESOLVER,
        logger: {
          log: (message: string) => {
            logs.push(message);
          },
          warn: () => undefined,
        },
      }),
    ).rejects.toThrow(IntelligemsSyncError);

    const serialized = JSON.stringify({ failures: dao.failures, logs });
    expect(serialized).not.toContain("body-secret");
    expect(serialized).not.toContain("url-secret");
    expect(serialized).toContain("[REDACTED]");
  });

  it("fails the run instead of marking a maxPages-truncated listing complete", async () => {
    const dao = createFakeDao();
    const experiences = [
      buildExperience({ id: EXPERIENCE_ID }),
      buildExperience({ id: "423e4567-e89b-12d3-a456-426614174000" }),
    ];

    await expect(
      runIntelligemsSync({
        dao,
        client: createClient(experiences),
        now: new Date("2026-07-07T19:00:00.000Z"),
        pageSize: 1,
        maxPages: 1,
        resolveLandingPage: CAPTURED_RESOLVER,
        logger: { log: () => undefined, warn: () => undefined },
      }),
    ).rejects.toThrow(/maxPages=1/);

    expect(dao.successes).toEqual([]);
    expect(dao.failures[0]?.errorMessage).toContain("maxPages=1");
  });
});

describe("runIntelligemsSyncWithDefaults", () => {
  it("runs the unattended prod cron path without prompting", async () => {
    const dao = createFakeDao();

    const result = await runIntelligemsSyncWithDefaults({
      databaseUrl: PROD_URL,
      target: "prod",
      unattended: true,
      isTty: false,
      prompt: failingPrompt(),
      now: new Date("2026-07-07T19:00:00.000Z"),
      logger: SILENT_LOGGER,
      resolveEnv: fakeEnv,
      createClient: () => createClient([buildExperience()]),
      resolveLandingPage: CAPTURED_RESOLVER,
      dao,
    });

    expect(result.status).toBe("succeeded");
    expect(dao.started).toHaveLength(1);
    expect(dao.successes).toHaveLength(1);
  });

  it("runs the interactive prod wrapper path after typed confirmation", async () => {
    const dao = createFakeDao();
    const prompts: string[] = [];
    const logs: string[] = [];
    const result = await runIntelligemsSyncWithDefaults({
      databaseUrl: PROD_URL,
      target: "prod",
      unattended: false,
      isTty: true,
      prompt: async (question: string): Promise<string> => {
        prompts.push(question);
        return "WRITE PROD";
      },
      now: new Date("2026-07-07T19:00:00.000Z"),
      logger: {
        log: (message: string): void => {
          logs.push(message);
        },
        warn: () => undefined,
      },
      resolveEnv: fakeEnv,
      createClient: () => createClient([buildExperience()]),
      resolveLandingPage: CAPTURED_RESOLVER,
      dao,
    });

    expect(result.status).toBe("succeeded");
    expect(prompts).toEqual(["Confirm: "]);
    expect(logs).toContain(
      "[intelligems-sync] PROD WRITE confirmed - proceeding.",
    );
    expect(dao.started).toHaveLength(1);
    expect(dao.successes).toHaveLength(1);
  });

  it("rejects the interactive prod wrapper path before writes when confirmation is wrong", async () => {
    const dao = createFakeDao();

    await expect(
      runIntelligemsSyncWithDefaults({
        databaseUrl: PROD_URL,
        target: "prod",
        unattended: false,
        isTty: true,
        prompt: async (): Promise<string> => "no",
        now: new Date("2026-07-07T19:00:00.000Z"),
        logger: SILENT_LOGGER,
        resolveEnv: fakeEnv,
        createClient: () => createClient([buildExperience()]),
        resolveLandingPage: CAPTURED_RESOLVER,
        dao,
      }),
    ).rejects.toThrow(/expected typed confirmation/);

    expect(dao.started).toEqual([]);
    expect(dao.successes).toEqual([]);
  });

  it("allows the dev sync path against a non-prod database URL", async () => {
    const dao = createFakeDao();
    const result = await runIntelligemsSyncWithDefaults({
      databaseUrl: DEV_URL,
      target: "dev",
      unattended: false,
      isTty: false,
      prompt: failingPrompt(),
      now: new Date("2026-07-07T19:00:00.000Z"),
      logger: SILENT_LOGGER,
      resolveEnv: fakeEnv,
      createClient: () => createClient([buildExperience()]),
      resolveLandingPage: CAPTURED_RESOLVER,
      dao,
    });

    expect(result.status).toBe("succeeded");
    expect(dao.started).toEqual([
      {
        source: INTELLIGEMS_SOURCE,
        windowStart: "2026-07-07",
        windowEnd: "2026-07-07",
      },
    ]);
  });

  it("rejects a prod database URL through the dev sync command before writes", async () => {
    const dao = createFakeDao();

    await expect(
      runIntelligemsSyncWithDefaults({
        databaseUrl: PROD_URL,
        target: "dev",
        unattended: false,
        isTty: false,
        prompt: failingPrompt(),
        now: new Date("2026-07-07T19:00:00.000Z"),
        logger: SILENT_LOGGER,
        resolveEnv: fakeEnv,
        createClient: () => createClient([buildExperience()]),
        resolveLandingPage: CAPTURED_RESOLVER,
        dao,
      }),
    ).rejects.toThrow(/pnpm intelligems:sync:prod/);

    expect(dao.started).toEqual([]);
    expect(dao.successes).toEqual([]);
  });
});
