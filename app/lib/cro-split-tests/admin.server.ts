import { randomUUID } from "node:crypto";

import { and, asc, desc, eq, ne, or, sql, type SQL } from "drizzle-orm";

import type { Database } from "../db";
import type { CroSplitTest, CroSplitTestMember } from "../db/db.types";
import {
  channels,
  croSplitTestMembers,
  croSplitTestSnapshots,
  croSplitTests,
  dailyAttributionPerformance,
  metaAdGroupUrlMappings,
  products,
} from "../db/schema";
import type { CroSplitTestDraft } from "./cro-split-test-validation.types";
import type {
  ChooseCroSplitTestWinnerInput,
  CreateCroSplitTestInput,
  CreateCroSplitTestInitialWinnerInput,
  CroSplitTestActor,
  CroSplitTestAdminDao,
  CroSplitTestMutationResult,
  SetCroSplitTestStatusInput,
  UpdateCroSplitTestInput,
} from "./admin.types";
import { invalidateAdGroupAnnotationInputCache } from "../intelligems-url-testing/ad-group-annotation-input-cache.server";

interface CroSnapshotPayload {
  test: CroSplitTest;
  members: CroSplitTestMember[];
}

type QueryExecutor = Database;

type CroSplitTestUpdateValues = ReturnType<typeof testCoreValues> &
  Pick<
    typeof croSplitTests.$inferInsert,
    "updatedByClerkUserId" | "updatedByEmail"
  > & { updatedAt: SQL };

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export async function createCroSplitTest(
  dao: CroSplitTestAdminDao,
  input: CreateCroSplitTestInput,
): Promise<CroSplitTestMutationResult> {
  const validation = await validateDraftForWrite(dao, input.draft, null);
  if (validation.status === "invalid") return validation;

  const initialWinnerValidation = validateInitialWinnerForCreate(
    validation.draft,
    input.initialWinner ?? null,
  );
  if (initialWinnerValidation.status === "invalid") {
    return initialWinnerValidation;
  }

  const created = await dao.createTest(validation.draft, input.actor);
  let current = created;
  let snapshot = await dao.createSnapshot({
    ...created,
    operation: "create",
    actor: input.actor,
    reason: normalizeOptionalText(input.reason),
  });

  if (initialWinnerValidation.initialWinner !== null) {
    const winner =
      created.members[initialWinnerValidation.initialWinner.memberIndex] ??
      null;
    if (winner === null) {
      return {
        status: "invalid",
        errors: ["Winner must be an existing member of this CRO split test."],
      };
    }
    const updated = await dao.setInitialWinner({
      id: created.test.id,
      version: created.test.version,
      winnerMemberId: winner.id,
      winnerEffectiveDate:
        initialWinnerValidation.initialWinner.winnerEffectiveDate,
      actor: input.actor,
    });
    if (updated === null) {
      return {
        status: "conflict",
        conflict: {
          attempted: validation.draft,
          latest: await dao.findTestById(created.test.id),
        },
      };
    }
    current = updated;
    snapshot = await dao.createSnapshot({
      ...updated,
      operation: "choose_winner",
      actor: input.actor,
      reason: normalizeOptionalText(
        initialWinnerValidation.initialWinner.reason,
      ),
    });
  }

  return {
    status: "success",
    ...current,
    snapshot,
    warnings: await attributionMemberWarnings(dao, validation.draft),
  };
}

export async function updateCroSplitTest(
  dao: CroSplitTestAdminDao,
  input: UpdateCroSplitTestInput,
): Promise<CroSplitTestMutationResult> {
  const validation = await validateDraftForWrite(dao, input.draft, input.id);
  if (validation.status === "invalid") return validation;

  const updated = await dao.updateTest(
    input.id,
    input.version,
    validation.draft,
    input.actor,
  );
  if (updated === null) {
    return {
      status: "conflict",
      conflict: {
        attempted: validation.draft,
        latest: await dao.findTestById(input.id),
      },
    };
  }

  const snapshot = await dao.createSnapshot({
    ...updated,
    operation: "update",
    actor: input.actor,
    reason: normalizeOptionalText(input.reason),
  });

  return {
    status: "success",
    ...updated,
    snapshot,
    warnings: await attributionMemberWarnings(dao, validation.draft),
  };
}

export async function setCroSplitTestStatus(
  dao: CroSplitTestAdminDao,
  input: SetCroSplitTestStatusInput,
): Promise<CroSplitTestMutationResult> {
  const updated = await dao.setTestStatus(
    input.id,
    input.version,
    input.operation,
    input.actor,
  );
  if (updated === null) {
    return {
      status: "conflict",
      conflict: {
        attempted: null,
        latest: await dao.findTestById(input.id),
      },
    };
  }

  const snapshot = await dao.createSnapshot({
    ...updated,
    operation: input.operation,
    actor: input.actor,
    reason: normalizeOptionalText(input.reason),
  });

  return {
    status: "success",
    ...updated,
    snapshot,
    warnings: [],
  };
}

export async function chooseCroSplitTestWinner(
  dao: CroSplitTestAdminDao,
  input: ChooseCroSplitTestWinnerInput,
): Promise<CroSplitTestMutationResult> {
  const effectiveDateValidation = validateWinnerEffectiveDate(
    input.winnerEffectiveDate,
  );
  if (effectiveDateValidation.status === "invalid") {
    return effectiveDateValidation;
  }

  return dao.chooseWinner({
    id: input.id,
    version: input.version,
    winnerMemberId: input.winnerMemberId,
    winnerEffectiveDate: effectiveDateValidation.date,
    actor: input.actor,
    reason: normalizeOptionalText(input.reason),
  });
}

export function createCroSplitTestAdminDao(db: Database): CroSplitTestAdminDao {
  return {
    async createTest(draft, actor) {
      const testId = randomUUID();
      const testInsertQuery = db
        .insert(croSplitTests)
        .values({ ...testInsertValues(draft, actor), id: testId })
        .returning();

      if (draft.members.length === 0) {
        const [inserted] = await db.batch([testInsertQuery]);
        return { test: requireReturnedTest(inserted), members: [] };
      }

      const [inserted, members] = await db.batch([
        testInsertQuery,
        db
          .insert(croSplitTestMembers)
          .values(memberInsertValues(testId, draft))
          .returning(),
      ]);
      return { test: requireReturnedTest(inserted), members };
    },

    async updateTest(id, version, draft, actor) {
      const currentMembers = await selectMembers(db, id);
      const updated = await db
        .update(croSplitTests)
        .set({
          ...testUpdateValues(draft, actor),
          version: sql`${croSplitTests.version} + 1`,
        })
        .where(
          and(eq(croSplitTests.id, id), eq(croSplitTests.version, version)),
        )
        .returning();
      const test = updated[0] ?? null;
      if (test === null) return null;

      if (draft.members.length === 0) {
        await db
          .delete(croSplitTestMembers)
          .where(eq(croSplitTestMembers.testId, id));
        return { test, members: [] };
      }

      const [, members] = await db.batch([
        db
          .delete(croSplitTestMembers)
          .where(eq(croSplitTestMembers.testId, id)),
        db
          .insert(croSplitTestMembers)
          .values(memberInsertValues(test.id, draft, currentMembers))
          .returning(),
      ]);
      return { test, members };
    },

    async setTestStatus(id, version, operation, actor) {
      const status = operation === "archive" ? "archived" : "active";
      const updated = await db
        .update(croSplitTests)
        .set({
          status,
          version: sql`${croSplitTests.version} + 1`,
          updatedAt: sql`now()`,
          updatedByClerkUserId: actor.clerkUserId,
          updatedByEmail: actor.email,
        })
        .where(
          and(eq(croSplitTests.id, id), eq(croSplitTests.version, version)),
        )
        .returning();
      const test = updated[0] ?? null;
      if (test === null) return null;
      const members = await selectMembers(db, test.id);
      return { test, members };
    },

    async setInitialWinner(input) {
      const updated = await db
        .update(croSplitTests)
        .set({
          winnerMemberId: input.winnerMemberId,
          winnerEffectiveDate: input.winnerEffectiveDate,
          winnerChosenAt: sql`now()`,
          winnerChosenByClerkUserId: input.actor.clerkUserId,
          winnerChosenByEmail: input.actor.email,
          version: sql`${croSplitTests.version} + 1`,
          updatedAt: sql`now()`,
          updatedByClerkUserId: input.actor.clerkUserId,
          updatedByEmail: input.actor.email,
        })
        .where(
          and(
            eq(croSplitTests.id, input.id),
            eq(croSplitTests.version, input.version),
            eq(croSplitTests.status, "completed"),
          ),
        )
        .returning();
      const test = updated[0] ?? null;
      if (test === null) return null;
      const members = await selectMembers(db, test.id);
      return { test, members };
    },

    async chooseWinner(input) {
      const testRows = await db
        .select()
        .from(croSplitTests)
        .where(eq(croSplitTests.id, input.id))
        .limit(1);
      const currentTest = testRows[0] ?? null;
      if (currentTest === null) return { status: "not_found" };

      const currentMembers = await selectMembers(db, input.id);
      if (currentTest.version !== input.version) {
        return {
          status: "conflict",
          conflict: {
            attempted: null,
            latest: { test: currentTest, members: currentMembers },
          },
        };
      }

      const winner = currentMembers.find(
        (member) => member.id === input.winnerMemberId,
      );
      const errors = winnerSelectionErrors({
        test: currentTest,
        winner,
        winnerEffectiveDate: input.winnerEffectiveDate,
      });
      if (errors.length > 0) return { status: "invalid", errors };

      if (winner === undefined) {
        return {
          status: "invalid",
          errors: ["Winner must be an existing member of this CRO split test."],
        };
      }

      const isActiveWinnerDecision = currentTest.status === "active";
      if (isActiveWinnerDecision && winner.role === "variant") {
        const mappingErrors = await variantWinnerMappingErrors(db, {
          test: currentTest,
          winner,
          winnerEffectiveDate: input.winnerEffectiveDate,
        });
        if (mappingErrors.length > 0) {
          return { status: "invalid", errors: mappingErrors };
        }
      }

      const updatedRows = await db
        .update(croSplitTests)
        .set({
          status: "completed",
          endsOn: isActiveWinnerDecision
            ? previousIsoDate(input.winnerEffectiveDate)
            : currentTest.endsOn,
          winnerMemberId: winner.id,
          winnerEffectiveDate: input.winnerEffectiveDate,
          winnerChosenAt: sql`now()`,
          winnerChosenByClerkUserId: input.actor.clerkUserId,
          winnerChosenByEmail: input.actor.email,
          version: sql`${croSplitTests.version} + 1`,
          updatedAt: sql`now()`,
          updatedByClerkUserId: input.actor.clerkUserId,
          updatedByEmail: input.actor.email,
        })
        .where(
          and(
            eq(croSplitTests.id, input.id),
            eq(croSplitTests.version, input.version),
          ),
        )
        .returning();
      const updatedTest = updatedRows[0] ?? null;
      if (updatedTest === null) {
        return {
          status: "conflict",
          conflict: {
            attempted: null,
            latest: { test: currentTest, members: currentMembers },
          },
        };
      }

      if (isActiveWinnerDecision && winner.role === "variant") {
        await insertWinnerMapping(db, {
          test: updatedTest,
          winner,
          winnerEffectiveDate: input.winnerEffectiveDate,
        });
      }

      const snapshotRows = await db
        .insert(croSplitTestSnapshots)
        .values({
          testId: updatedTest.id,
          testVersion: updatedTest.version,
          operation: "choose_winner",
          snapshot: {
            test: updatedTest,
            members: currentMembers,
          } satisfies CroSnapshotPayload,
          actorClerkUserId: input.actor.clerkUserId,
          actorEmail: input.actor.email,
          reason: input.reason,
        })
        .returning();
      const snapshot = snapshotRows[0];
      if (snapshot === undefined) {
        throw new Error("CRO split-test snapshot insert returned no rows.");
      }

      return {
        status: "success",
        test: updatedTest,
        members: currentMembers,
        snapshot,
        warnings: [],
      };
    },

    async findTestById(id) {
      const rows = await db
        .select()
        .from(croSplitTests)
        .where(eq(croSplitTests.id, id))
        .limit(1);
      const test = rows[0] ?? null;
      if (test === null) return null;
      return { test, members: await selectMembers(db, test.id) };
    },

    async findDuplicateActiveWindow(draft, excludeId) {
      const rows = await db
        .select()
        .from(croSplitTests)
        .where(
          and(
            eq(croSplitTests.channelSlug, draft.channelSlug),
            eq(croSplitTests.productSlug, draft.productSlug),
            eq(croSplitTests.controlUrl, draft.controlUrl),
            ne(croSplitTests.status, "archived"),
            excludeId === null ? undefined : ne(croSplitTests.id, excludeId),
            sql`${croSplitTests.startsOn} <= COALESCE(${draft.endsOn}, '9999-12-31'::date)`,
            or(
              sql`${croSplitTests.endsOn} IS NULL`,
              sql`${croSplitTests.endsOn} >= ${draft.startsOn}`,
            ),
          ),
        )
        .limit(1);
      return rows[0] ?? null;
    },

    async hasLookups({ channelSlug, productSlug }) {
      const [channelRows, productRows] = await Promise.all([
        db
          .select({ slug: channels.slug })
          .from(channels)
          .where(eq(channels.slug, channelSlug))
          .limit(1),
        db
          .select({ slug: products.slug })
          .from(products)
          .where(eq(products.slug, productSlug))
          .limit(1),
      ]);
      return channelRows[0] !== undefined && productRows[0] !== undefined;
    },

    async findMissingAttributionMembers(draft) {
      const missing: { campaignName: string; adGroupName: string }[] = [];
      for (const member of draft.members) {
        const rows = await db
          .select({ date: dailyAttributionPerformance.date })
          .from(dailyAttributionPerformance)
          .where(
            and(
              eq(
                dailyAttributionPerformance.campaignName,
                member.amazonAttributionCampaignName,
              ),
              eq(
                dailyAttributionPerformance.adGroupName,
                member.amazonAttributionAdGroupName,
              ),
            ),
          )
          .limit(1);
        if (rows[0] === undefined) {
          missing.push({
            campaignName: member.amazonAttributionCampaignName,
            adGroupName: member.amazonAttributionAdGroupName,
          });
        }
      }
      return missing;
    },

    async createSnapshot({ test, members, operation, actor, reason }) {
      const inserted = await db
        .insert(croSplitTestSnapshots)
        .values({
          testId: test.id,
          testVersion: test.version,
          operation,
          snapshot: { test, members } satisfies CroSnapshotPayload,
          actorClerkUserId: actor.clerkUserId,
          actorEmail: actor.email,
          reason,
        })
        .returning();
      const snapshot = inserted[0];
      if (snapshot === undefined) {
        throw new Error("CRO split-test snapshot insert returned no rows.");
      }
      return snapshot;
    },
  };
}

function validateWinnerEffectiveDate(
  value: string,
): { status: "valid"; date: string } | { status: "invalid"; errors: string[] } {
  if (!isValidIsoDate(value)) {
    return {
      status: "invalid",
      errors: ["Winner effective date must be a valid YYYY-MM-DD date."],
    };
  }
  return { status: "valid", date: value };
}

function winnerSelectionErrors({
  test,
  winner,
  winnerEffectiveDate,
}: {
  test: CroSplitTest;
  winner: CroSplitTestMember | undefined;
  winnerEffectiveDate: string;
}): string[] {
  const errors: string[] = [];
  if (test.status !== "active" && test.status !== "completed") {
    errors.push(
      "Winner selection is only available for active or completed CRO split tests.",
    );
  }
  if (test.winnerMemberId !== null) {
    errors.push("This CRO split test already has a winner decision.");
  }
  if (winner === undefined) {
    errors.push("Winner must be an existing member of this CRO split test.");
  }
  if (winnerEffectiveDate <= test.startsOn) {
    errors.push("Winner effective date must be after the test start date.");
  }
  return errors;
}

async function variantWinnerMappingErrors(
  db: QueryExecutor,
  input: {
    test: CroSplitTest;
    winner: CroSplitTestMember;
    winnerEffectiveDate: string;
  },
): Promise<string[]> {
  const duplicateRows = await db
    .select({ destinationUrl: metaAdGroupUrlMappings.destinationUrl })
    .from(metaAdGroupUrlMappings)
    .where(
      and(
        eq(metaAdGroupUrlMappings.channelSlug, input.test.channelSlug),
        eq(metaAdGroupUrlMappings.destinationUrl, input.test.controlUrl),
        eq(metaAdGroupUrlMappings.effectiveFrom, input.winnerEffectiveDate),
      ),
    )
    .limit(1);
  if (duplicateRows[0] !== undefined) {
    return [
      "A Meta ad-group URL mapping already exists for that control URL and effective date.",
    ];
  }

  const currentMapping = await findCurrentControlMapping(db, input);
  if (currentMapping === null) {
    return [
      "No current Meta ad-group URL mapping exists for this control URL before the winner effective date.",
    ];
  }
  return [];
}

async function insertWinnerMapping(
  db: QueryExecutor,
  input: {
    test: CroSplitTest;
    winner: CroSplitTestMember;
    winnerEffectiveDate: string;
  },
): Promise<void> {
  const currentMapping = await findCurrentControlMapping(db, input);
  if (currentMapping === null) {
    throw new Error(
      "Cannot insert CRO winner mapping without a current control mapping.",
    );
  }

  await db.insert(metaAdGroupUrlMappings).values({
    channelSlug: input.test.channelSlug,
    destinationUrl: input.test.controlUrl,
    effectiveFrom: input.winnerEffectiveDate,
    campaignName: input.winner.amazonAttributionCampaignName,
    adGroupName: input.winner.amazonAttributionAdGroupName,
    canonicalAdGroupKey:
      input.winner.canonicalAdGroupKey ?? input.winner.amazonAttributionKey,
    productSlug: input.test.productSlug,
    countryCode: currentMapping.countryCode,
    label: `CRO winner: ${input.test.name}`,
    uniqueUrlId: null,
  });
  invalidateAdGroupAnnotationInputCache();
}

async function findCurrentControlMapping(
  db: QueryExecutor,
  input: {
    test: CroSplitTest;
    winnerEffectiveDate: string;
  },
): Promise<{ countryCode: string } | null> {
  const rows = await db
    .select({ countryCode: metaAdGroupUrlMappings.countryCode })
    .from(metaAdGroupUrlMappings)
    .where(
      and(
        eq(metaAdGroupUrlMappings.channelSlug, input.test.channelSlug),
        eq(metaAdGroupUrlMappings.destinationUrl, input.test.controlUrl),
        sql`${metaAdGroupUrlMappings.effectiveFrom} < ${input.winnerEffectiveDate}`,
      ),
    )
    .orderBy(desc(metaAdGroupUrlMappings.effectiveFrom))
    .limit(1);
  return rows[0] ?? null;
}

function isValidIsoDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) return false;
  return parsed.toISOString().slice(0, 10) === value;
}

function currentIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function previousIsoDate(value: string): string {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  parsed.setUTCDate(parsed.getUTCDate() - 1);
  return parsed.toISOString().slice(0, 10);
}

async function validateDraftForWrite(
  dao: CroSplitTestAdminDao,
  draft: CroSplitTestDraft,
  excludeId: string | null,
): Promise<
  | { status: "valid"; draft: CroSplitTestDraft }
  | { status: "invalid"; errors: string[] }
> {
  const errors: string[] = [];
  const hasLookups = await dao.hasLookups({
    channelSlug: draft.channelSlug,
    productSlug: draft.productSlug,
  });
  if (!hasLookups) {
    errors.push("Product and channel must be seeded lookup rows.");
  }

  const duplicate = await dao.findDuplicateActiveWindow(draft, excludeId);
  if (duplicate !== null) {
    errors.push(
      "Another non-archived CRO split test already overlaps this control URL, product, channel, and date window.",
    );
  }

  if (errors.length > 0) return { status: "invalid", errors };
  return { status: "valid", draft };
}

function validateInitialWinnerForCreate(
  draft: CroSplitTestDraft,
  input: CreateCroSplitTestInitialWinnerInput | null,
):
  | {
      status: "valid";
      initialWinner: CreateCroSplitTestInitialWinnerInput | null;
    }
  | { status: "invalid"; errors: string[] } {
  if (input === null) return { status: "valid", initialWinner: null };

  const errors: string[] = [];
  if (draft.status !== "completed") {
    errors.push("Initial winner can only be chosen for completed CRO tests.");
  }
  if (!Number.isInteger(input.memberIndex) || input.memberIndex < 0) {
    errors.push("Winner must be an existing member of this CRO split test.");
  }
  if (draft.members[input.memberIndex] === undefined) {
    errors.push("Winner must be an existing member of this CRO split test.");
  }

  const effectiveDateValidation = validateWinnerEffectiveDate(
    input.winnerEffectiveDate,
  );
  if (effectiveDateValidation.status === "invalid") {
    errors.push(...effectiveDateValidation.errors);
  } else {
    const today =
      input.today !== undefined && isValidIsoDate(input.today)
        ? input.today
        : currentIsoDate();
    if (effectiveDateValidation.date < draft.startsOn) {
      errors.push("Winner effective date must be on or after the start date.");
    }
    if (effectiveDateValidation.date > today) {
      errors.push("Winner effective date must be today or earlier.");
    }
  }

  if (normalizeOptionalText(input.reason) === null) {
    errors.push("Winner reason is required.");
  }

  if (errors.length > 0) return { status: "invalid", errors };
  return { status: "valid", initialWinner: input };
}

async function attributionMemberWarnings(
  dao: CroSplitTestAdminDao,
  draft: CroSplitTestDraft,
): Promise<string[]> {
  const missing = await dao.findMissingAttributionMembers(draft);
  return missing.map((member): string => {
    return `No ingested Amazon Attribution row currently matches ${member.campaignName} / ${member.adGroupName}.`;
  });
}

function testInsertValues(
  draft: CroSplitTestDraft,
  actor: CroSplitTestActor,
): typeof croSplitTests.$inferInsert {
  return {
    ...testCoreValues(draft),
    createdByClerkUserId: actor.clerkUserId,
    updatedByClerkUserId: actor.clerkUserId,
    createdByEmail: actor.email,
    updatedByEmail: actor.email,
  };
}

function testUpdateValues(
  draft: CroSplitTestDraft,
  actor: CroSplitTestActor,
): CroSplitTestUpdateValues {
  return {
    ...testCoreValues(draft),
    updatedAt: sql`now()`,
    updatedByClerkUserId: actor.clerkUserId,
    updatedByEmail: actor.email,
  };
}

function testCoreValues(
  draft: CroSplitTestDraft,
): Pick<
  typeof croSplitTests.$inferInsert,
  | "name"
  | "productSlug"
  | "channelSlug"
  | "controlUrl"
  | "startsOn"
  | "endsOn"
  | "splitNotes"
  | "notes"
  | "status"
> &
  Partial<Pick<typeof croSplitTests.$inferInsert, "intelligemsExperienceId">> {
  return {
    name: draft.name,
    productSlug: draft.productSlug,
    channelSlug: draft.channelSlug,
    controlUrl: draft.controlUrl,
    startsOn: draft.startsOn,
    endsOn: draft.endsOn,
    splitNotes: draft.splitNotes,
    notes: draft.notes,
    ...(draft.intelligemsExperienceId === undefined
      ? {}
      : { intelligemsExperienceId: draft.intelligemsExperienceId }),
    status: draft.status,
  };
}

function memberInsertValues(
  testId: string,
  draft: CroSplitTestDraft,
  currentMembers: readonly CroSplitTestMember[] = [],
): (typeof croSplitTestMembers.$inferInsert)[] {
  const currentMembersByDestination = new Map(
    currentMembers.map((member) => [member.destinationUrl, member]),
  );

  return draft.members.map((member) => {
    const currentMember = currentMembersByDestination.get(
      member.destinationUrl,
    );
    const hasExplicitIntelligemsSource =
      member.intelligemsVariationId !== undefined ||
      member.intelligemsRedirectId !== undefined;

    return {
      testId,
      role: member.role,
      destinationUrl: member.destinationUrl,
      amazonAttributionCampaignName: member.amazonAttributionCampaignName,
      amazonAttributionAdGroupName: member.amazonAttributionAdGroupName,
      amazonAttributionKey: member.amazonAttributionKey,
      canonicalAdGroupKey: member.canonicalAdGroupKey,
      intelligemsVariationId: hasExplicitIntelligemsSource
        ? (member.intelligemsVariationId ?? null)
        : (currentMember?.intelligemsVariationId ?? null),
      intelligemsRedirectId: hasExplicitIntelligemsSource
        ? (member.intelligemsRedirectId ?? null)
        : (currentMember?.intelligemsRedirectId ?? null),
      splitPercentage: member.splitPercentage,
      notes: member.notes,
    };
  });
}

async function selectMembers(
  db: QueryExecutor,
  testId: string,
): Promise<CroSplitTestMember[]> {
  return db
    .select()
    .from(croSplitTestMembers)
    .where(eq(croSplitTestMembers.testId, testId))
    .orderBy(asc(croSplitTestMembers.createdAt));
}

function requireReturnedTest(rows: CroSplitTest[]): CroSplitTest {
  const row = rows[0];
  if (row === undefined) {
    throw new Error("CRO split-test insert returned no rows.");
  }
  return row;
}

function normalizeOptionalText(
  value: string | null | undefined,
): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}
