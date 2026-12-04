import type {
  CroSplitTest,
  CroSplitTestMember,
  CroSplitTestSnapshot,
} from "../db/db.types";
import type { CroSplitTestDraft } from "./cro-split-test-validation.types";

export type CroSplitTestOperation =
  "create" | "update" | "archive" | "restore" | "choose_winner";

export interface CroSplitTestActor {
  clerkUserId: string;
  email: string | null;
}

export interface CreateCroSplitTestInput {
  draft: CroSplitTestDraft;
  actor: CroSplitTestActor;
  reason?: string | null;
  initialWinner?: CreateCroSplitTestInitialWinnerInput | null;
}

export interface CreateCroSplitTestInitialWinnerInput {
  memberIndex: number;
  winnerEffectiveDate: string;
  reason?: string | null;
  today?: string;
}

export interface UpdateCroSplitTestInput {
  id: string;
  version: number;
  draft: CroSplitTestDraft;
  actor: CroSplitTestActor;
  reason?: string | null;
}

export interface SetCroSplitTestStatusInput {
  id: string;
  version: number;
  operation: Extract<CroSplitTestOperation, "archive" | "restore">;
  actor: CroSplitTestActor;
  reason?: string | null;
}

export interface ChooseCroSplitTestWinnerInput {
  id: string;
  version: number;
  winnerMemberId: string;
  winnerEffectiveDate: string;
  actor: CroSplitTestActor;
  reason?: string | null;
}

export interface CroSplitTestWithMembers {
  test: CroSplitTest;
  members: CroSplitTestMember[];
}

export interface CroSplitTestConflict {
  attempted: CroSplitTestDraft | null;
  latest: CroSplitTestWithMembers | null;
}

export type CroSplitTestMutationResult =
  | {
      status: "success";
      test: CroSplitTest;
      members: CroSplitTestMember[];
      snapshot: CroSplitTestSnapshot;
      warnings: string[];
    }
  | {
      status: "conflict";
      conflict: CroSplitTestConflict;
    }
  | {
      status: "duplicate";
      existing: CroSplitTest;
    }
  | {
      status: "invalid";
      errors: string[];
    }
  | {
      status: "not_found";
    };

export interface CroSplitTestAdminDao {
  createTest(
    draft: CroSplitTestDraft,
    actor: CroSplitTestActor,
  ): Promise<CroSplitTestWithMembers>;
  updateTest(
    id: string,
    version: number,
    draft: CroSplitTestDraft,
    actor: CroSplitTestActor,
  ): Promise<CroSplitTestWithMembers | null>;
  setTestStatus(
    id: string,
    version: number,
    operation: Extract<CroSplitTestOperation, "archive" | "restore">,
    actor: CroSplitTestActor,
  ): Promise<CroSplitTestWithMembers | null>;
  setInitialWinner(input: {
    id: string;
    version: number;
    winnerMemberId: string;
    winnerEffectiveDate: string;
    actor: CroSplitTestActor;
  }): Promise<CroSplitTestWithMembers | null>;
  chooseWinner(input: {
    id: string;
    version: number;
    winnerMemberId: string;
    winnerEffectiveDate: string;
    actor: CroSplitTestActor;
    reason: string | null;
  }): Promise<CroSplitTestMutationResult>;
  findTestById(id: string): Promise<CroSplitTestWithMembers | null>;
  findDuplicateActiveWindow(
    draft: CroSplitTestDraft,
    excludeId: string | null,
  ): Promise<CroSplitTest | null>;
  hasLookups(input: {
    channelSlug: string;
    productSlug: string;
  }): Promise<boolean>;
  findMissingAttributionMembers(
    draft: CroSplitTestDraft,
  ): Promise<ReadonlyArray<{ campaignName: string; adGroupName: string }>>;
  createSnapshot(input: {
    test: CroSplitTest;
    members: CroSplitTestMember[];
    operation: CroSplitTestOperation;
    actor: CroSplitTestActor;
    reason: string | null;
  }): Promise<CroSplitTestSnapshot>;
}
