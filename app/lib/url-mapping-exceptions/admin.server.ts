import { and, eq, sql } from "drizzle-orm";

import type { Database } from "../db";
import type { MetaUrlMappingException } from "../db/db.types";
import {
  dailyAttributionPerformance,
  metaAdGroupUrlMappings,
  metaUrlMappingExceptions,
  products,
} from "../db/schema";
import { normalizeDestinationUrl } from "../ingest/meta-creative-url.server";
import type {
  ArchiveMetaUrlMappingExceptionInput,
  CreateMetaUrlMappingExceptionInput,
  MetaUrlMappingExceptionAdminDao,
  MetaUrlMappingExceptionDraft,
  MetaUrlMappingExceptionMutationResult,
  MetaUrlMappingExceptionResolutionType,
} from "./admin.types";

export async function createMetaUrlMappingException(
  dao: MetaUrlMappingExceptionAdminDao,
  input: CreateMetaUrlMappingExceptionInput,
): Promise<MetaUrlMappingExceptionMutationResult> {
  const validation = await validateDraft(dao, input);
  if (validation.status === "invalid") return validation;

  return {
    status: "success",
    exception: await dao.createException(validation.draft, input.actor),
  };
}

export async function archiveMetaUrlMappingException(
  dao: MetaUrlMappingExceptionAdminDao,
  input: ArchiveMetaUrlMappingExceptionInput,
): Promise<MetaUrlMappingExceptionMutationResult> {
  const archived = await dao.archiveException(input.id, input.actor);
  if (archived === null) return { status: "not_found" };
  return { status: "success", exception: archived };
}

export function createMetaUrlMappingExceptionAdminDao(
  db: Database,
): MetaUrlMappingExceptionAdminDao {
  return {
    async createException(draft, actor) {
      const inserted = await db
        .insert(metaUrlMappingExceptions)
        .values({
          ...draft,
          status: "active",
          createdByClerkUserId: actor.clerkUserId,
          createdByEmail: actor.email,
          updatedByClerkUserId: actor.clerkUserId,
          updatedByEmail: actor.email,
        })
        .returning();
      return requireReturnedException(inserted);
    },

    async archiveException(id, actor) {
      const archived = await db
        .update(metaUrlMappingExceptions)
        .set({
          status: "archived",
          updatedAt: sql`now()`,
          updatedByClerkUserId: actor.clerkUserId,
          updatedByEmail: actor.email,
          archivedByClerkUserId: actor.clerkUserId,
          archivedByEmail: actor.email,
          archivedAt: sql`now()`,
        })
        .where(
          and(
            eq(metaUrlMappingExceptions.id, id),
            eq(metaUrlMappingExceptions.status, "active"),
          ),
        )
        .returning();
      return archived[0] ?? null;
    },

    async hasProduct(productSlug) {
      const rows = await db
        .select({ slug: products.slug })
        .from(products)
        .where(eq(products.slug, productSlug))
        .limit(1);
      return rows[0] !== undefined;
    },

    async findCanonicalAdGroupKeyProductSlugs(canonicalAdGroupKey) {
      const [mappingRows, attributionRows] = await Promise.all([
        db
          .select({
            productSlug: metaAdGroupUrlMappings.productSlug,
          })
          .from(metaAdGroupUrlMappings)
          .where(
            eq(metaAdGroupUrlMappings.canonicalAdGroupKey, canonicalAdGroupKey),
          )
          .groupBy(metaAdGroupUrlMappings.productSlug),
        db
          .select({
            productSlug: dailyAttributionPerformance.productSlug,
          })
          .from(dailyAttributionPerformance)
          .where(
            eq(
              dailyAttributionPerformance.canonicalAdGroupKey,
              canonicalAdGroupKey,
            ),
          )
          .groupBy(dailyAttributionPerformance.productSlug),
      ]);
      return [
        ...new Set(
          [...mappingRows, ...attributionRows].flatMap((row): string[] =>
            row.productSlug === null ? [] : [row.productSlug],
          ),
        ),
      ].sort();
    },
  };
}

async function validateDraft(
  dao: MetaUrlMappingExceptionAdminDao,
  input: MetaUrlMappingExceptionDraft,
): Promise<
  | { status: "valid"; draft: MetaUrlMappingExceptionDraft }
  | {
      status: "invalid";
      errors: string[];
      draft: MetaUrlMappingExceptionDraft | null;
    }
> {
  const errors: string[] = [];
  const resolutionType = normalizeResolutionType(input.resolutionType);
  const normalizedDestinationUrl = normalizeOptionalUrl(
    input.normalizedDestinationUrl,
  );
  const campaignName = normalizeOptionalText(input.campaignName);
  const adSetName = normalizeOptionalText(input.adSetName);
  const adId = normalizeOptionalText(input.adId);
  const startsOn = normalizeIsoDate(input.startsOn);
  const endsOn = normalizeIsoDate(input.endsOn);
  const overrideProductSlug = normalizeOptionalText(input.overrideProductSlug);
  const overrideCanonicalAdGroupKey = normalizeOptionalText(
    input.overrideCanonicalAdGroupKey,
  );
  const reason = normalizeOptionalText(input.reason);

  if (resolutionType === null) errors.push("Resolution type is required.");
  if (
    input.normalizedDestinationUrl !== null &&
    normalizedDestinationUrl === null
  ) {
    errors.push("Destination URL must be a valid HTTP or HTTPS URL.");
  }
  if (
    normalizedDestinationUrl === null &&
    campaignName === null &&
    adSetName === null &&
    adId === null
  ) {
    errors.push(
      "At least one URL, campaign, ad set, or ad ID match is required.",
    );
  }
  if (startsOn === null || endsOn === null) {
    errors.push("A valid date range is required.");
  } else if (endsOn < startsOn) {
    errors.push("End date must be on or after start date.");
  }
  if (reason === null) errors.push("Reason is required.");

  if (resolutionType === "override") {
    if (overrideProductSlug === null && overrideCanonicalAdGroupKey === null) {
      errors.push("Override requires a product or canonical ad-group target.");
    }
    if (
      overrideProductSlug !== null &&
      !(await dao.hasProduct(overrideProductSlug))
    ) {
      errors.push("Override product must be a seeded product.");
    }
    if (overrideCanonicalAdGroupKey !== null) {
      if (overrideProductSlug === null) {
        errors.push(
          "Canonical ad-group override requires an override product.",
        );
      }

      const canonicalProductSlugs =
        await dao.findCanonicalAdGroupKeyProductSlugs(
          overrideCanonicalAdGroupKey,
        );
      if (canonicalProductSlugs.length === 0) {
        errors.push(
          "Override canonical ad-group key must already exist with a product in Meta URL mappings or Attribution performance.",
        );
      } else if (canonicalProductSlugs.length > 1) {
        errors.push(
          "Override canonical ad-group key must resolve to exactly one product in Meta URL mappings or Attribution performance.",
        );
      } else if (
        overrideProductSlug !== null &&
        canonicalProductSlugs[0] !== overrideProductSlug
      ) {
        errors.push(
          "Override product must match the canonical ad-group key product.",
        );
      }
    }
  } else if (
    overrideProductSlug !== null ||
    overrideCanonicalAdGroupKey !== null
  ) {
    errors.push("Only override exceptions can set override targets.");
  }

  if (
    errors.length > 0 ||
    resolutionType === null ||
    startsOn === null ||
    endsOn === null ||
    reason === null
  ) {
    return { status: "invalid", errors, draft: null };
  }

  return {
    status: "valid",
    draft: {
      resolutionType,
      normalizedDestinationUrl,
      campaignName,
      adSetName,
      adId,
      startsOn,
      endsOn,
      overrideProductSlug,
      overrideCanonicalAdGroupKey,
      reason,
    },
  };
}

function normalizeResolutionType(
  value: string,
): MetaUrlMappingExceptionResolutionType | null {
  if (value === "reviewed" || value === "override" || value === "exclude") {
    return value;
  }
  return null;
}

function normalizeOptionalUrl(value: string | null): string | null {
  const text = normalizeOptionalText(value);
  if (text === null) return null;
  return normalizeDestinationUrl(text);
}

function normalizeOptionalText(
  value: string | null | undefined,
): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function normalizeIsoDate(value: string): string | null {
  const match = /^\d{4}-\d{2}-\d{2}$/.test(value);
  if (!match) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10) === value ? value : null;
}

function requireReturnedException(
  rows: MetaUrlMappingException[],
): MetaUrlMappingException {
  const row = rows[0];
  if (row === undefined) {
    throw new Error("Meta URL mapping exception insert returned no rows.");
  }
  return row;
}
