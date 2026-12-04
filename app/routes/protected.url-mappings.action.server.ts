import { getAuth } from "@clerk/react-router/server";

import { actorFromAdminAuth } from "~/lib/admin/audit-actor.server";
import {
  readFormInteger as readInteger,
  readFormString as readString,
  readOptionalFormString as readNullableString,
} from "~/lib/admin/route-actions";
import { db } from "~/lib/db";
import {
  archiveMetaUrlMappingException,
  createMetaUrlMappingException,
  createMetaUrlMappingExceptionAdminDao,
} from "~/lib/url-mapping-exceptions/admin.server";
import type {
  MetaUrlMappingExceptionDraft,
  MetaUrlMappingExceptionMutationResult,
} from "~/lib/url-mapping-exceptions/admin.types";
import {
  createDestinationUrlMapping,
  createDestinationUrlMappingAdminDao,
  disableDestinationUrlMapping,
  restoreDestinationUrlMapping,
  restoreDestinationUrlMappingStatus,
  updateDestinationUrlMapping,
} from "~/lib/url-mappings/admin.server";
import type {
  DestinationUrlMappingDraft,
  DestinationUrlMappingMutationResult,
} from "~/lib/url-mappings/admin.types";
import { resolveUrlMappingMutationAccess } from "~/lib/url-mappings/mutation-access.server";

import type { Route } from "./+types/protected.url-mappings";
import { URL_MAPPING_SCHEMA_WARNING } from "./protected.url-mappings.constants";
import { isUrlMappingSchemaReadinessError } from "./protected.url-mappings.loader.server";
import {
  invalidFormDataResult,
  validateUrlMappingMutationOrigin,
} from "./protected.url-mappings.mutation";
import type { UrlMappingAdminActionData } from "./protected.url-mappings.types";

export async function runUrlMappingAdminAction(
  args: Route.ActionArgs,
): Promise<UrlMappingAdminActionData> {
  const { request } = args;
  const originRejection = validateUrlMappingMutationOrigin(request);
  if (originRejection !== null) return originRejection;

  const auth = await getAuth(args);
  const mutationAccess = resolveUrlMappingMutationAccess(auth);
  if (!mutationAccess.canMutate) {
    return {
      status: "unauthorized",
      message:
        mutationAccess.denialMessage ??
        "Your account cannot change URL mappings.",
    };
  }

  const actor = await actorFromAdminAuth(args, auth);
  if (actor === null) {
    return {
      status: "unauthorized",
      message: "A signed-in Clerk user is required.",
    };
  }

  const formData = await request.formData();
  const intent = readString(formData, "intent");
  const dao = createDestinationUrlMappingAdminDao(db);
  const exceptionDao = createMetaUrlMappingExceptionAdminDao(db);

  try {
    if (intent === "create") {
      const draft = draftFromFormData(formData);
      if (draft === null) return invalidFormDataResult();
      return mutationToActionData(
        await createDestinationUrlMapping(dao, {
          ...draft,
          actor,
          reason: readNullableString(formData, "reason"),
        }),
        "Mapping created.",
        draft,
      );
    }

    if (intent === "update") {
      const draft = draftFromFormData(formData);
      const id = readString(formData, "id");
      const version = readInteger(formData, "version");
      if (draft === null || id === null || version === null) {
        return invalidFormDataResult();
      }
      return mutationToActionData(
        await updateDestinationUrlMapping(dao, {
          id,
          version,
          ...draft,
          actor,
          reason: readNullableString(formData, "reason"),
        }),
        "Mapping updated.",
        draft,
      );
    }

    if (intent === "disable" || intent === "restore-status") {
      const id = readString(formData, "id");
      const version = readInteger(formData, "version");
      if (id === null || version === null) return invalidFormDataResult();
      const result =
        intent === "disable"
          ? await disableDestinationUrlMapping(dao, {
              id,
              version,
              actor,
              reason: readNullableString(formData, "reason"),
            })
          : await restoreDestinationUrlMappingStatus(dao, {
              id,
              version,
              actor,
              reason: readNullableString(formData, "reason"),
            });
      return mutationToActionData(
        result,
        intent === "disable" ? "Mapping disabled." : "Mapping restored.",
        null,
      );
    }

    if (intent === "restore-snapshot") {
      const id = readString(formData, "id");
      const version = readInteger(formData, "version");
      const snapshotId = readString(formData, "snapshotId");
      if (id === null || version === null || snapshotId === null) {
        return invalidFormDataResult();
      }
      return mutationToActionData(
        await restoreDestinationUrlMapping(dao, {
          id,
          version,
          snapshotId,
          actor,
          reason: readNullableString(formData, "reason"),
        }),
        "Snapshot restored.",
        null,
      );
    }

    if (intent === "create-exception") {
      const draft = exceptionDraftFromFormData(formData);
      if (draft === null) return invalidFormDataResult();
      return exceptionMutationToActionData(
        await createMetaUrlMappingException(exceptionDao, {
          ...draft,
          actor,
        }),
        "Exception saved.",
      );
    }

    if (intent === "archive-exception") {
      const id = readString(formData, "exceptionId");
      if (id === null) return invalidFormDataResult();
      return exceptionMutationToActionData(
        await archiveMetaUrlMappingException(exceptionDao, { id, actor }),
        "Exception archived.",
      );
    }

    return { status: "not_found", message: "Unknown URL mapping action." };
  } catch (error: unknown) {
    if (!isUrlMappingSchemaReadinessError(error)) throw error;
    return {
      status: "invalid",
      errors: [URL_MAPPING_SCHEMA_WARNING],
      draft: null,
    };
  }
}

function exceptionDraftFromFormData(
  formData: FormData,
): MetaUrlMappingExceptionDraft | null {
  const resolutionType = readString(formData, "resolutionType");
  const startsOn = readString(formData, "startsOn");
  const endsOn = readString(formData, "endsOn");
  const reason = readString(formData, "reason");
  if (
    resolutionType === null ||
    !isExceptionResolutionType(resolutionType) ||
    startsOn === null ||
    endsOn === null ||
    reason === null
  ) {
    return null;
  }
  return {
    resolutionType,
    normalizedDestinationUrl: readNullableString(
      formData,
      "normalizedDestinationUrl",
    ),
    campaignName: readNullableString(formData, "campaignName"),
    adSetName: readNullableString(formData, "adSetName"),
    adId: readNullableString(formData, "adId"),
    startsOn,
    endsOn,
    overrideProductSlug: readNullableString(formData, "overrideProductSlug"),
    overrideCanonicalAdGroupKey: readNullableString(
      formData,
      "overrideCanonicalAdGroupKey",
    ),
    reason,
  };
}

function isExceptionResolutionType(
  value: string,
): value is MetaUrlMappingExceptionDraft["resolutionType"] {
  return value === "reviewed" || value === "override" || value === "exclude";
}

function draftFromFormData(
  formData: FormData,
): DestinationUrlMappingDraft | null {
  const destinationUrl = readString(formData, "destinationUrl");
  const channelSlug = readString(formData, "channelSlug");
  const countryCode = readString(formData, "countryCode");
  const productSlug = readString(formData, "productSlug");
  const label = readString(formData, "label");
  if (
    destinationUrl === null ||
    channelSlug === null ||
    countryCode === null ||
    productSlug === null ||
    label === null
  ) {
    return null;
  }
  return {
    destinationUrl,
    channelSlug,
    countryCode,
    productSlug,
    label,
    notes: readNullableString(formData, "notes"),
  };
}

function mutationToActionData(
  result: DestinationUrlMappingMutationResult,
  successMessage: string,
  draft: DestinationUrlMappingDraft | null,
): UrlMappingAdminActionData {
  if (result.status === "success") {
    return {
      status: "success",
      kind: "mapping",
      message: successMessage,
      mappingId: result.mapping.id,
    };
  }
  if (result.status === "invalid") {
    return { status: "invalid", errors: result.errors, draft };
  }
  if (result.status === "duplicate") {
    return {
      status: "duplicate",
      message: "Another mapping already uses that normalized URL.",
      existingId: result.existing.id,
    };
  }
  if (result.status === "conflict") {
    return {
      status: "conflict",
      message: "This mapping changed before your update could be saved.",
      conflict: result.conflict,
    };
  }
  return {
    status: "not_found",
    message: "The mapping or snapshot was not found.",
  };
}

function exceptionMutationToActionData(
  result: MetaUrlMappingExceptionMutationResult,
  successMessage: string,
): UrlMappingAdminActionData {
  if (result.status === "success") {
    return {
      status: "success",
      kind: "exception",
      message: successMessage,
      exceptionId: result.exception.id,
    };
  }
  if (result.status === "invalid") {
    return {
      status: "invalid",
      errors: result.errors,
      draft: null,
    };
  }
  return {
    status: "not_found",
    message: "The exception was not found.",
  };
}
