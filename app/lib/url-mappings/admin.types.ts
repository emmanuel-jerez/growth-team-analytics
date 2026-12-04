import type {
  DestinationUrlMapping,
  DestinationUrlMappingSnapshot,
} from "../db/db.types";

export type DestinationUrlMappingStatus = "active" | "disabled";
export type DestinationUrlMappingOperation =
  "create" | "update" | "disable" | "restore";

export interface DestinationUrlMappingActor {
  clerkUserId: string;
  email: string | null;
}

export interface DestinationUrlMappingDraft {
  destinationUrl: string;
  channelSlug: string;
  countryCode: string;
  productSlug: string;
  label: string;
  notes: string | null;
}

export interface CreateDestinationUrlMappingInput extends DestinationUrlMappingDraft {
  actor: DestinationUrlMappingActor;
  reason?: string | null;
}

export interface UpdateDestinationUrlMappingInput extends DestinationUrlMappingDraft {
  id: string;
  version: number;
  actor: DestinationUrlMappingActor;
  reason?: string | null;
}

export interface DisableDestinationUrlMappingInput {
  id: string;
  version: number;
  actor: DestinationUrlMappingActor;
  reason?: string | null;
}

export interface RestoreDestinationUrlMappingStatusInput {
  id: string;
  version: number;
  actor: DestinationUrlMappingActor;
  reason?: string | null;
}

export interface RestoreDestinationUrlMappingInput {
  id: string;
  version: number;
  snapshotId: string;
  actor: DestinationUrlMappingActor;
  reason?: string | null;
}

export interface DestinationUrlMappingConflict {
  attempted: DestinationUrlMappingDraft | null;
  latest: DestinationUrlMapping | null;
}

export type DestinationUrlMappingMutationResult =
  | {
      status: "success";
      mapping: DestinationUrlMapping;
      snapshot: DestinationUrlMappingSnapshot;
    }
  | {
      status: "conflict";
      conflict: DestinationUrlMappingConflict;
    }
  | {
      status: "duplicate";
      existing: DestinationUrlMapping;
    }
  | {
      status: "invalid";
      errors: string[];
    }
  | {
      status: "not_found";
    };

export interface DestinationUrlMappingAdminDao {
  createMapping(
    draft: DestinationUrlMappingDraft,
    actor: DestinationUrlMappingActor,
  ): Promise<DestinationUrlMapping>;
  updateMapping(
    id: string,
    version: number,
    draft: DestinationUrlMappingDraft,
    actor: DestinationUrlMappingActor,
  ): Promise<DestinationUrlMapping | null>;
  restoreMapping(
    id: string,
    version: number,
    draft: DestinationUrlMappingDraft,
    actor: DestinationUrlMappingActor,
  ): Promise<DestinationUrlMapping | null>;
  setMappingStatus(
    id: string,
    version: number,
    status: DestinationUrlMappingStatus,
    actor: DestinationUrlMappingActor,
  ): Promise<DestinationUrlMapping | null>;
  findMappingById(id: string): Promise<DestinationUrlMapping | null>;
  findMappingByUrl(
    destinationUrl: string,
  ): Promise<DestinationUrlMapping | null>;
  findSnapshotById(
    snapshotId: string,
  ): Promise<DestinationUrlMappingSnapshot | null>;
  hasBucket(input: {
    channelSlug: string;
    countryCode: string;
    productSlug: string;
  }): Promise<boolean>;
  createSnapshot(input: {
    mapping: DestinationUrlMapping;
    operation: DestinationUrlMappingOperation;
    actor: DestinationUrlMappingActor;
    reason: string | null;
  }): Promise<DestinationUrlMappingSnapshot>;
  cleanupSnapshots(mappingId: string): Promise<void>;
}
