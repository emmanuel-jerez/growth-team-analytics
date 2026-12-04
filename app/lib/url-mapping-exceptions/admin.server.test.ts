import { describe, expect, it } from "vitest";

import type { MetaUrlMappingException } from "../db/db.types";
import type { DestinationUrlMappingActor } from "../url-mappings/admin.types";
import {
  archiveMetaUrlMappingException,
  createMetaUrlMappingException,
} from "./admin.server";
import type {
  MetaUrlMappingExceptionAdminDao,
  MetaUrlMappingExceptionDraft,
} from "./admin.types";

const ACTOR: DestinationUrlMappingActor = {
  clerkUserId: "user_123",
  email: "ops@example.com",
};

const BASE_DRAFT: MetaUrlMappingExceptionDraft = {
  resolutionType: "reviewed",
  normalizedDestinationUrl: "https://amazon.beautyco.example/nc10?utm_source=meta",
  campaignName: "BELLYCREAM_META_USA_20260601",
  adSetName: "TOF English",
  adId: "ad_1",
  startsOn: "2026-06-01",
  endsOn: "2026-06-10",
  overrideProductSlug: null,
  overrideCanonicalAdGroupKey: null,
  reason: "Belly creative intentionally used the nc10 URL.",
};

describe("Meta URL mapping exception admin actions", () => {
  it("creates normalized reviewed exceptions with actor metadata", async () => {
    const dao = new FakeMetaUrlMappingExceptionAdminDao();

    const result = await createMetaUrlMappingException(dao, {
      ...BASE_DRAFT,
      actor: ACTOR,
    });

    expect(result.status).toBe("success");
    if (result.status !== "success") return;
    expect(result.exception).toMatchObject({
      normalizedDestinationUrl: "https://amazon.beautyco.example/nc10",
      resolutionType: "reviewed",
      createdByClerkUserId: "user_123",
      updatedByEmail: "ops@example.com",
    });
  });

  it("rejects impossible override and exclude records", async () => {
    const dao = new FakeMetaUrlMappingExceptionAdminDao();

    await expect(
      createMetaUrlMappingException(dao, {
        ...BASE_DRAFT,
        resolutionType: "override",
        actor: ACTOR,
      }),
    ).resolves.toEqual({
      status: "invalid",
      errors: ["Override requires a product or canonical ad-group target."],
      draft: null,
    });

    await expect(
      createMetaUrlMappingException(dao, {
        ...BASE_DRAFT,
        resolutionType: "exclude",
        overrideProductSlug: "neck_cream",
        actor: ACTOR,
      }),
    ).resolves.toEqual({
      status: "invalid",
      errors: ["Only override exceptions can set override targets."],
      draft: null,
    });
  });

  it("rejects unknown canonical ad-group override keys", async () => {
    const dao = new FakeMetaUrlMappingExceptionAdminDao();

    await expect(
      createMetaUrlMappingException(dao, {
        ...BASE_DRAFT,
        resolutionType: "override",
        overrideProductSlug: "neck_cream",
        overrideCanonicalAdGroupKey: "UNKNOWN_META_USA_20260601|TOF",
        actor: ACTOR,
      }),
    ).resolves.toEqual({
      status: "invalid",
      errors: [
        "Override canonical ad-group key must already exist with a product in Meta URL mappings or Attribution performance.",
      ],
      draft: null,
    });
  });

  it("rejects canonical ad-group override keys without an override product", async () => {
    const dao = new FakeMetaUrlMappingExceptionAdminDao();

    await expect(
      createMetaUrlMappingException(dao, {
        ...BASE_DRAFT,
        resolutionType: "override",
        overrideCanonicalAdGroupKey: "NECKCREAM_META_USA_20260601|TOF",
        actor: ACTOR,
      }),
    ).resolves.toEqual({
      status: "invalid",
      errors: ["Canonical ad-group override requires an override product."],
      draft: null,
    });
  });

  it("rejects canonical ad-group override keys for a different product", async () => {
    const dao = new FakeMetaUrlMappingExceptionAdminDao();

    await expect(
      createMetaUrlMappingException(dao, {
        ...BASE_DRAFT,
        resolutionType: "override",
        overrideProductSlug: "neck_cream",
        overrideCanonicalAdGroupKey: "EYEGEL_META_USA_20260601|TOF",
        actor: ACTOR,
      }),
    ).resolves.toEqual({
      status: "invalid",
      errors: [
        "Override product must match the canonical ad-group key product.",
      ],
      draft: null,
    });
  });

  it("rejects canonical ad-group override keys with conflicting product buckets", async () => {
    const dao = new FakeMetaUrlMappingExceptionAdminDao();

    await expect(
      createMetaUrlMappingException(dao, {
        ...BASE_DRAFT,
        resolutionType: "override",
        overrideProductSlug: "neck_cream",
        overrideCanonicalAdGroupKey: "CONFLICTING_META_USA_20260601|TOF",
        actor: ACTOR,
      }),
    ).resolves.toEqual({
      status: "invalid",
      errors: [
        "Override canonical ad-group key must resolve to exactly one product in Meta URL mappings or Attribution performance.",
      ],
      draft: null,
    });
  });

  it("allows known canonical ad-group override keys", async () => {
    const dao = new FakeMetaUrlMappingExceptionAdminDao();

    const result = await createMetaUrlMappingException(dao, {
      ...BASE_DRAFT,
      resolutionType: "override",
      overrideProductSlug: "neck_cream",
      overrideCanonicalAdGroupKey: "NECKCREAM_META_USA_20260601|TOF",
      actor: ACTOR,
    });

    expect(result.status).toBe("success");
    if (result.status !== "success") return;
    expect(result.exception.overrideCanonicalAdGroupKey).toBe(
      "NECKCREAM_META_USA_20260601|TOF",
    );
  });

  it("rejects broad records without any match scope", async () => {
    const dao = new FakeMetaUrlMappingExceptionAdminDao();

    await expect(
      createMetaUrlMappingException(dao, {
        ...BASE_DRAFT,
        normalizedDestinationUrl: null,
        campaignName: null,
        adSetName: null,
        adId: null,
        actor: ACTOR,
      }),
    ).resolves.toEqual({
      status: "invalid",
      errors: [
        "At least one URL, campaign, ad set, or ad ID match is required.",
      ],
      draft: null,
    });
  });

  it("archives active exceptions with audit metadata", async () => {
    const dao = new FakeMetaUrlMappingExceptionAdminDao();
    const created = await dao.createException(BASE_DRAFT, ACTOR);

    const result = await archiveMetaUrlMappingException(dao, {
      id: created.id,
      actor: ACTOR,
    });

    expect(result.status).toBe("success");
    if (result.status !== "success") return;
    expect(result.exception).toMatchObject({
      status: "archived",
      archivedByClerkUserId: "user_123",
      archivedByEmail: "ops@example.com",
    });
    expect(result.exception.archivedAt).toBeInstanceOf(Date);
  });
});

class FakeMetaUrlMappingExceptionAdminDao implements MetaUrlMappingExceptionAdminDao {
  private exceptions = new Map<string, MetaUrlMappingException>();
  private nextExceptionNumber = 1;

  async createException(
    draft: MetaUrlMappingExceptionDraft,
    actor: DestinationUrlMappingActor,
  ): Promise<MetaUrlMappingException> {
    const now = new Date("2026-06-11T12:00:00Z");
    const exception: MetaUrlMappingException = {
      ...draft,
      id: `exception_${this.nextExceptionNumber}`,
      status: "active",
      createdByClerkUserId: actor.clerkUserId,
      createdByEmail: actor.email,
      createdAt: now,
      updatedByClerkUserId: actor.clerkUserId,
      updatedByEmail: actor.email,
      updatedAt: now,
      archivedByClerkUserId: null,
      archivedByEmail: null,
      archivedAt: null,
    };
    this.nextExceptionNumber += 1;
    this.exceptions.set(exception.id, exception);
    return exception;
  }

  async archiveException(
    id: string,
    actor: DestinationUrlMappingActor,
  ): Promise<MetaUrlMappingException | null> {
    const existing = this.exceptions.get(id);
    if (existing === undefined) return null;
    const archived: MetaUrlMappingException = {
      ...existing,
      status: "archived",
      updatedByClerkUserId: actor.clerkUserId,
      updatedByEmail: actor.email,
      updatedAt: new Date("2026-06-12T12:00:00Z"),
      archivedByClerkUserId: actor.clerkUserId,
      archivedByEmail: actor.email,
      archivedAt: new Date("2026-06-12T12:00:00Z"),
    };
    this.exceptions.set(id, archived);
    return archived;
  }

  async hasProduct(productSlug: string): Promise<boolean> {
    return productSlug === "neck_cream";
  }

  async findCanonicalAdGroupKeyProductSlugs(
    canonicalAdGroupKey: string,
  ): Promise<string[]> {
    if (canonicalAdGroupKey === "NECKCREAM_META_USA_20260601|TOF") {
      return ["neck_cream"];
    }
    if (canonicalAdGroupKey === "EYEGEL_META_USA_20260601|TOF") {
      return ["eye_gel"];
    }
    if (canonicalAdGroupKey === "CONFLICTING_META_USA_20260601|TOF") {
      return ["eye_gel", "neck_cream"];
    }
    return [];
  }
}
