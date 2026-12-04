import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
  DestinationUrlMapping,
  DestinationUrlMappingSnapshot,
} from "../db/db.types";
import { invalidateAdGroupAnnotationInputCache } from "../intelligems-url-testing/ad-group-annotation-input-cache.server";
import {
  createDestinationUrlMapping,
  disableDestinationUrlMapping,
  restoreDestinationUrlMapping,
  restoreDestinationUrlMappingStatus,
  updateDestinationUrlMapping,
} from "./admin.server";
import type {
  DestinationUrlMappingActor,
  DestinationUrlMappingAdminDao,
  DestinationUrlMappingDraft,
  DestinationUrlMappingOperation,
} from "./admin.types";

vi.mock(
  "../intelligems-url-testing/ad-group-annotation-input-cache.server",
  () => ({ invalidateAdGroupAnnotationInputCache: vi.fn() }),
);

const invalidateAdGroupAnnotationInputCacheMock = vi.mocked(
  invalidateAdGroupAnnotationInputCache,
);

const ACTOR: DestinationUrlMappingActor = {
  clerkUserId: "user_123",
  email: "ops@example.com",
};

const BASE_DRAFT: DestinationUrlMappingDraft = {
  destinationUrl: "https://amazon.beautyco.example/nc10?utm_source=meta#buy",
  channelSlug: "meta",
  countryCode: "USA",
  productSlug: "neck_cream",
  label: "Neck cream",
  notes: " Launch URL ",
};

beforeEach(() => {
  invalidateAdGroupAnnotationInputCacheMock.mockReset();
});

describe("URL mapping admin actions", () => {
  it("creates normalized mappings with actor metadata and snapshots", async () => {
    const dao = new FakeDestinationUrlMappingAdminDao();

    const result = await createDestinationUrlMapping(dao, {
      ...BASE_DRAFT,
      actor: ACTOR,
      reason: " New campaign ",
    });

    expect(result.status).toBe("success");
    if (result.status !== "success") return;
    expect(result.mapping.destinationUrl).toBe(
      "https://amazon.beautyco.example/nc10",
    );
    expect(result.mapping.createdByClerkUserId).toBe("user_123");
    expect(result.mapping.updatedByEmail).toBe("ops@example.com");
    expect(result.mapping.notes).toBe("Launch URL");
    expect(result.snapshot.operation).toBe("create");
    expect(result.snapshot.reason).toBe("New campaign");
    expect(dao.cleanupCalls).toEqual([result.mapping.id]);
    expect(invalidateAdGroupAnnotationInputCacheMock).toHaveBeenCalledTimes(1);
  });

  it("rejects invalid URL, empty label, and unknown seeded bucket", async () => {
    const dao = new FakeDestinationUrlMappingAdminDao();
    dao.bucketExists = false;

    const result = await createDestinationUrlMapping(dao, {
      ...BASE_DRAFT,
      destinationUrl: "mailto:ops@example.com",
      label: " ",
      actor: ACTOR,
    });

    expect(result).toEqual({
      status: "invalid",
      errors: [
        "Destination URL must be a valid HTTP or HTTPS URL.",
        "Label is required.",
      ],
    });

    const bucketResult = await createDestinationUrlMapping(dao, {
      ...BASE_DRAFT,
      actor: ACTOR,
    });

    expect(bucketResult).toEqual({
      status: "invalid",
      errors: ["Channel, country, and product must be seeded lookup rows."],
    });
    expect(invalidateAdGroupAnnotationInputCacheMock).not.toHaveBeenCalled();
  });

  it("returns duplicate when another row owns the normalized URL", async () => {
    const dao = new FakeDestinationUrlMappingAdminDao();
    const existing = dao.seedMapping({
      id: "mapping_existing",
      destinationUrl: "https://amazon.beautyco.example/nc10",
    });

    const result = await createDestinationUrlMapping(dao, {
      ...BASE_DRAFT,
      actor: ACTOR,
    });

    expect(result).toEqual({ status: "duplicate", existing });
    expect(invalidateAdGroupAnnotationInputCacheMock).not.toHaveBeenCalled();
  });

  it("updates with optimistic concurrency and snapshots the new version", async () => {
    const dao = new FakeDestinationUrlMappingAdminDao();
    const existing = dao.seedMapping({ id: "mapping_1", version: 3 });

    const result = await updateDestinationUrlMapping(dao, {
      ...BASE_DRAFT,
      id: existing.id,
      version: 3,
      label: "Updated label",
      actor: ACTOR,
    });

    expect(result.status).toBe("success");
    if (result.status !== "success") return;
    expect(result.mapping.version).toBe(4);
    expect(result.mapping.label).toBe("Updated label");
    expect(result.snapshot.mappingVersion).toBe(4);
    expect(result.snapshot.operation).toBe("update");
    expect(invalidateAdGroupAnnotationInputCacheMock).toHaveBeenCalledTimes(1);
  });

  it("returns latest mapping when an update version is stale", async () => {
    const dao = new FakeDestinationUrlMappingAdminDao();
    const latest = dao.seedMapping({ id: "mapping_1", version: 4 });

    const result = await updateDestinationUrlMapping(dao, {
      ...BASE_DRAFT,
      id: latest.id,
      version: 3,
      actor: ACTOR,
    });

    expect(result.status).toBe("conflict");
    if (result.status !== "conflict") return;
    expect(result.conflict.latest).toEqual(latest);
    expect(result.conflict.attempted?.destinationUrl).toBe(
      "https://amazon.beautyco.example/nc10",
    );
    expect(invalidateAdGroupAnnotationInputCacheMock).not.toHaveBeenCalled();
  });

  it("disables mappings through a versioned write", async () => {
    const dao = new FakeDestinationUrlMappingAdminDao();
    const existing = dao.seedMapping({ id: "mapping_1", version: 2 });

    const result = await disableDestinationUrlMapping(dao, {
      id: existing.id,
      version: 2,
      actor: ACTOR,
      reason: "No longer in use",
    });

    expect(result.status).toBe("success");
    if (result.status !== "success") return;
    expect(result.mapping.status).toBe("disabled");
    expect(result.mapping.version).toBe(3);
    expect(result.snapshot.operation).toBe("disable");
    expect(invalidateAdGroupAnnotationInputCacheMock).toHaveBeenCalledTimes(1);
  });

  it("restores disabled mappings through a versioned status write", async () => {
    const dao = new FakeDestinationUrlMappingAdminDao();
    const existing = dao.seedMapping({
      id: "mapping_1",
      version: 3,
      status: "disabled",
    });

    const result = await restoreDestinationUrlMappingStatus(dao, {
      id: existing.id,
      version: 3,
      actor: ACTOR,
      reason: "Campaign restarted",
    });

    expect(result.status).toBe("success");
    if (result.status !== "success") return;
    expect(result.mapping.status).toBe("active");
    expect(result.mapping.version).toBe(4);
    expect(result.snapshot.operation).toBe("restore");
    expect(result.snapshot.reason).toBe("Campaign restarted");
    expect(invalidateAdGroupAnnotationInputCacheMock).toHaveBeenCalledTimes(1);
  });

  it("restores from a snapshot as one new active version", async () => {
    const dao = new FakeDestinationUrlMappingAdminDao();
    const existing = dao.seedMapping({
      id: "mapping_1",
      version: 7,
      status: "disabled",
      destinationUrl: "https://amazon.beautyco.example/old",
    });
    const snapshot = dao.seedSnapshot({
      mapping: {
        ...existing,
        destinationUrl: "https://amazon.beautyco.example/nc10",
        label: "Snapshot label",
        status: "active",
        version: 4,
      },
      operation: "update",
    });

    const result = await restoreDestinationUrlMapping(dao, {
      id: existing.id,
      version: 7,
      snapshotId: snapshot.id,
      actor: ACTOR,
    });

    expect(result.status).toBe("success");
    if (result.status !== "success") return;
    expect(result.mapping.status).toBe("active");
    expect(result.mapping.version).toBe(8);
    expect(result.mapping.destinationUrl).toBe(
      "https://amazon.beautyco.example/nc10",
    );
    expect(result.mapping.label).toBe("Snapshot label");
    expect(result.snapshot.operation).toBe("restore");
    expect(invalidateAdGroupAnnotationInputCacheMock).toHaveBeenCalledTimes(1);
  });
});

class FakeDestinationUrlMappingAdminDao implements DestinationUrlMappingAdminDao {
  bucketExists = true;
  cleanupCalls: string[] = [];
  private mappings: Map<string, DestinationUrlMapping> = new Map();
  private snapshots: Map<string, DestinationUrlMappingSnapshot> = new Map();
  private nextMappingNumber = 1;
  private nextSnapshotNumber = 1;

  async createMapping(
    draft: DestinationUrlMappingDraft,
    actor: DestinationUrlMappingActor,
  ): Promise<DestinationUrlMapping> {
    const mapping = makeMapping({
      ...draft,
      id: `mapping_${this.nextMappingNumber}`,
      createdByClerkUserId: actor.clerkUserId,
      updatedByClerkUserId: actor.clerkUserId,
      createdByEmail: actor.email,
      updatedByEmail: actor.email,
    });
    this.nextMappingNumber += 1;
    this.mappings.set(mapping.id, mapping);
    return mapping;
  }

  async updateMapping(
    id: string,
    version: number,
    draft: DestinationUrlMappingDraft,
    actor: DestinationUrlMappingActor,
  ): Promise<DestinationUrlMapping | null> {
    return this.writeVersionedMapping(id, version, draft, actor, null);
  }

  async restoreMapping(
    id: string,
    version: number,
    draft: DestinationUrlMappingDraft,
    actor: DestinationUrlMappingActor,
  ): Promise<DestinationUrlMapping | null> {
    return this.writeVersionedMapping(id, version, draft, actor, "active");
  }

  async setMappingStatus(
    id: string,
    version: number,
    status: "active" | "disabled",
    actor: DestinationUrlMappingActor,
  ): Promise<DestinationUrlMapping | null> {
    const existing = this.mappings.get(id);
    if (existing === undefined || existing.version !== version) return null;
    const updated = makeMapping({
      ...existing,
      status,
      version: existing.version + 1,
      updatedByClerkUserId: actor.clerkUserId,
      updatedByEmail: actor.email,
      updatedAt: new Date("2026-01-02T00:00:00.000Z"),
    });
    this.mappings.set(id, updated);
    return updated;
  }

  async findMappingById(id: string): Promise<DestinationUrlMapping | null> {
    return this.mappings.get(id) ?? null;
  }

  async findMappingByUrl(
    destinationUrl: string,
  ): Promise<DestinationUrlMapping | null> {
    for (const mapping of this.mappings.values()) {
      if (mapping.destinationUrl === destinationUrl) return mapping;
    }
    return null;
  }

  async findSnapshotById(
    snapshotId: string,
  ): Promise<DestinationUrlMappingSnapshot | null> {
    return this.snapshots.get(snapshotId) ?? null;
  }

  async hasBucket(): Promise<boolean> {
    return this.bucketExists;
  }

  async createSnapshot(input: {
    mapping: DestinationUrlMapping;
    operation: DestinationUrlMappingOperation;
    actor: DestinationUrlMappingActor;
    reason: string | null;
  }): Promise<DestinationUrlMappingSnapshot> {
    return this.seedSnapshot(input);
  }

  async cleanupSnapshots(mappingId: string): Promise<void> {
    this.cleanupCalls.push(mappingId);
  }

  seedMapping(
    overrides: Partial<DestinationUrlMapping>,
  ): DestinationUrlMapping {
    const mapping = makeMapping(overrides);
    this.mappings.set(mapping.id, mapping);
    return mapping;
  }

  seedSnapshot(input: {
    mapping: DestinationUrlMapping;
    operation: DestinationUrlMappingOperation;
    actor?: DestinationUrlMappingActor;
    reason?: string | null;
  }): DestinationUrlMappingSnapshot {
    const snapshot = makeSnapshot({
      id: `snapshot_${this.nextSnapshotNumber}`,
      mappingId: input.mapping.id,
      mappingVersion: input.mapping.version,
      operation: input.operation,
      snapshot: input.mapping,
      actorClerkUserId: input.actor?.clerkUserId ?? ACTOR.clerkUserId,
      actorEmail: input.actor?.email ?? ACTOR.email,
      reason: input.reason ?? null,
    });
    this.nextSnapshotNumber += 1;
    this.snapshots.set(snapshot.id, snapshot);
    return snapshot;
  }

  private writeVersionedMapping(
    id: string,
    version: number,
    draft: DestinationUrlMappingDraft,
    actor: DestinationUrlMappingActor,
    status: "active" | null,
  ): DestinationUrlMapping | null {
    const existing = this.mappings.get(id);
    if (existing === undefined || existing.version !== version) return null;
    const updated = makeMapping({
      ...existing,
      ...draft,
      status: status ?? existing.status,
      version: existing.version + 1,
      updatedByClerkUserId: actor.clerkUserId,
      updatedByEmail: actor.email,
      updatedAt: new Date("2026-01-02T00:00:00.000Z"),
    });
    this.mappings.set(id, updated);
    return updated;
  }
}

function makeMapping(
  overrides: Partial<DestinationUrlMapping>,
): DestinationUrlMapping {
  return {
    id: "mapping_1",
    destinationUrl: "https://amazon.beautyco.example/nc10",
    channelSlug: "meta",
    countryCode: "USA",
    productSlug: "neck_cream",
    label: "Neck cream",
    notes: null,
    status: "active",
    version: 1,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    createdByClerkUserId: null,
    updatedByClerkUserId: null,
    createdByEmail: null,
    updatedByEmail: null,
    ...overrides,
  };
}

function makeSnapshot(
  overrides: Partial<DestinationUrlMappingSnapshot>,
): DestinationUrlMappingSnapshot {
  return {
    id: "snapshot_1",
    mappingId: "mapping_1",
    mappingVersion: 1,
    operation: "create",
    snapshot: makeMapping({}),
    actorClerkUserId: null,
    actorEmail: null,
    reason: null,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    ...overrides,
  };
}
