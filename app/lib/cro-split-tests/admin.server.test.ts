import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  chooseCroSplitTestWinner,
  createCroSplitTest,
  updateCroSplitTest,
} from "./admin.server";
import type {
  CroSplitTestActor,
  CroSplitTestAdminDao,
  CroSplitTestWithMembers,
} from "./admin.types";
import type {
  CroSplitTest,
  CroSplitTestMember,
  CroSplitTestSnapshot,
} from "../db/db.types";
import type { CroSplitTestDraft } from "./cro-split-test-validation.types";

describe("CRO split-test admin mutations", () => {
  it("avoids interactive transactions because the Neon HTTP driver rejects them", () => {
    expect(adminServerSource()).not.toContain(".transaction(");
  });

  it("rejects missing lookup rows before writing", async () => {
    const dao = fakeDao({ hasLookups: false });

    await expect(
      createCroSplitTest(dao, {
        draft: draft(),
        actor: actor(),
        reason: "Initial backfill",
      }),
    ).resolves.toEqual({
      status: "invalid",
      errors: ["Product and channel must be seeded lookup rows."],
    });
    expect(dao.createdSnapshots).toEqual([]);
  });

  it("rejects overlapping non-archived control URL windows", async () => {
    const existing = testRow({ id: "existing-test" });
    const dao = fakeDao({ duplicate: existing });

    await expect(
      createCroSplitTest(dao, {
        draft: draft(),
        actor: actor(),
        reason: "Initial backfill",
      }),
    ).resolves.toEqual({
      status: "invalid",
      errors: [
        "Another non-archived CRO split test already overlaps this control URL, product, channel, and date window.",
      ],
    });
    expect(dao.createdSnapshots).toEqual([]);
  });

  it("creates a snapshot and returns warnings for unseen Attribution members", async () => {
    const dao = fakeDao({
      missingMembers: [
        {
          campaignName: "NECKCREAM_META_USA_20260603",
          adGroupName: "Variant _NCBE1003",
        },
      ],
    });

    const result = await createCroSplitTest(dao, {
      draft: draft(),
      actor: actor(),
      reason: "Launch June test",
    });

    expect(result.status).toBe("success");
    if (result.status !== "success") return;

    expect(result.snapshot.reason).toBe("Launch June test");
    expect(result.snapshot.operation).toBe("create");
    expect(result.warnings).toEqual([
      "No ingested Amazon Attribution row currently matches NECKCREAM_META_USA_20260603 / Variant _NCBE1003.",
    ]);
  });

  it("attaches an initial winner when creating a completed test", async () => {
    const dao = fakeDao();

    const result = await createCroSplitTest(dao, {
      draft: draft({
        status: "completed",
        endsOn: "2026-06-04",
      }),
      actor: actor(),
      reason: "Historical test entry.",
      initialWinner: {
        memberIndex: 1,
        winnerEffectiveDate: "2026-06-04",
        reason: "Variant won the completed test.",
        today: "2026-06-04",
      },
    });

    expect(result.status).toBe("success");
    if (result.status !== "success") return;

    expect(result.test.status).toBe("completed");
    expect(result.test.winnerMemberId).toBe("member-2");
    expect(result.test.winnerEffectiveDate).toBe("2026-06-04");
    expect(result.snapshot.operation).toBe("choose_winner");
    expect(result.snapshot.reason).toBe("Variant won the completed test.");
    expect(dao.createdSnapshots.map((snapshot) => snapshot.operation)).toEqual([
      "create",
      "choose_winner",
    ]);
  });

  it("returns a conflict with latest state when optimistic update misses", async () => {
    const latest = {
      test: testRow({ version: 4 }),
      members: [memberRow()],
    };
    const dao = fakeDao({ updated: null, latest });

    await expect(
      updateCroSplitTest(dao, {
        id: "test-1",
        version: 3,
        draft: draft(),
        actor: actor(),
      }),
    ).resolves.toEqual({
      status: "conflict",
      conflict: {
        attempted: draft(),
        latest,
      },
    });
  });

  it("selects a control winner without returning warnings", async () => {
    const dao = fakeDao();

    const result = await chooseCroSplitTestWinner(dao, {
      id: "test-1",
      version: 3,
      winnerMemberId: "member-1",
      winnerEffectiveDate: "2026-06-10",
      actor: actor(),
      reason: "Control beat all variants.",
    });

    expect(result.status).toBe("success");
    if (result.status !== "success") return;

    expect(result.test.status).toBe("completed");
    expect(result.test.endsOn).toBe("2026-06-09");
    expect(result.test.winnerMemberId).toBe("member-1");
    expect(result.test.winnerEffectiveDate).toBe("2026-06-10");
    expect(result.snapshot.operation).toBe("choose_winner");
    expect(result.snapshot.reason).toBe("Control beat all variants.");
    expect(result.warnings).toEqual([]);
  });

  it("selects a variant winner through the same mutation contract", async () => {
    const dao = fakeDao();

    const result = await chooseCroSplitTestWinner(dao, {
      id: "test-1",
      version: 3,
      winnerMemberId: "member-2",
      winnerEffectiveDate: "2026-06-10",
      actor: actor(),
      reason: "Variant had better revenue.",
    });

    expect(result.status).toBe("success");
    if (result.status !== "success") return;

    expect(result.test.winnerMemberId).toBe("member-2");
    expect(result.snapshot.operation).toBe("choose_winner");
  });

  it("rejects malformed winner effective dates", async () => {
    const dao = fakeDao();

    await expect(
      chooseCroSplitTestWinner(dao, {
        id: "test-1",
        version: 3,
        winnerMemberId: "member-1",
        winnerEffectiveDate: "2026-02-31",
        actor: actor(),
        reason: "Bad date",
      }),
    ).resolves.toEqual({
      status: "invalid",
      errors: ["Winner effective date must be a valid YYYY-MM-DD date."],
    });
    expect(dao.createdSnapshots).toEqual([]);
  });

  it("surfaces stale version, invalid member, archived test, and duplicate mapping failures", async () => {
    const latest = {
      test: testRow({ version: 4 }),
      members: [memberRow()],
    };
    const cases = [
      {
        name: "stale version",
        result: {
          status: "conflict" as const,
          conflict: { attempted: null, latest },
        },
      },
      {
        name: "invalid member",
        result: {
          status: "invalid" as const,
          errors: ["Winner must be an existing member of this CRO split test."],
        },
      },
      {
        name: "archived test",
        result: {
          status: "invalid" as const,
          errors: [
            "Winner selection is only available for active or completed CRO split tests.",
          ],
        },
      },
      {
        name: "duplicate same-day mapping",
        result: {
          status: "invalid" as const,
          errors: [
            "A Meta ad-group URL mapping already exists for that control URL and effective date.",
          ],
        },
      },
    ];

    for (const testCase of cases) {
      const dao = fakeDao({ winnerResult: testCase.result });
      await expect(
        chooseCroSplitTestWinner(dao, {
          id: "test-1",
          version: 3,
          winnerMemberId: "member-2",
          winnerEffectiveDate: "2026-06-10",
          actor: actor(),
          reason: testCase.name,
        }),
      ).resolves.toEqual(testCase.result);
    }
  });
});

interface FakeDaoOptions {
  hasLookups?: boolean;
  duplicate?: CroSplitTest | null;
  updated?: CroSplitTestWithMembers | null;
  latest?: CroSplitTestWithMembers | null;
  missingMembers?: ReadonlyArray<{ campaignName: string; adGroupName: string }>;
  winnerResult?: Awaited<ReturnType<CroSplitTestAdminDao["chooseWinner"]>>;
}

interface FakeDao extends CroSplitTestAdminDao {
  createdSnapshots: CroSplitTestSnapshot[];
}

function fakeDao(options: FakeDaoOptions = {}): FakeDao {
  const created = {
    test: testRow(),
    members: [memberRow(), memberRow({ id: "member-2", role: "variant" })],
  };
  const createdSnapshots: CroSplitTestSnapshot[] = [];
  return {
    createdSnapshots,
    async createTest() {
      return created;
    },
    async updateTest() {
      return options.updated === undefined ? created : options.updated;
    },
    async setTestStatus() {
      return created;
    },
    async setInitialWinner(input) {
      return {
        test: testRow({
          status: "completed",
          version: 4,
          winnerMemberId: input.winnerMemberId,
          winnerEffectiveDate: input.winnerEffectiveDate,
          winnerChosenAt: new Date("2026-06-04T12:00:00Z"),
          winnerChosenByClerkUserId: input.actor.clerkUserId,
          winnerChosenByEmail: input.actor.email,
        }),
        members: created.members,
      };
    },
    async chooseWinner(input) {
      if (options.winnerResult !== undefined) return options.winnerResult;
      const test = testRow({
        status: "completed",
        version: 4,
        endsOn: "2026-06-09",
        winnerMemberId: input.winnerMemberId,
        winnerEffectiveDate: input.winnerEffectiveDate,
        winnerChosenAt: new Date("2026-06-10T12:00:00Z"),
        winnerChosenByClerkUserId: input.actor.clerkUserId,
        winnerChosenByEmail: input.actor.email,
      });
      const snapshot = snapshotRow({
        operation: "choose_winner",
        reason: input.reason,
      });
      createdSnapshots.push(snapshot);
      return {
        status: "success",
        test,
        members: created.members,
        snapshot,
        warnings: [],
      };
    },
    async findTestById() {
      return options.latest ?? created;
    },
    async findDuplicateActiveWindow() {
      return options.duplicate ?? null;
    },
    async hasLookups() {
      return options.hasLookups ?? true;
    },
    async findMissingAttributionMembers() {
      return options.missingMembers ?? [];
    },
    async createSnapshot(input) {
      const snapshot = snapshotRow({
        operation: input.operation,
        reason: input.reason,
      });
      createdSnapshots.push(snapshot);
      return snapshot;
    },
  };
}

function actor(): CroSplitTestActor {
  return {
    clerkUserId: "user_ops",
    email: "ops@example.com",
  };
}

function draft(overrides: Partial<CroSplitTestDraft> = {}): CroSplitTestDraft {
  return {
    name: "June 2026 neck cream CRO test",
    productSlug: "neck_cream",
    channelSlug: "meta",
    controlUrl: "https://example.com/control",
    startsOn: "2026-06-03",
    endsOn: null,
    splitNotes: "50/50",
    notes: null,
    status: "active",
    members: [
      {
        role: "control",
        destinationUrl: "https://example.com/control",
        amazonAttributionCampaignName: "NECKCREAM_META_USA_20260603",
        amazonAttributionAdGroupName: "Control _NCBE1002",
        amazonAttributionKey:
          '["NECKCREAM_META_USA_20260603","Control _NCBE1002"]',
        canonicalAdGroupKey: null,
        splitPercentage: "50.00",
        notes: null,
      },
      {
        role: "variant",
        destinationUrl: "https://example.com/variant",
        amazonAttributionCampaignName: "NECKCREAM_META_USA_20260603",
        amazonAttributionAdGroupName: "Variant _NCBE1003",
        amazonAttributionKey:
          '["NECKCREAM_META_USA_20260603","Variant _NCBE1003"]',
        canonicalAdGroupKey: null,
        splitPercentage: "50.00",
        notes: null,
      },
    ],
    ...overrides,
  };
}

function testRow(overrides: Partial<CroSplitTest> = {}): CroSplitTest {
  return {
    id: "test-1",
    name: "June 2026 neck cream CRO test",
    productSlug: "neck_cream",
    channelSlug: "meta",
    controlUrl: "https://example.com/control",
    startsOn: "2026-06-03",
    endsOn: null,
    splitNotes: "50/50",
    notes: null,
    intelligemsExperienceId: null,
    status: "active",
    winnerMemberId: null,
    winnerEffectiveDate: null,
    winnerChosenAt: null,
    winnerChosenByClerkUserId: null,
    winnerChosenByEmail: null,
    version: 1,
    createdAt: new Date("2026-06-03T12:00:00Z"),
    updatedAt: new Date("2026-06-03T12:00:00Z"),
    createdByClerkUserId: "user_ops",
    updatedByClerkUserId: "user_ops",
    createdByEmail: "ops@example.com",
    updatedByEmail: "ops@example.com",
    ...overrides,
  };
}

function memberRow(
  overrides: Partial<CroSplitTestMember> = {},
): CroSplitTestMember {
  return {
    id: "member-1",
    testId: "test-1",
    role: "control",
    destinationUrl: "https://example.com/control",
    amazonAttributionCampaignName: "NECKCREAM_META_USA_20260603",
    amazonAttributionAdGroupName: "Control _NCBE1002",
    amazonAttributionKey: '["NECKCREAM_META_USA_20260603","Control _NCBE1002"]',
    canonicalAdGroupKey: null,
    intelligemsVariationId: null,
    intelligemsRedirectId: null,
    splitPercentage: "50.00",
    notes: null,
    createdAt: new Date("2026-06-03T12:00:00Z"),
    updatedAt: new Date("2026-06-03T12:00:00Z"),
    ...overrides,
  };
}

function snapshotRow(
  overrides: Partial<CroSplitTestSnapshot> = {},
): CroSplitTestSnapshot {
  return {
    id: "snapshot-1",
    testId: "test-1",
    testVersion: 1,
    operation: "create",
    snapshot: {},
    actorClerkUserId: "user_ops",
    actorEmail: "ops@example.com",
    reason: null,
    createdAt: new Date("2026-06-03T12:00:00Z"),
    ...overrides,
  };
}

function adminServerSource(): string {
  return readFileSync(
    fileURLToPath(new URL("./admin.server.ts", import.meta.url)),
    "utf8",
  );
}
