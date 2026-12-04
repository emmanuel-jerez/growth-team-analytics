import { describe, expect, it, vi } from "vitest";

import type {
  CroSplitTest,
  CroSplitTestMember,
  CroSplitTestSnapshot,
  IntelligemsAutomationAttempt,
} from "../db/db.types";
import type { CroSplitTestMutationResult } from "../cro-split-tests/admin.types";
import type { CroSplitTestDraft } from "../cro-split-tests/cro-split-test-validation.types";
import {
  runIntelligemsAutomaticReconciliation,
  runIntelligemsAutomaticReconciliationWithDefaults,
  type IntelligemsAutomaticReconciliationDao,
  type IntelligemsAutomationCandidate,
} from "./automatic-reconciliation.server";
import type { IntelligemsAutomationEligibilityInput } from "./eligibility.server";
import type {
  IntelligemsAutomationNotifier,
  IntelligemsAutomationNotification,
} from "./notification.server";
import type {
  RecordIntelligemsAutomationAttemptInput,
  UpdateIntelligemsAttemptNotificationInput,
} from "./resolution-state.types";

const NOW = new Date("2026-07-28T20:00:00.000Z");
const INGEST_RUN_ID = "00000000-0000-0000-0000-000000000444";
const REVIEW_URL = "https://analytics.example.com/admin/intelligems-url-tests";

describe("automatic Intelligems reconciliation", () => {
  it("creates once, preserves stable-source notes on update, and no-ops unchanged inputs", async () => {
    const harness = createHarness();

    const created = await run(harness);

    expect(created).toMatchObject({
      crosswalkRecordsRefreshed: 3,
      experiencesEvaluated: 1,
      reconciled: 1,
      created: 1,
      updated: 0,
      unchanged: 0,
      blocked: 0,
    });
    expect(harness.createDrafts).toHaveLength(1);
    expect(harness.createActors[0]).toEqual({
      clerkUserId: "system:intelligems-automatic-reconciliation",
      email: null,
    });
    expect(harness.createReasons[0]).toBe(
      `Automatically reconciled from Intelligems experience experience-1 after ingest run ${INGEST_RUN_ID}.`,
    );
    expect(harness.createDrafts[0]?.members).toMatchObject([
      {
        intelligemsVariationId: "control-variation",
        intelligemsRedirectId: "control-redirect",
      },
      {
        intelligemsVariationId: "variant-variation",
        intelligemsRedirectId: "variant-redirect",
      },
    ]);

    if (harness.existing === null) {
      throw new Error("Expected created CRO test.");
    }
    harness.existing.test.notes = "Keep operator test note.";
    harness.existing.members[1] = {
      ...requireMember(harness.existing.members[1]),
      notes: "Keep operator member note.",
    };
    harness.eligibility.members = harness.eligibility.members.map((member) =>
      member.isControl ? member : { ...member, splitPercentage: "60.00" },
    );

    const updated = await run(harness);

    expect(updated).toMatchObject({
      reconciled: 1,
      created: 0,
      updated: 1,
    });
    expect(harness.updateDrafts).toHaveLength(1);
    expect(harness.updateDrafts[0]).toMatchObject({
      notes: "Keep operator test note.",
      members: [
        {},
        {
          notes: "Keep operator member note.",
          splitPercentage: "60.00",
        },
      ],
    });

    const unchanged = await run(harness);

    expect(unchanged).toMatchObject({
      reconciled: 0,
      created: 0,
      updated: 0,
      unchanged: 1,
    });
    expect(harness.createDrafts).toHaveLength(1);
    expect(harness.updateDrafts).toHaveLength(1);
    expect(harness.notifications).toHaveLength(0);
  });

  it("alerts once for an unchanged block and again for a material reason change", async () => {
    const harness = createHarness();
    harness.eligibility.members = harness.eligibility.members.map((member) =>
      member.isControl
        ? member
        : {
            ...member,
            identityResolution: { status: "missing_live_evidence" },
          },
    );

    const first = await run(harness);
    const repeated = await run(harness);

    expect(first).toMatchObject({ blocked: 1, notificationsSent: 1 });
    expect(repeated).toMatchObject({ blocked: 1, notificationsSent: 0 });
    expect(harness.notifications).toHaveLength(1);
    expect(harness.attempts).toHaveLength(1);
    expect(harness.attempts[0]?.occurrenceCount).toBe(2);

    harness.eligibility.members = harness.eligibility.members.map((member) =>
      member.isControl
        ? member
        : {
            ...member,
            identityResolution: { status: "capture_failed" },
          },
    );
    const changed = await run(harness);

    expect(changed).toMatchObject({ blocked: 1, notificationsSent: 1 });
    expect(harness.notifications).toHaveLength(2);
    expect(harness.attempts).toHaveLength(2);
    expect(harness.notifications[1]).toMatchObject({
      kind: "blocked",
      reasonCode: "capture_failed",
    });
  });

  it("sends one closure notification when a prior block resolves", async () => {
    const harness = createHarness();
    const originalVariant = harness.eligibility.members[1];
    if (originalVariant === undefined) {
      throw new Error("Expected variant fixture.");
    }
    harness.eligibility.members = [
      harness.eligibility.members[0] ?? originalVariant,
      {
        ...originalVariant,
        identityResolution: { status: "missing_reporting_identity" },
      },
    ];
    await run(harness);

    harness.eligibility = eligibilityInput();
    const resolved = await run(harness);
    const repeated = await run(harness);

    expect(resolved).toMatchObject({
      reconciled: 1,
      notificationsSent: 1,
    });
    expect(repeated).toMatchObject({
      unchanged: 1,
      notificationsSent: 0,
    });
    expect(harness.notifications).toHaveLength(2);
    expect(harness.notifications[1]).toMatchObject({
      kind: "resolved",
      reasonCode: null,
    });
  });

  it("retries a failed closure after reconciled becomes unchanged", async () => {
    const harness = createHarness();
    const eligible = eligibilityInput();
    const variant = eligible.members[1];
    if (variant === undefined) throw new Error("Expected variant fixture.");
    harness.eligibility.members = [
      eligible.members[0] ?? variant,
      {
        ...variant,
        identityResolution: { status: "missing_reporting_identity" },
      },
    ];
    let failNextClosure = true;
    harness.notifier = {
      async notify(notification): Promise<void> {
        harness.notifications.push(notification);
        if (notification.kind === "resolved" && failNextClosure) {
          failNextClosure = false;
          throw new Error("transient Slack failure");
        }
      },
    };
    await run(harness);

    harness.eligibility = eligibilityInput();
    const failedClosure = await run(harness);
    const retriedClosure = await run(harness);
    const repeated = await run(harness);

    expect(failedClosure).toMatchObject({
      reconciled: 1,
      notificationFailures: 1,
    });
    expect(retriedClosure).toMatchObject({
      unchanged: 1,
      notificationsSent: 1,
    });
    expect(repeated).toMatchObject({
      unchanged: 1,
      notificationsSent: 0,
      notificationFailures: 0,
    });
    expect(
      harness.notifications.map((notification) => notification.kind),
    ).toEqual(["blocked", "resolved", "resolved"]);
    expect(harness.attempts.at(-1)).toMatchObject({
      result: "unchanged",
      notificationStatus: "sent",
    });
  });

  it("alerts again when a previously seen block reappears and resolves", async () => {
    const harness = createHarness();
    await run(harness);
    const eligible = eligibilityInput();
    const variant = eligible.members[1];
    if (variant === undefined) throw new Error("Expected variant fixture.");

    harness.eligibility.members = [
      eligible.members[0] ?? variant,
      {
        ...variant,
        identityResolution: { status: "missing_live_evidence" },
      },
    ];
    await run(harness);
    harness.eligibility = eligibilityInput();
    await run(harness);
    harness.eligibility.members = [
      eligible.members[0] ?? variant,
      {
        ...variant,
        identityResolution: { status: "missing_live_evidence" },
      },
    ];
    await run(harness);
    harness.eligibility = eligibilityInput();
    await run(harness);

    expect(
      harness.notifications.map((notification) => notification.kind),
    ).toEqual(["blocked", "resolved", "blocked", "resolved"]);
  });

  it("records an optimistic concurrency block without failing the phase", async () => {
    const harness = createHarness();
    harness.dao.createCroTest = async () => ({
      status: "conflict",
      conflict: { attempted: null, latest: null },
    });

    const summary = await run(harness);

    expect(summary).toMatchObject({
      reconciled: 0,
      created: 0,
      updated: 0,
      blocked: 1,
      notificationsSent: 1,
    });
    expect(harness.notifications[0]).toMatchObject({
      kind: "blocked",
      reasonCode: "optimistic_concurrency_conflict",
    });
  });

  it("rechecks winner protection after eligibility and before mutation", async () => {
    const harness = createHarness();
    await run(harness);
    harness.eligibility.members = harness.eligibility.members.map((member) =>
      member.isControl ? member : { ...member, splitPercentage: "60.00" },
    );
    const loadCroTest = harness.dao.loadCroTest;
    harness.dao.loadCroTest = async (id) => {
      const current = await loadCroTest(id);
      if (current === null) return null;
      current.test.version += 1;
      current.test.winnerMemberId =
        current.members[0]?.id ?? "concurrent-winner";
      return current;
    };

    const summary = await run(harness);

    expect(summary).toMatchObject({
      reconciled: 0,
      updated: 0,
      blocked: 1,
    });
    expect(harness.updateDrafts).toHaveLength(0);
    expect(harness.attempts.at(-1)).toMatchObject({
      result: "blocked",
      reasonCode: "winner_protected",
    });
  });

  it("blocks when the target version changes after eligibility", async () => {
    const harness = createHarness();
    await run(harness);
    harness.eligibility.members = harness.eligibility.members.map((member) =>
      member.isControl ? member : { ...member, splitPercentage: "60.00" },
    );
    const loadCroTest = harness.dao.loadCroTest;
    harness.dao.loadCroTest = async (id) => {
      const current = await loadCroTest(id);
      if (current !== null) current.test.version += 1;
      return current;
    };

    const summary = await run(harness);

    expect(summary).toMatchObject({
      reconciled: 0,
      updated: 0,
      blocked: 1,
    });
    expect(harness.updateDrafts).toHaveLength(0);
    expect(harness.attempts.at(-1)).toMatchObject({
      result: "blocked",
      reasonCode: "optimistic_concurrency_conflict",
    });
  });

  it("records an archived stable-ID link as a business block", async () => {
    const harness = createHarness();
    await run(harness);
    if (harness.existing === null) throw new Error("Expected created fixture.");
    harness.existing.test.status = "archived";

    const summary = await run(harness);

    expect(summary).toMatchObject({
      created: 0,
      updated: 0,
      blocked: 1,
    });
    expect(harness.createDrafts).toHaveLength(1);
    expect(harness.updateDrafts).toHaveLength(0);
    expect(harness.attempts.at(-1)).toMatchObject({
      result: "blocked",
      reasonCode: "archived_local_test",
    });
  });

  it("uses Pacific reporting dates for lifecycle boundaries", async () => {
    const harness = createHarness();
    harness.candidate.status = "ended";
    harness.candidate.startedAt = new Date("2026-07-20T06:30:00.000Z");
    harness.candidate.endedAt = new Date("2026-07-22T06:30:00.000Z");
    harness.eligibility.status = "ended";

    const summary = await run(harness);

    expect(summary).toMatchObject({ created: 1, updated: 0, blocked: 0 });
    expect(harness.createDrafts[0]).toMatchObject({
      startsOn: "2026-07-19",
      endsOn: "2026-07-21",
    });
  });

  it("keeps production automation off unless explicitly enabled", async () => {
    const summary = await runIntelligemsAutomaticReconciliationWithDefaults({
      ingestRunId: INGEST_RUN_ID,
      env: {},
    });

    expect(summary).toEqual({
      enabled: false,
      crosswalkRecordsRefreshed: 0,
      experiencesEvaluated: 0,
      reconciled: 0,
      created: 0,
      updated: 0,
      unchanged: 0,
      excluded: 0,
      ignored: 0,
      blocked: 0,
      notificationsSent: 0,
      notificationFailures: 0,
    });
  });
});

interface Harness {
  dao: IntelligemsAutomaticReconciliationDao;
  notifier: IntelligemsAutomationNotifier;
  candidate: IntelligemsAutomationCandidate;
  eligibility: IntelligemsAutomationEligibilityInput;
  existing: {
    test: CroSplitTest;
    members: CroSplitTestMember[];
  } | null;
  attempts: IntelligemsAutomationAttempt[];
  notifications: IntelligemsAutomationNotification[];
  createDrafts: CroSplitTestDraft[];
  createActors: Array<{ clerkUserId: string; email: string | null }>;
  createReasons: string[];
  updateDrafts: CroSplitTestDraft[];
}

function createHarness(): Harness {
  const candidate: IntelligemsAutomationCandidate = {
    experienceId: "experience-1",
    name: "Eye Gel URL test",
    type: "content/url",
    status: "started",
    startedAt: new Date("2026-07-20T12:00:00.000Z"),
    endedAt: null,
  };
  const harness: Harness = {
    dao: undefinedDao(),
    notifier: { notify: async () => undefined },
    candidate,
    eligibility: eligibilityInput(),
    existing: null,
    attempts: [],
    notifications: [],
    createDrafts: [],
    createActors: [],
    createReasons: [],
    updateDrafts: [],
  };
  harness.notifier = {
    async notify(notification): Promise<void> {
      harness.notifications.push(notification);
    },
  };
  harness.dao = {
    async refreshCrosswalk(): Promise<{ recordsImported: number }> {
      return { recordsImported: 3 };
    },
    async loadCandidates(): Promise<IntelligemsAutomationCandidate[]> {
      return [harness.candidate];
    },
    async loadEligibilityInput(): Promise<IntelligemsAutomationEligibilityInput> {
      return {
        ...harness.eligibility,
        localTests:
          harness.existing === null
            ? []
            : [
                {
                  id: harness.existing.test.id,
                  version: harness.existing.test.version,
                  status: harness.existing.test.status,
                  winnerMemberId: harness.existing.test.winnerMemberId,
                  linkedByExperienceId: true,
                },
              ],
      };
    },
    async loadCroTest(): Promise<Harness["existing"]> {
      return harness.existing;
    },
    async createCroTest(input): Promise<CroSplitTestMutationResult> {
      harness.createDrafts.push(input.draft);
      harness.createActors.push(input.actor);
      harness.createReasons.push(input.reason);
      harness.existing = persistedFromDraft(input.draft, input.actor);
      return successMutation(harness.existing, "create", input.reason);
    },
    async updateCroTest(input): Promise<CroSplitTestMutationResult> {
      harness.updateDrafts.push(input.draft);
      harness.existing = persistedFromDraft(input.draft, input.actor, {
        id: input.id,
        version: input.version + 1,
      });
      return successMutation(harness.existing, "update", input.reason);
    },
    async loadLatestAttempt(): Promise<IntelligemsAutomationAttempt | null> {
      return harness.attempts.at(-1) ?? null;
    },
    async recordAttempt(
      input: RecordIntelligemsAutomationAttemptInput,
    ): Promise<IntelligemsAutomationAttempt> {
      const existing = harness.attempts.find(
        (attempt) =>
          attempt.experienceId === input.experienceId &&
          attempt.fingerprint === input.fingerprint,
      );
      if (existing !== undefined) {
        existing.lastObservedAt = input.observedAt ?? NOW;
        existing.lastIngestRunId = input.lastIngestRunId ?? null;
        existing.occurrenceCount += 1;
        const existingIndex = harness.attempts.indexOf(existing);
        harness.attempts.splice(existingIndex, 1);
        harness.attempts.push(existing);
        return existing;
      }
      const attempt = attemptRow(input, harness.attempts.length + 1);
      harness.attempts.push(attempt);
      return attempt;
    },
    async updateAttemptNotification(
      input: UpdateIntelligemsAttemptNotificationInput,
    ): Promise<IntelligemsAutomationAttempt> {
      const attempt = harness.attempts.find(
        (candidateAttempt) => candidateAttempt.id === input.attemptId,
      );
      if (attempt === undefined) throw new Error("Missing attempt fixture.");
      attempt.notificationStatus = input.notificationStatus;
      attempt.notifiedAt = input.notifiedAt ?? null;
      return attempt;
    },
  };
  return harness;
}

async function run(
  harness: Harness,
): Promise<Awaited<ReturnType<typeof runIntelligemsAutomaticReconciliation>>> {
  return runIntelligemsAutomaticReconciliation({
    dao: harness.dao,
    notifier: harness.notifier,
    reviewUrl: REVIEW_URL,
    ingestRunId: INGEST_RUN_ID,
    now: NOW,
  });
}

function eligibilityInput(): IntelligemsAutomationEligibilityInput {
  const dimensions = {
    productSlug: "eye_gel",
    channelSlug: "meta",
    countryCode: "USA",
  };
  return {
    experienceId: "experience-1",
    type: "content/url",
    status: "started",
    disposition: "default",
    controlMapping: {
      status: "matched",
      controlUrl: "https://amazon.beautyco.example/control",
      identity: {
        ...dimensions,
        campaignName: "EYEGEL_META_USA_20260324",
        adGroupName: "CONTROL_EGTE4009",
        amazonAttributionKey: "EYEGEL_META_USA_20260324::CONTROL_EGTE4009",
        canonicalAdGroupKey: "meta|control",
      },
    },
    localTests: [],
    members: [
      {
        variationId: "control-variation",
        redirectId: "control-redirect",
        variationName: "Control",
        isControl: true,
        skip: true,
        effectiveUrl: "https://amazon.beautyco.example/control",
        splitPercentage: "50.00",
        identityResolution: { status: "missing_live_evidence" },
      },
      {
        variationId: "variant-variation",
        redirectId: "variant-redirect",
        variationName: "Variant",
        isControl: false,
        skip: false,
        effectiveUrl: "https://amazon.beautyco.example/variant",
        splitPercentage: "50.00",
        identityResolution: {
          status: "resolved",
          identity: {
            ...dimensions,
            campaignName: "EYEGEL_META_USA_20260324",
            adGroupName: "VARIANT_EGTE4008",
            amazonAttributionKey: "EYEGEL_META_USA_20260324::VARIANT_EGTE4008",
            canonicalAdGroupKey: "meta|variant",
          },
        },
      },
    ],
  };
}

function persistedFromDraft(
  draft: CroSplitTestDraft,
  actor: { clerkUserId: string; email: string | null },
  overrides: { id?: string; version?: number } = {},
): { test: CroSplitTest; members: CroSplitTestMember[] } {
  const testId = overrides.id ?? "cro-test-1";
  const test: CroSplitTest = {
    id: testId,
    name: draft.name,
    productSlug: draft.productSlug,
    channelSlug: draft.channelSlug,
    controlUrl: draft.controlUrl,
    startsOn: draft.startsOn,
    endsOn: draft.endsOn,
    splitNotes: draft.splitNotes,
    notes: draft.notes,
    intelligemsExperienceId: draft.intelligemsExperienceId ?? null,
    status: draft.status,
    winnerMemberId: null,
    winnerEffectiveDate: null,
    winnerChosenAt: null,
    winnerChosenByClerkUserId: null,
    winnerChosenByEmail: null,
    version: overrides.version ?? 1,
    createdAt: NOW,
    updatedAt: NOW,
    createdByClerkUserId: actor.clerkUserId,
    updatedByClerkUserId: actor.clerkUserId,
    createdByEmail: actor.email,
    updatedByEmail: actor.email,
  };
  return {
    test,
    members: draft.members.map((member, index): CroSplitTestMember => ({
      id: `member-${index}`,
      testId,
      role: member.role,
      destinationUrl: member.destinationUrl,
      amazonAttributionCampaignName: member.amazonAttributionCampaignName,
      amazonAttributionAdGroupName: member.amazonAttributionAdGroupName,
      amazonAttributionKey: member.amazonAttributionKey,
      canonicalAdGroupKey: member.canonicalAdGroupKey,
      intelligemsVariationId: member.intelligemsVariationId ?? null,
      intelligemsRedirectId: member.intelligemsRedirectId ?? null,
      splitPercentage: member.splitPercentage,
      notes: member.notes,
      createdAt: NOW,
      updatedAt: NOW,
    })),
  };
}

function successMutation(
  existing: { test: CroSplitTest; members: CroSplitTestMember[] },
  operation: "create" | "update",
  reason: string,
): CroSplitTestMutationResult {
  const snapshot: CroSplitTestSnapshot = {
    id: `snapshot-${existing.test.version}`,
    testId: existing.test.id,
    testVersion: existing.test.version,
    operation,
    snapshot: {},
    actorClerkUserId: "system:intelligems-automatic-reconciliation",
    actorEmail: null,
    reason,
    createdAt: NOW,
  };
  return {
    status: "success",
    ...existing,
    snapshot,
    warnings: [],
  };
}

function attemptRow(
  input: RecordIntelligemsAutomationAttemptInput,
  sequence: number,
): IntelligemsAutomationAttempt {
  const observedAt = input.observedAt ?? NOW;
  return {
    id: `attempt-${sequence}`,
    experienceId: input.experienceId,
    result: input.result,
    reasonCode: input.reasonCode ?? null,
    fingerprint: input.fingerprint,
    firstObservedAt: observedAt,
    lastObservedAt: observedAt,
    occurrenceCount: 1,
    lastIngestRunId: input.lastIngestRunId ?? null,
    notificationStatus: input.notificationStatus ?? "not_required",
    notifiedAt: null,
    createdAt: observedAt,
    updatedAt: observedAt,
  };
}

function requireMember(
  member: CroSplitTestMember | undefined,
): CroSplitTestMember {
  if (member === undefined) throw new Error("Expected member fixture.");
  return member;
}

function undefinedDao(): IntelligemsAutomaticReconciliationDao {
  return {
    refreshCrosswalk: vi.fn(),
    loadCandidates: vi.fn(),
    loadEligibilityInput: vi.fn(),
    loadCroTest: vi.fn(),
    createCroTest: vi.fn(),
    updateCroTest: vi.fn(),
    loadLatestAttempt: vi.fn(),
    recordAttempt: vi.fn(),
    updateAttemptNotification: vi.fn(),
  };
}
