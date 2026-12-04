import { and, desc, eq, lt, notInArray, sql } from "drizzle-orm";

import type { Database } from "../db";
import type {
  DestinationUrlMapping,
  DestinationUrlMappingSnapshot,
} from "../db/db.types";
import {
  channels,
  countries,
  destinationUrlMappingSnapshots,
  destinationUrlMappings,
  products,
} from "../db/schema";
import { normalizeDestinationUrl } from "../ingest/meta-creative-url.server";
import { invalidateAdGroupAnnotationInputCache } from "../intelligems-url-testing/ad-group-annotation-input-cache.server";
import type {
  CreateDestinationUrlMappingInput,
  DestinationUrlMappingActor,
  DestinationUrlMappingAdminDao,
  DestinationUrlMappingDraft,
  DestinationUrlMappingMutationResult,
  DestinationUrlMappingOperation,
  DestinationUrlMappingStatus,
  DisableDestinationUrlMappingInput,
  RestoreDestinationUrlMappingInput,
  RestoreDestinationUrlMappingStatusInput,
  UpdateDestinationUrlMappingInput,
} from "./admin.types";

const MAX_SNAPSHOTS_PER_MAPPING = 20;
const SNAPSHOT_RETENTION_DAYS = 90;

type SnapshotPayload = DestinationUrlMapping;

export async function createDestinationUrlMapping(
  dao: DestinationUrlMappingAdminDao,
  input: CreateDestinationUrlMappingInput,
): Promise<DestinationUrlMappingMutationResult> {
  const validation = await validateDraft(dao, input);
  if (validation.status === "invalid") return validation;

  const duplicate = await dao.findMappingByUrl(validation.draft.destinationUrl);
  if (duplicate !== null) {
    return { status: "duplicate", existing: duplicate };
  }

  const mapping = await dao.createMapping(validation.draft, input.actor);
  invalidateAdGroupAnnotationInputCache();
  const snapshot = await snapshotAndCleanup(dao, {
    mapping,
    operation: "create",
    actor: input.actor,
    reason: normalizeOptionalText(input.reason),
  });

  return { status: "success", mapping, snapshot };
}

export async function updateDestinationUrlMapping(
  dao: DestinationUrlMappingAdminDao,
  input: UpdateDestinationUrlMappingInput,
): Promise<DestinationUrlMappingMutationResult> {
  const validation = await validateDraft(dao, input);
  if (validation.status === "invalid") return validation;

  const duplicate = await dao.findMappingByUrl(validation.draft.destinationUrl);
  if (duplicate !== null && duplicate.id !== input.id) {
    return { status: "duplicate", existing: duplicate };
  }

  const mapping = await dao.updateMapping(
    input.id,
    input.version,
    validation.draft,
    input.actor,
  );
  if (mapping === null) {
    return {
      status: "conflict",
      conflict: {
        attempted: validation.draft,
        latest: await dao.findMappingById(input.id),
      },
    };
  }
  invalidateAdGroupAnnotationInputCache();

  const snapshot = await snapshotAndCleanup(dao, {
    mapping,
    operation: "update",
    actor: input.actor,
    reason: normalizeOptionalText(input.reason),
  });

  return { status: "success", mapping, snapshot };
}

export async function disableDestinationUrlMapping(
  dao: DestinationUrlMappingAdminDao,
  input: DisableDestinationUrlMappingInput,
): Promise<DestinationUrlMappingMutationResult> {
  return setDestinationUrlMappingStatus(dao, {
    id: input.id,
    version: input.version,
    status: "disabled",
    operation: "disable",
    actor: input.actor,
    reason: normalizeOptionalText(input.reason),
  });
}

export async function restoreDestinationUrlMappingStatus(
  dao: DestinationUrlMappingAdminDao,
  input: RestoreDestinationUrlMappingStatusInput,
): Promise<DestinationUrlMappingMutationResult> {
  return setDestinationUrlMappingStatus(dao, {
    id: input.id,
    version: input.version,
    status: "active",
    operation: "restore",
    actor: input.actor,
    reason: normalizeOptionalText(input.reason),
  });
}

export async function restoreDestinationUrlMapping(
  dao: DestinationUrlMappingAdminDao,
  input: RestoreDestinationUrlMappingInput,
): Promise<DestinationUrlMappingMutationResult> {
  const snapshot = await dao.findSnapshotById(input.snapshotId);
  if (snapshot === null || snapshot.mappingId !== input.id) {
    return { status: "not_found" };
  }

  const draft = snapshotToDraft(snapshot.snapshot);
  if (draft === null) {
    return {
      status: "invalid",
      errors: ["Snapshot payload is not a complete URL mapping."],
    };
  }

  const validation = await validateDraft(dao, draft);
  if (validation.status === "invalid") return validation;

  const duplicate = await dao.findMappingByUrl(validation.draft.destinationUrl);
  if (duplicate !== null && duplicate.id !== input.id) {
    return { status: "duplicate", existing: duplicate };
  }

  const restored = await dao.restoreMapping(
    input.id,
    input.version,
    validation.draft,
    input.actor,
  );
  if (restored === null) {
    return {
      status: "conflict",
      conflict: {
        attempted: validation.draft,
        latest: await dao.findMappingById(input.id),
      },
    };
  }
  invalidateAdGroupAnnotationInputCache();

  const restoreSnapshot = await snapshotAndCleanup(dao, {
    mapping: restored,
    operation: "restore",
    actor: input.actor,
    reason: normalizeOptionalText(input.reason),
  });

  return { status: "success", mapping: restored, snapshot: restoreSnapshot };
}

export function createDestinationUrlMappingAdminDao(
  db: Database,
): DestinationUrlMappingAdminDao {
  return {
    async createMapping(draft, actor) {
      const inserted = await db
        .insert(destinationUrlMappings)
        .values({
          ...draft,
          createdByClerkUserId: actor.clerkUserId,
          updatedByClerkUserId: actor.clerkUserId,
          createdByEmail: actor.email,
          updatedByEmail: actor.email,
        })
        .returning();
      return requireReturnedMapping(inserted);
    },

    async updateMapping(id, version, draft, actor) {
      const updated = await db
        .update(destinationUrlMappings)
        .set({
          ...draft,
          version: sql`${destinationUrlMappings.version} + 1`,
          updatedAt: sql`now()`,
          updatedByClerkUserId: actor.clerkUserId,
          updatedByEmail: actor.email,
        })
        .where(
          and(
            eq(destinationUrlMappings.id, id),
            eq(destinationUrlMappings.version, version),
          ),
        )
        .returning();
      return updated[0] ?? null;
    },

    async restoreMapping(id, version, draft, actor) {
      const updated = await db
        .update(destinationUrlMappings)
        .set({
          ...draft,
          status: "active",
          version: sql`${destinationUrlMappings.version} + 1`,
          updatedAt: sql`now()`,
          updatedByClerkUserId: actor.clerkUserId,
          updatedByEmail: actor.email,
        })
        .where(
          and(
            eq(destinationUrlMappings.id, id),
            eq(destinationUrlMappings.version, version),
          ),
        )
        .returning();
      return updated[0] ?? null;
    },

    async setMappingStatus(id, version, status, actor) {
      const updated = await db
        .update(destinationUrlMappings)
        .set({
          status,
          version: sql`${destinationUrlMappings.version} + 1`,
          updatedAt: sql`now()`,
          updatedByClerkUserId: actor.clerkUserId,
          updatedByEmail: actor.email,
        })
        .where(
          and(
            eq(destinationUrlMappings.id, id),
            eq(destinationUrlMappings.version, version),
          ),
        )
        .returning();
      return updated[0] ?? null;
    },

    async findMappingById(id) {
      const rows = await db
        .select()
        .from(destinationUrlMappings)
        .where(eq(destinationUrlMappings.id, id))
        .limit(1);
      return rows[0] ?? null;
    },

    async findMappingByUrl(destinationUrl) {
      const rows = await db
        .select()
        .from(destinationUrlMappings)
        .where(eq(destinationUrlMappings.destinationUrl, destinationUrl))
        .limit(1);
      return rows[0] ?? null;
    },

    async findSnapshotById(snapshotId) {
      const rows = await db
        .select()
        .from(destinationUrlMappingSnapshots)
        .where(eq(destinationUrlMappingSnapshots.id, snapshotId))
        .limit(1);
      return rows[0] ?? null;
    },

    async hasBucket({ channelSlug, countryCode, productSlug }) {
      const [channel, country, product] = await Promise.all([
        db
          .select({ slug: channels.slug })
          .from(channels)
          .where(eq(channels.slug, channelSlug))
          .limit(1),
        db
          .select({ code: countries.code })
          .from(countries)
          .where(eq(countries.code, countryCode))
          .limit(1),
        db
          .select({ slug: products.slug })
          .from(products)
          .where(eq(products.slug, productSlug))
          .limit(1),
      ]);
      return (
        channel[0] !== undefined &&
        country[0] !== undefined &&
        product[0] !== undefined
      );
    },

    async createSnapshot({ mapping, operation, actor, reason }) {
      const inserted = await db
        .insert(destinationUrlMappingSnapshots)
        .values({
          mappingId: mapping.id,
          mappingVersion: mapping.version,
          operation,
          snapshot: mapping,
          actorClerkUserId: actor.clerkUserId,
          actorEmail: actor.email,
          reason,
        })
        .returning();
      const row = inserted[0];
      if (row === undefined) {
        throw new Error("Snapshot insert returned no rows.");
      }
      return row;
    },

    async cleanupSnapshots(mappingId) {
      const cutoff = new Date();
      cutoff.setDate(cutoff.getDate() - SNAPSHOT_RETENTION_DAYS);

      const recentRows = await db
        .select({ id: destinationUrlMappingSnapshots.id })
        .from(destinationUrlMappingSnapshots)
        .where(eq(destinationUrlMappingSnapshots.mappingId, mappingId))
        .orderBy(desc(destinationUrlMappingSnapshots.createdAt))
        .limit(MAX_SNAPSHOTS_PER_MAPPING);
      const idsToKeep = recentRows.map((row): string => row.id);
      if (idsToKeep.length === 0) return;

      await db
        .delete(destinationUrlMappingSnapshots)
        .where(
          and(
            eq(destinationUrlMappingSnapshots.mappingId, mappingId),
            lt(destinationUrlMappingSnapshots.createdAt, cutoff),
            notInArray(destinationUrlMappingSnapshots.id, idsToKeep),
          ),
        );
    },
  };
}

async function setDestinationUrlMappingStatus(
  dao: DestinationUrlMappingAdminDao,
  input: {
    id: string;
    version: number;
    status: DestinationUrlMappingStatus;
    operation: DestinationUrlMappingOperation;
    actor: DestinationUrlMappingActor;
    reason: string | null;
  },
): Promise<DestinationUrlMappingMutationResult> {
  const mapping = await dao.setMappingStatus(
    input.id,
    input.version,
    input.status,
    input.actor,
  );
  if (mapping === null) {
    return {
      status: "conflict",
      conflict: {
        attempted: null,
        latest: await dao.findMappingById(input.id),
      },
    };
  }
  invalidateAdGroupAnnotationInputCache();

  const snapshot = await snapshotAndCleanup(dao, {
    mapping,
    operation: input.operation,
    actor: input.actor,
    reason: input.reason,
  });

  return { status: "success", mapping, snapshot };
}

async function validateDraft(
  dao: DestinationUrlMappingAdminDao,
  input: DestinationUrlMappingDraft,
): Promise<
  | { status: "valid"; draft: DestinationUrlMappingDraft }
  | { status: "invalid"; errors: string[] }
> {
  const errors: string[] = [];
  const normalizedUrl = normalizeDestinationUrl(input.destinationUrl);
  const label = input.label.trim();
  const notes = normalizeOptionalText(input.notes);
  const channelSlug = input.channelSlug.trim();
  const countryCode = input.countryCode.trim();
  const productSlug = input.productSlug.trim();

  if (normalizedUrl === null) {
    errors.push("Destination URL must be a valid HTTP or HTTPS URL.");
  }
  if (label.length === 0) {
    errors.push("Label is required.");
  }
  if (channelSlug.length === 0) {
    errors.push("Channel is required.");
  }
  if (countryCode.length === 0) {
    errors.push("Country is required.");
  }
  if (productSlug.length === 0) {
    errors.push("Product is required.");
  }

  if (errors.length === 0) {
    const hasBucket = await dao.hasBucket({
      channelSlug,
      countryCode,
      productSlug,
    });
    if (!hasBucket) {
      errors.push("Channel, country, and product must be seeded lookup rows.");
    }
  }

  if (errors.length > 0 || normalizedUrl === null) {
    return { status: "invalid", errors };
  }

  return {
    status: "valid",
    draft: {
      destinationUrl: normalizedUrl,
      channelSlug,
      countryCode,
      productSlug,
      label,
      notes,
    },
  };
}

function normalizeOptionalText(
  value: string | null | undefined,
): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

async function snapshotAndCleanup(
  dao: DestinationUrlMappingAdminDao,
  input: {
    mapping: DestinationUrlMapping;
    operation: DestinationUrlMappingOperation;
    actor: DestinationUrlMappingActor;
    reason: string | null;
  },
): Promise<DestinationUrlMappingSnapshot> {
  const snapshot = await dao.createSnapshot(input);
  await dao.cleanupSnapshots(input.mapping.id);
  return snapshot;
}

function snapshotToDraft(payload: unknown): DestinationUrlMappingDraft | null {
  if (!isSnapshotPayload(payload)) return null;
  return {
    destinationUrl: payload.destinationUrl,
    channelSlug: payload.channelSlug,
    countryCode: payload.countryCode,
    productSlug: payload.productSlug,
    label: payload.label,
    notes: payload.notes,
  };
}

function isSnapshotPayload(value: unknown): value is SnapshotPayload {
  if (!isRecord(value)) return false;
  return (
    typeof value["destinationUrl"] === "string" &&
    typeof value["channelSlug"] === "string" &&
    typeof value["countryCode"] === "string" &&
    typeof value["productSlug"] === "string" &&
    typeof value["label"] === "string" &&
    (typeof value["notes"] === "string" || value["notes"] === null)
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function requireReturnedMapping(
  rows: DestinationUrlMapping[],
): DestinationUrlMapping {
  const row = rows[0];
  if (row === undefined) {
    throw new Error("Mapping insert returned no rows.");
  }
  return row;
}
