import type { MetaUrlMappingException } from "../db/db.types";
import type { DestinationUrlMappingActor } from "../url-mappings/admin.types";

export type MetaUrlMappingExceptionStatus = "active" | "archived";
export type MetaUrlMappingExceptionResolutionType =
  "reviewed" | "override" | "exclude";

export interface MetaUrlMappingExceptionDraft {
  resolutionType: MetaUrlMappingExceptionResolutionType;
  normalizedDestinationUrl: string | null;
  campaignName: string | null;
  adSetName: string | null;
  adId: string | null;
  startsOn: string;
  endsOn: string;
  overrideProductSlug: string | null;
  overrideCanonicalAdGroupKey: string | null;
  reason: string;
}

export interface CreateMetaUrlMappingExceptionInput extends MetaUrlMappingExceptionDraft {
  actor: DestinationUrlMappingActor;
}

export interface ArchiveMetaUrlMappingExceptionInput {
  id: string;
  actor: DestinationUrlMappingActor;
}

export type MetaUrlMappingExceptionMutationResult =
  | {
      status: "success";
      exception: MetaUrlMappingException;
    }
  | {
      status: "invalid";
      errors: string[];
      draft: MetaUrlMappingExceptionDraft | null;
    }
  | {
      status: "not_found";
    };

export interface MetaUrlMappingExceptionAdminDao {
  createException(
    draft: MetaUrlMappingExceptionDraft,
    actor: DestinationUrlMappingActor,
  ): Promise<MetaUrlMappingException>;
  archiveException(
    id: string,
    actor: DestinationUrlMappingActor,
  ): Promise<MetaUrlMappingException | null>;
  hasProduct(productSlug: string): Promise<boolean>;
  findCanonicalAdGroupKeyProductSlugs(
    canonicalAdGroupKey: string,
  ): Promise<string[]>;
}
