import { beforeEach, describe, expect, it, vi } from "vitest";

import { db } from "../db";
import type {
  CroSplitTest,
  CroSplitTestMember,
  CroSplitTestSnapshot,
} from "../db/db.types";
import {
  createCroSplitTest,
  createCroSplitTestAdminDao,
  updateCroSplitTest,
} from "../cro-split-tests/admin.server";
import type {
  CroSplitTestAdminDao,
  CroSplitTestMutationResult,
} from "../cro-split-tests/admin.types";
import { fetchIntelligemsUrlMappingComparison } from "./comparison.server";
import type {
  IntelligemsExperienceUrlComparison,
  IntelligemsLocalCroMemberGapRow,
  IntelligemsUrlComparisonMemberRow,
  IntelligemsUrlMappingComparison,
  MatchedCroSplitTest,
  MatchedDestinationUrlMapping,
  MatchedMetaAdGroupUrlMapping,
} from "./comparison.types";
import {
  confirmIntelligemsExperienceUrlTest,
  previewIntelligemsExperienceUrlTest,
  reconcileIntelligemsExperienceUrlTest,
} from "./reconciliation.server";

interface MockQuery {
  from(table: unknown): MockQuery;
  where(condition: unknown): MockQuery;
  orderBy(order: unknown): Promise<unknown[]>;
}

const dbMockState = vi.hoisted<{
  controlMappings: unknown[];
  select(): MockQuery;
}>(() => {
  const state: {
    controlMappings: unknown[];
    select(): MockQuery;
  } = {
    controlMappings: [],
    select() {
      const query: MockQuery = {
        from: () => query,
        where: () => query,
        orderBy: async () => state.controlMappings,
      };
      return query;
    },
  };
  return state;
});

vi.mock("../db", () => ({
  db: {
    select: (): MockQuery => dbMockState.select(),
  },
}));

vi.mock("./comparison.server", () => ({
  fetchIntelligemsUrlMappingComparison: vi.fn(),
}));

vi.mock("../cro-split-tests/admin.server", () => ({
  createCroSplitTestAdminDao: vi.fn(),
  createCroSplitTest: vi.fn(),
  updateCroSplitTest: vi.fn(),
}));

const CONTROL_URL = "https://example.com/control";
const VARIANT_URL = "https://example.com/variant";
const EXPERIENCE_ID = "exp-intelligems";
const TODAY = "2026-06-10";
const ACTOR = {
  clerkUserId: "user-1",
  email: "admin@example.com",
};

const fetchComparisonMock = vi.mocked(fetchIntelligemsUrlMappingComparison);
const createDaoMock = vi.mocked(createCroSplitTestAdminDao);
const createCroSplitTestMock = vi.mocked(createCroSplitTest);
const updateCroSplitTestMock = vi.mocked(updateCroSplitTest);

let dao: CroSplitTestAdminDao;

beforeEach(() => {
  vi.clearAllMocks();
  queueControlMappings([controlMetaMapping()]);
  dao = createMockDao();
  createDaoMock.mockReturnValue(dao);
  createCroSplitTestMock.mockResolvedValue({
    status: "success",
    test: croTest({ id: "created-test" }),
    members: [],
    snapshot: snapshot("created-test", "create"),
    warnings: [],
  });
  updateCroSplitTestMock.mockResolvedValue({
    status: "success",
    test: croTest({ id: "existing-test", version: 2 }),
    members: [],
    snapshot: snapshot("existing-test", "update"),
    warnings: [],
  });
});

describe("reconcileIntelligemsExperienceUrlTest", () => {
  it("builds a read-only create preview with the exact member and URL effects", async () => {
    fetchComparisonMock.mockResolvedValue(
      comparisonForRows([controlRow(), variantRow()]),
    );

    const result = await previewIntelligemsExperienceUrlTest(db, {
      experienceId: EXPERIENCE_ID,
      today: TODAY,
    });

    expect(result).toMatchObject({
      status: "preview",
      preview: {
        experienceId: EXPERIENCE_ID,
        operation: "create",
        proposedTestName: "Neck URL test",
        targetTest: null,
        memberCount: 2,
        statusChange: { from: null, to: "active" },
        controlUrlChange: { from: null, to: CONTROL_URL },
        memberUrlChanges: {
          added: [CONTROL_URL, VARIANT_URL],
          removed: [],
        },
        finalActionLabel: "Create CRO test",
      },
    });
    if (result.status !== "preview") {
      throw new Error("Expected a reconciliation preview.");
    }
    expect(result.preview.fingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(createCroSplitTestMock).not.toHaveBeenCalled();
    expect(updateCroSplitTestMock).not.toHaveBeenCalled();
  });

  it("confirms a current preview with at most one mutation", async () => {
    fetchComparisonMock.mockResolvedValue(
      comparisonForRows([controlRow(), variantRow()]),
    );
    const previewResult = await previewIntelligemsExperienceUrlTest(db, {
      experienceId: EXPERIENCE_ID,
      today: TODAY,
    });
    if (previewResult.status !== "preview") {
      throw new Error("Expected a reconciliation preview.");
    }

    const result = await confirmIntelligemsExperienceUrlTest(db, {
      experienceId: EXPERIENCE_ID,
      previewFingerprint: previewResult.preview.fingerprint,
      actor: ACTOR,
      today: TODAY,
    });

    expect(result).toMatchObject({
      status: "success",
      operation: "create",
      testId: "created-test",
    });
    expect(createCroSplitTestMock).toHaveBeenCalledTimes(1);
    expect(updateCroSplitTestMock).not.toHaveBeenCalled();
  });

  it("previews every update field before confirming unchanged URLs and status", async () => {
    const matchedTest = matchedCroSplitTest();
    fetchComparisonMock.mockResolvedValue(
      comparisonForRows([
        controlRow({ matchedCroSplitTest: matchedTest }),
        variantRow({ matchedCroSplitTest: matchedTest }),
      ]),
    );
    vi.mocked(dao.findTestById).mockResolvedValue({
      test: croTest({
        id: "existing-test",
        name: "Old test name",
        startsOn: "2026-05-25",
        splitNotes: "Old split notes",
        notes: "Keep parent notes",
        intelligemsExperienceId: EXPERIENCE_ID,
      }),
      members: [
        croMember({
          id: "control-member",
          role: "control",
          destinationUrl: CONTROL_URL,
          amazonAttributionCampaignName: "Old control campaign",
          amazonAttributionAdGroupName: "Old control ad group",
          amazonAttributionKey: "old-control-key",
          canonicalAdGroupKey: "old-control-canonical-key",
          splitPercentage: "60.00",
          notes: "Keep control notes",
        }),
        croMember({
          id: "variant-member",
          role: "variant",
          destinationUrl: VARIANT_URL,
          amazonAttributionCampaignName: "Old variant campaign",
          amazonAttributionAdGroupName: "Old variant ad group",
          amazonAttributionKey: "old-variant-key",
          canonicalAdGroupKey: "old-variant-canonical-key",
          splitPercentage: "40.00",
          notes: "Keep variant notes",
        }),
      ],
    });

    const previewResult = await previewIntelligemsExperienceUrlTest(db, {
      experienceId: EXPERIENCE_ID,
      today: TODAY,
    });

    expect(previewResult).toMatchObject({
      status: "preview",
      preview: {
        operation: "update",
        statusChange: null,
        controlUrlChange: null,
        memberUrlChanges: { added: [], removed: [] },
        testFieldEffects: expect.arrayContaining([
          expect.objectContaining({
            field: "startsOn",
            from: "2026-05-25",
            to: "2026-06-01",
            changed: true,
          }),
          expect.objectContaining({
            field: "status",
            from: "active",
            to: "active",
            changed: false,
          }),
        ]),
        memberEffects: expect.arrayContaining([
          expect.objectContaining({
            label: `Control · ${CONTROL_URL}`,
            change: "updated",
            fields: expect.arrayContaining([
              expect.objectContaining({
                field: "amazonAttributionCampaignName",
                from: "Old control campaign",
                to: "NECKCREAM_META_USA_20260601",
                changed: true,
              }),
              expect.objectContaining({
                field: "splitPercentage",
                from: "60.00",
                to: "50.00",
                changed: true,
              }),
              expect.objectContaining({
                field: "destinationUrl",
                from: CONTROL_URL,
                to: CONTROL_URL,
                changed: false,
              }),
            ]),
          }),
        ]),
        finalActionLabel: "Update CRO test",
      },
    });
    if (previewResult.status !== "preview") {
      throw new Error("Expected an update reconciliation preview.");
    }
    expect(previewResult.preview.testFieldEffects).toHaveLength(10);
    expect(previewResult.preview.memberEffects).toHaveLength(2);
    expect(
      previewResult.preview.memberEffects.every(
        (member) => member.fields.length === 10,
      ),
    ).toBe(true);

    const result = await confirmIntelligemsExperienceUrlTest(db, {
      experienceId: EXPERIENCE_ID,
      previewFingerprint: previewResult.preview.fingerprint,
      actor: ACTOR,
      today: TODAY,
    });

    expect(result).toMatchObject({
      status: "success",
      operation: "update",
      testId: "existing-test",
    });
    expect(updateCroSplitTestMock).toHaveBeenCalledTimes(1);
    expect(createCroSplitTestMock).not.toHaveBeenCalled();
  });

  it("rejects a stale preview without mutating", async () => {
    fetchComparisonMock.mockResolvedValue(
      comparisonForRows([controlRow(), variantRow()]),
    );

    const result = await confirmIntelligemsExperienceUrlTest(db, {
      experienceId: EXPERIENCE_ID,
      previewFingerprint: "stale-preview-fingerprint",
      actor: ACTOR,
      today: TODAY,
    });

    expect(result).toEqual({
      status: "conflict",
      message:
        "The reconciliation preview is stale. Refresh the preview before confirming.",
    });
    expect(createCroSplitTestMock).not.toHaveBeenCalled();
    expect(updateCroSplitTestMock).not.toHaveBeenCalled();
  });

  it("creates a CRO split test from unambiguous Intelligems and Meta mappings", async () => {
    fetchComparisonMock.mockResolvedValue(
      comparisonForRows([controlRow(), variantRow()]),
    );

    const result = await reconcileIntelligemsExperienceUrlTest(db, {
      experienceId: EXPERIENCE_ID,
      actor: ACTOR,
      today: TODAY,
    });

    expect(result).toEqual({
      status: "success",
      operation: "create",
      testId: "created-test",
      message: "CRO split test inferred from synced Intelligems data.",
      warnings: [],
    });

    const call = createCroSplitTestMock.mock.calls[0];
    if (call === undefined) throw new Error("Expected create call.");
    expect(call[1].draft).toMatchObject({
      name: "Neck URL test",
      productSlug: "neck_cream",
      channelSlug: "meta",
      controlUrl: CONTROL_URL,
      startsOn: "2026-06-01",
      status: "active",
    });
    expect(call[1].draft.members.map((member) => member.role)).toEqual([
      "control",
      "variant",
    ]);
  });

  it("rejects ambiguous latest-effective control Meta mappings", async () => {
    fetchComparisonMock.mockResolvedValue(
      comparisonForRows([controlRow(), variantRow()]),
    );
    queueControlMappings([
      controlMetaMapping({
        adGroupName: "Control A",
        destinationUrl: `${CONTROL_URL}?utm_source=a`,
      }),
      controlMetaMapping({
        adGroupName: "Control B",
        canonicalAdGroupKey: "control-key-b",
        destinationUrl: `${CONTROL_URL}?utm_source=b`,
      }),
    ]);

    const result = await reconcileIntelligemsExperienceUrlTest(db, {
      experienceId: EXPERIENCE_ID,
      actor: ACTOR,
      today: TODAY,
    });

    expect(result).toEqual({
      status: "invalid",
      errors: [
        "Multiple effective Meta ad-group URL mappings normalize to the Intelligems origin/control URL.",
      ],
    });
    expect(createCroSplitTestMock).not.toHaveBeenCalled();
    expect(updateCroSplitTestMock).not.toHaveBeenCalled();
  });

  it("rejects control Meta mappings that only match after URL normalization", async () => {
    fetchComparisonMock.mockResolvedValue(
      comparisonForRows([controlRow(), variantRow()]),
    );
    queueControlMappings([
      controlMetaMapping({
        destinationUrl: `${CONTROL_URL}?utm_source=meta`,
      }),
    ]);

    const result = await reconcileIntelligemsExperienceUrlTest(db, {
      experienceId: EXPERIENCE_ID,
      actor: ACTOR,
      today: TODAY,
    });

    expect(result).toEqual({
      status: "invalid",
      errors: [
        "The effective Meta ad-group URL mapping for the Intelligems origin/control URL only matches after normalization; update the Meta mapping destination URL before automatic reconciliation.",
      ],
    });
    expect(createCroSplitTestMock).not.toHaveBeenCalled();
    expect(updateCroSplitTestMock).not.toHaveBeenCalled();
  });

  it("rejects duplicate Intelligems variant URLs before writing", async () => {
    fetchComparisonMock.mockResolvedValue(
      comparisonForRows([
        controlRow(),
        variantRow(),
        variantRow({
          memberId: "member-variant-2",
          variationId: "variation-variant-2",
          redirectId: "redirect-variant-2",
          variationName: "Variant B",
        }),
      ]),
    );

    const result = await reconcileIntelligemsExperienceUrlTest(db, {
      experienceId: EXPERIENCE_ID,
      actor: ACTOR,
      today: TODAY,
    });

    expect(result).toEqual({
      status: "invalid",
      errors: [
        "Variant B: Intelligems has more than one row for https://example.com/variant.",
      ],
    });
    expect(createCroSplitTestMock).not.toHaveBeenCalled();
    expect(updateCroSplitTestMock).not.toHaveBeenCalled();
  });

  it("rejects missing variant product mappings before writing", async () => {
    fetchComparisonMock.mockResolvedValue(
      comparisonForRows([
        controlRow(),
        variantRow({
          matchedDestinationUrlMapping: null,
          matchedDestinationUrlMappings: [],
        }),
      ]),
    );

    const result = await reconcileIntelligemsExperienceUrlTest(db, {
      experienceId: EXPERIENCE_ID,
      actor: ACTOR,
      today: TODAY,
    });

    expect(result).toEqual({
      status: "invalid",
      errors: [
        "Variant A: Missing active product URL mapping for https://example.com/variant.",
      ],
    });
    expect(createCroSplitTestMock).not.toHaveBeenCalled();
    expect(updateCroSplitTestMock).not.toHaveBeenCalled();
  });

  it("rejects variant product and Meta mapping bucket mismatches before writing", async () => {
    const destinationMapping = matchedDestinationUrlMapping({
      productSlug: "face_cream",
    });
    fetchComparisonMock.mockResolvedValue(
      comparisonForRows([
        controlRow(),
        variantRow({
          matchedDestinationUrlMapping: destinationMapping,
          matchedDestinationUrlMappings: [destinationMapping],
        }),
      ]),
    );

    const result = await reconcileIntelligemsExperienceUrlTest(db, {
      experienceId: EXPERIENCE_ID,
      actor: ACTOR,
      today: TODAY,
    });

    expect(result).toEqual({
      status: "invalid",
      errors: [
        "Variant A: Product mapping and Meta ad-group mapping resolve to different buckets.",
      ],
    });
    expect(createCroSplitTestMock).not.toHaveBeenCalled();
    expect(updateCroSplitTestMock).not.toHaveBeenCalled();
  });

  it("blocks updates when the matched CRO test already has a winner", async () => {
    const matchedTest = matchedCroSplitTest();
    fetchComparisonMock.mockResolvedValue(
      comparisonForRows([
        controlRow({ matchedCroSplitTest: matchedTest }),
        variantRow({ matchedCroSplitTest: matchedTest }),
      ]),
    );
    vi.mocked(dao.findTestById).mockResolvedValueOnce({
      test: croTest({
        id: "existing-test",
        winnerMemberId: "winner-member",
      }),
      members: [],
    });

    const result = await reconcileIntelligemsExperienceUrlTest(db, {
      experienceId: EXPERIENCE_ID,
      actor: ACTOR,
      today: TODAY,
    });

    expect(result).toEqual({
      status: "invalid",
      errors: [
        "Automatic Intelligems reconciliation is disabled for CRO tests that already have a winner decision.",
      ],
    });
    expect(updateCroSplitTestMock).not.toHaveBeenCalled();
  });

  it("updates matched CRO split tests by replacing local-only members from Intelligems", async () => {
    const matchedTest = matchedCroSplitTest();
    fetchComparisonMock.mockResolvedValue(
      comparisonForRows([
        controlRow({ matchedCroSplitTest: matchedTest }),
        variantRow({ matchedCroSplitTest: matchedTest }),
        localOnlyCroMemberRow(matchedTest),
      ]),
    );
    vi.mocked(dao.findTestById).mockResolvedValueOnce({
      test: croTest({ id: "existing-test" }),
      members: [
        croMember({
          id: "control-member",
          role: "control",
          destinationUrl: CONTROL_URL,
          amazonAttributionAdGroupName: "Control",
          canonicalAdGroupKey: "control-key",
        }),
        croMember({
          id: "variant-member",
          role: "variant",
          destinationUrl: VARIANT_URL,
          canonicalAdGroupKey: "variant-key",
        }),
        croMember({
          id: "local-only-member",
          role: "variant",
          destinationUrl: "https://example.com/local-only",
          amazonAttributionAdGroupName: "Local only",
          canonicalAdGroupKey: "local-only-key",
          splitPercentage: "10.00",
        }),
      ],
    });

    const result = await reconcileIntelligemsExperienceUrlTest(db, {
      experienceId: EXPERIENCE_ID,
      actor: ACTOR,
      today: TODAY,
    });

    expect(result).toMatchObject({
      status: "success",
      operation: "update",
      testId: "existing-test",
    });
    const call = updateCroSplitTestMock.mock.calls[0];
    if (call === undefined) throw new Error("Expected update call.");
    expect(
      call[1].draft.members.map((member) => member.destinationUrl),
    ).toEqual([CONTROL_URL, VARIANT_URL]);
  });

  it("rejects ambiguous local CRO split-test candidates before writing", async () => {
    const matchedTest = matchedCroSplitTest();
    fetchComparisonMock.mockResolvedValue(
      comparisonForRows([
        controlRow({ matchedCroSplitTest: matchedTest }),
        variantRow({
          matchedCroSplitTest: matchedTest,
          mismatchReasons: [
            {
              code: "ambiguous_cro_split_test_mapping",
              message:
                "Multiple local CRO split tests match this Intelligems origin or destination URL.",
            },
          ],
        }),
      ]),
    );

    const result = await reconcileIntelligemsExperienceUrlTest(db, {
      experienceId: EXPERIENCE_ID,
      actor: ACTOR,
      today: TODAY,
    });

    expect(result).toEqual({
      status: "invalid",
      errors: [
        "Variant A: Multiple local CRO split tests match this Intelligems origin or destination URL.",
      ],
    });
    expect(updateCroSplitTestMock).not.toHaveBeenCalled();
  });

  it("conflicts before updating from a stale CRO comparison version", async () => {
    const matchedTest = matchedCroSplitTest();
    fetchComparisonMock.mockResolvedValue(
      comparisonForRows([
        controlRow({ matchedCroSplitTest: matchedTest }),
        variantRow({ matchedCroSplitTest: matchedTest }),
      ]),
    );
    vi.mocked(dao.findTestById).mockResolvedValueOnce({
      test: croTest({ id: "existing-test", version: 2 }),
      members: [
        croMember({
          id: "control-member",
          role: "control",
          destinationUrl: CONTROL_URL,
          amazonAttributionAdGroupName: "Control",
          canonicalAdGroupKey: "control-key",
        }),
        croMember({
          id: "variant-member",
          role: "variant",
          destinationUrl: VARIANT_URL,
          canonicalAdGroupKey: "variant-key",
        }),
        croMember({
          id: "local-only-member",
          role: "variant",
          destinationUrl: "https://example.com/local-only",
          amazonAttributionAdGroupName: "Local only",
          canonicalAdGroupKey: "local-only-key",
          splitPercentage: "10.00",
        }),
      ],
    });

    const result = await reconcileIntelligemsExperienceUrlTest(db, {
      experienceId: EXPERIENCE_ID,
      actor: ACTOR,
      today: TODAY,
    });

    expect(result).toEqual({
      status: "conflict",
      message:
        "The matched CRO split test changed before reconciliation saved.",
    });
    expect(updateCroSplitTestMock).not.toHaveBeenCalled();
  });

  it("updates a matched CRO split test and preserves existing member notes", async () => {
    const matchedTest = matchedCroSplitTest();
    const sharedCanonicalKey = "shared-attribution-key";
    const sharedVariantMetaMapping = variantMetaMapping({
      canonicalAdGroupKey: sharedCanonicalKey,
    });
    fetchComparisonMock.mockResolvedValue(
      comparisonForRows([
        controlRow({ matchedCroSplitTest: matchedTest }),
        variantRow({
          matchedCroSplitTest: matchedTest,
          matchedMetaAdGroupUrlMapping: sharedVariantMetaMapping,
          matchedMetaAdGroupUrlMappings: [sharedVariantMetaMapping],
        }),
      ]),
    );
    queueControlMappings([
      controlMetaMapping({ canonicalAdGroupKey: sharedCanonicalKey }),
    ]);
    vi.mocked(dao.findTestById).mockResolvedValueOnce({
      test: croTest({
        id: "existing-test",
        notes: "Keep parent notes",
      }),
      members: [
        croMember({
          id: "control-member",
          role: "control",
          destinationUrl: CONTROL_URL,
          canonicalAdGroupKey: sharedCanonicalKey,
          notes: "Keep control notes",
        }),
        croMember({
          id: "variant-member",
          role: "variant",
          destinationUrl: VARIANT_URL,
          canonicalAdGroupKey: sharedCanonicalKey,
          notes: "Keep variant notes",
        }),
      ],
    });

    const result = await reconcileIntelligemsExperienceUrlTest(db, {
      experienceId: EXPERIENCE_ID,
      actor: ACTOR,
      today: TODAY,
    });

    expect(result).toMatchObject({
      status: "success",
      operation: "update",
      testId: "existing-test",
    });

    const call = updateCroSplitTestMock.mock.calls[0];
    if (call === undefined) throw new Error("Expected update call.");
    expect(call[1].draft.notes).toBe("Keep parent notes");
    expect(
      call[1].draft.members.map((member) => ({
        role: member.role,
        notes: member.notes,
      })),
    ).toEqual([
      { role: "control", notes: "Keep control notes" },
      { role: "variant", notes: "Keep variant notes" },
    ]);
  });

  it("preserves member notes by unique role and canonical key when the URL changed", async () => {
    const matchedTest = matchedCroSplitTest();
    fetchComparisonMock.mockResolvedValue(
      comparisonForRows([
        controlRow({ matchedCroSplitTest: matchedTest }),
        variantRow({ matchedCroSplitTest: matchedTest }),
      ]),
    );
    vi.mocked(dao.findTestById).mockResolvedValueOnce({
      test: croTest({ id: "existing-test" }),
      members: [
        croMember({
          id: "variant-member",
          role: "variant",
          destinationUrl: "https://example.com/old-variant",
          canonicalAdGroupKey: "variant-key",
          notes: "Keep unique canonical note",
        }),
      ],
    });

    const result = await reconcileIntelligemsExperienceUrlTest(db, {
      experienceId: EXPERIENCE_ID,
      actor: ACTOR,
      today: TODAY,
    });

    expect(result).toMatchObject({
      status: "success",
      operation: "update",
    });
    const call = updateCroSplitTestMock.mock.calls[0];
    if (call === undefined) throw new Error("Expected update call.");
    const variantMember = call[1].draft.members.find(
      (member): boolean => member.role === "variant",
    );
    expect(variantMember?.notes).toBe("Keep unique canonical note");
  });

  it("does not preserve member notes from duplicate same-role canonical keys", async () => {
    const matchedTest = matchedCroSplitTest();
    fetchComparisonMock.mockResolvedValue(
      comparisonForRows([
        controlRow({ matchedCroSplitTest: matchedTest }),
        variantRow({ matchedCroSplitTest: matchedTest }),
      ]),
    );
    vi.mocked(dao.findTestById).mockResolvedValueOnce({
      test: croTest({ id: "existing-test" }),
      members: [
        croMember({
          id: "variant-member-a",
          role: "variant",
          destinationUrl: "https://example.com/old-variant-a",
          canonicalAdGroupKey: "variant-key",
          notes: "Do not copy A",
        }),
        croMember({
          id: "variant-member-b",
          role: "variant",
          destinationUrl: "https://example.com/old-variant-b",
          canonicalAdGroupKey: "variant-key",
          notes: "Do not copy B",
        }),
      ],
    });

    const result = await reconcileIntelligemsExperienceUrlTest(db, {
      experienceId: EXPERIENCE_ID,
      actor: ACTOR,
      today: TODAY,
    });

    expect(result).toMatchObject({
      status: "success",
      operation: "update",
    });
    const call = updateCroSplitTestMock.mock.calls[0];
    if (call === undefined) throw new Error("Expected update call.");
    const variantMember = call[1].draft.members.find(
      (member): boolean => member.role === "variant",
    );
    expect(variantMember?.notes).toBe(
      "Merged from Intelligems variation Variant A.",
    );
  });
});

function queueControlMappings(
  rows: readonly MatchedMetaAdGroupUrlMapping[],
): void {
  dbMockState.controlMappings = [...rows];
}

function createMockDao(): CroSplitTestAdminDao {
  return {
    createTest: vi.fn(async () => ({
      test: croTest({ id: "created-test" }),
      members: [],
    })),
    updateTest: vi.fn(async () => ({
      test: croTest({ id: "existing-test", version: 2 }),
      members: [],
    })),
    setTestStatus: vi.fn(async () => ({
      test: croTest({ id: "existing-test" }),
      members: [],
    })),
    setInitialWinner: vi.fn(async () => ({
      test: croTest({ id: "existing-test", version: 2 }),
      members: [],
    })),
    chooseWinner: vi.fn(async (): Promise<CroSplitTestMutationResult> => {
      return {
        status: "success",
        test: croTest({ id: "existing-test", version: 2 }),
        members: [],
        snapshot: snapshot("existing-test", "choose_winner"),
        warnings: [],
      };
    }),
    findTestById: vi.fn(async () => null),
    findDuplicateActiveWindow: vi.fn(async () => null),
    hasLookups: vi.fn(async () => true),
    findMissingAttributionMembers: vi.fn(async () => []),
    createSnapshot: vi.fn(async () => snapshot("existing-test", "update")),
  };
}

function comparisonForRows(
  rows: readonly (
    IntelligemsUrlComparisonMemberRow | IntelligemsLocalCroMemberGapRow
  )[],
): IntelligemsUrlMappingComparison {
  const experience: IntelligemsExperienceUrlComparison = {
    experienceId: EXPERIENCE_ID,
    name: "Neck URL test",
    type: "content/url",
    status: "started",
    startedOn: "2026-06-01",
    endedOn: null,
    fetchedAt: new Date("2026-06-08T12:00:00.000Z"),
    rows: [...rows],
    mismatchReasons: [],
    suggestedActions: [],
  };
  return {
    experiences: [experience],
    rows: [...rows],
    totals: {
      experienceCount: 1,
      rowCount: rows.length,
      mismatchedRowCount: 0,
      suggestedActionCount: 0,
    },
  };
}

function localOnlyCroMemberRow(
  matchedTest: MatchedCroSplitTest,
): IntelligemsLocalCroMemberGapRow {
  return {
    kind: "local_cro_member",
    experienceId: EXPERIENCE_ID,
    experienceName: "Neck URL test",
    experienceType: "content/url",
    experienceStatus: "started",
    startedOn: "2026-06-01",
    endedOn: null,
    normalizedDestinationUrl: "https://example.com/local-only",
    matchedCroSplitTest: matchedTest,
    matchedCroSplitTestMember: {
      id: "local-only-member",
      testId: matchedTest.id,
      role: "variant",
      destinationUrl: "https://example.com/local-only",
      splitPercentage: "10.00",
      amazonAttributionCampaignName: "NECKCREAM_META_USA_20260601",
      amazonAttributionAdGroupName: "Local only",
      canonicalAdGroupKey: "local-only-key",
    },
    mismatchReasons: [
      {
        code: "local_cro_member_missing_from_intelligems",
        message:
          "Local derived CRO member does not appear in the latest Intelligems split URL members for this experience.",
      },
    ],
    suggestedActions: [],
  };
}

function controlRow(
  overrides: Partial<IntelligemsUrlComparisonMemberRow> = {},
): IntelligemsUrlComparisonMemberRow {
  return memberRow({
    memberId: "member-control",
    variationId: "variation-control",
    redirectId: "redirect-control",
    variationName: "Control",
    isControl: true,
    destinationUrl: CONTROL_URL,
    normalizedDestinationUrl: CONTROL_URL,
    splitPercentage: "50.00",
    matchedDestinationUrlMapping: null,
    matchedDestinationUrlMappings: [],
    matchedMetaAdGroupUrlMapping: null,
    matchedMetaAdGroupUrlMappings: [],
    ...overrides,
  });
}

function variantRow(
  overrides: Partial<IntelligemsUrlComparisonMemberRow> = {},
): IntelligemsUrlComparisonMemberRow {
  const destinationMapping = matchedDestinationUrlMapping();
  const metaMapping = variantMetaMapping();
  return memberRow({
    memberId: "member-variant",
    variationId: "variation-variant",
    redirectId: "redirect-variant",
    variationName: "Variant A",
    isControl: false,
    destinationUrl: VARIANT_URL,
    normalizedDestinationUrl: VARIANT_URL,
    splitPercentage: "50.00",
    matchedDestinationUrlMapping: destinationMapping,
    matchedDestinationUrlMappings: [destinationMapping],
    matchedMetaAdGroupUrlMapping: metaMapping,
    matchedMetaAdGroupUrlMappings: [metaMapping],
    ...overrides,
  });
}

function memberRow(
  overrides: Partial<IntelligemsUrlComparisonMemberRow>,
): IntelligemsUrlComparisonMemberRow {
  return {
    kind: "intelligems_member",
    experienceId: EXPERIENCE_ID,
    experienceName: "Neck URL test",
    experienceType: "content/url",
    experienceStatus: "started",
    startedOn: "2026-06-01",
    endedOn: null,
    memberId: "member",
    variationId: "variation",
    redirectId: "redirect",
    variationName: "Variation",
    isControl: false,
    splitPercentage: "50.00",
    originUrl: CONTROL_URL,
    destinationUrl: VARIANT_URL,
    normalizedOriginUrl: CONTROL_URL,
    normalizedDestinationUrl: VARIANT_URL,
    matchedDestinationUrlMapping: matchedDestinationUrlMapping(),
    matchedDestinationUrlMappings: [matchedDestinationUrlMapping()],
    matchedMetaAdGroupUrlMapping: variantMetaMapping(),
    matchedMetaAdGroupUrlMappings: [variantMetaMapping()],
    matchedCroSplitTest: null,
    matchedCroSplitTestMember: null,
    mismatchReasons: [],
    suggestedActions: [],
    ...overrides,
  };
}

function matchedDestinationUrlMapping(
  overrides: Partial<MatchedDestinationUrlMapping> = {},
): MatchedDestinationUrlMapping {
  return {
    id: "destination-mapping-variant",
    destinationUrl: VARIANT_URL,
    channelSlug: "meta",
    countryCode: "USA",
    productSlug: "neck_cream",
    label: "Variant URL",
    ...overrides,
  };
}

function controlMetaMapping(
  overrides: Partial<MatchedMetaAdGroupUrlMapping> = {},
): MatchedMetaAdGroupUrlMapping {
  return {
    channelSlug: "meta",
    destinationUrl: CONTROL_URL,
    effectiveFrom: "2026-06-01",
    campaignName: "NECKCREAM_META_USA_20260601",
    adGroupName: "Control",
    canonicalAdGroupKey: "control-key",
    productSlug: "neck_cream",
    countryCode: "USA",
    label: "Control",
    uniqueUrlId: "control-url-id",
    ...overrides,
  };
}

function variantMetaMapping(
  overrides: Partial<MatchedMetaAdGroupUrlMapping> = {},
): MatchedMetaAdGroupUrlMapping {
  return {
    channelSlug: "meta",
    destinationUrl: VARIANT_URL,
    effectiveFrom: "2026-06-01",
    campaignName: "NECKCREAM_META_USA_20260601",
    adGroupName: "Variant",
    canonicalAdGroupKey: "variant-key",
    productSlug: "neck_cream",
    countryCode: "USA",
    label: "Variant",
    uniqueUrlId: "variant-url-id",
    ...overrides,
  };
}

function matchedCroSplitTest(
  overrides: Partial<MatchedCroSplitTest> = {},
): MatchedCroSplitTest {
  return {
    id: "existing-test",
    name: "Existing test",
    productSlug: "neck_cream",
    channelSlug: "meta",
    controlUrl: CONTROL_URL,
    startsOn: "2026-06-01",
    endsOn: null,
    status: "active",
    version: 1,
    ...overrides,
  };
}

function croTest(overrides: Partial<CroSplitTest> = {}): CroSplitTest {
  const now = new Date("2026-06-08T12:00:00.000Z");
  return {
    id: "existing-test",
    name: "Existing test",
    productSlug: "neck_cream",
    channelSlug: "meta",
    controlUrl: CONTROL_URL,
    startsOn: "2026-06-01",
    endsOn: null,
    splitNotes: null,
    notes: null,
    intelligemsExperienceId: null,
    status: "active",
    winnerMemberId: null,
    winnerEffectiveDate: null,
    winnerChosenAt: null,
    winnerChosenByClerkUserId: null,
    winnerChosenByEmail: null,
    version: 1,
    createdAt: now,
    updatedAt: now,
    createdByClerkUserId: "user-1",
    updatedByClerkUserId: "user-1",
    createdByEmail: "admin@example.com",
    updatedByEmail: "admin@example.com",
    ...overrides,
  };
}

function croMember(
  overrides: Partial<CroSplitTestMember> = {},
): CroSplitTestMember {
  const now = new Date("2026-06-08T12:00:00.000Z");
  return {
    id: "member",
    testId: "existing-test",
    role: "variant",
    destinationUrl: VARIANT_URL,
    amazonAttributionCampaignName: "NECKCREAM_META_USA_20260601",
    amazonAttributionAdGroupName: "Variant",
    amazonAttributionKey: JSON.stringify([
      "NECKCREAM_META_USA_20260601",
      "Variant",
    ]),
    canonicalAdGroupKey: "variant-key",
    intelligemsVariationId: null,
    intelligemsRedirectId: null,
    splitPercentage: "50.00",
    notes: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function snapshot(testId: string, operation: string): CroSplitTestSnapshot {
  return {
    id: `snapshot-${operation}`,
    testId,
    testVersion: 1,
    operation,
    snapshot: {},
    actorClerkUserId: "user-1",
    actorEmail: "admin@example.com",
    reason: null,
    createdAt: new Date("2026-06-08T12:00:00.000Z"),
  };
}
