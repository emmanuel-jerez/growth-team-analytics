import { isTrustedAdminMutationOrigin } from "~/lib/admin/route-actions";

import type { UrlMappingAdminActionData } from "./protected.url-mappings.types";

export function validateUrlMappingMutationOrigin(
  request: Request,
): UrlMappingAdminActionData | null {
  return isTrustedAdminMutationOrigin(request)
    ? null
    : invalidRequestOriginResult();
}

export function invalidFormDataResult(): UrlMappingAdminActionData {
  return {
    status: "invalid",
    errors: ["The submitted form was incomplete."],
    draft: null,
  };
}

function invalidRequestOriginResult(): UrlMappingAdminActionData {
  return {
    status: "unauthorized",
    message: "Request origin could not be verified.",
  };
}
