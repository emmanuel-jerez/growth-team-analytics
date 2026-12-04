import {
  resolveAdminMutationAccess,
  type AdminMutationAccessEnv,
  type AdminMutationAccessResult,
} from "../admin/mutation-access.server";

export type UrlMappingMutationAccessEnv = AdminMutationAccessEnv;
export type UrlMappingMutationAccessResult = AdminMutationAccessResult;

const DEFAULT_DENIAL_MESSAGE = "Your account cannot change URL mappings.";

export function resolveUrlMappingMutationAccess(
  auth: unknown,
  env?: UrlMappingMutationAccessEnv,
): UrlMappingMutationAccessResult {
  return resolveAdminMutationAccess(auth, env, {
    denialMessage: DEFAULT_DENIAL_MESSAGE,
  });
}
