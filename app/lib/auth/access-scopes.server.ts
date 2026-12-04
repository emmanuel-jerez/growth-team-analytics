import type { AppAccessScope } from "./access-scopes.types";

export function hasAppAccessScope(
  auth: unknown,
  scope: AppAccessScope,
): boolean {
  return hasAnyAppAccessScope(auth, [scope]);
}

export function hasAnyAppAccessScope(
  auth: unknown,
  scopes: ReadonlyArray<AppAccessScope>,
): boolean {
  if (!isSignedInUserAuth(auth)) return false;
  const grantedScopes = appAccessScopesFromAuth(auth);
  return scopes.some((scope: AppAccessScope) => grantedScopes.includes(scope));
}

function appAccessScopesFromAuth(
  auth: Record<string, unknown>,
): AppAccessScope[] {
  const claims = auth["sessionClaims"];
  if (!isRecord(claims)) return [];

  const scopes: AppAccessScope[] = [];
  appendAccessScopesFromValue(claims["accessScopes"], scopes);

  const metadata = claims["metadata"];
  if (isRecord(metadata)) {
    appendAccessScopesFromValue(metadata["accessScopes"], scopes);
  }

  return scopes;
}

function appendAccessScopesFromValue(
  value: unknown,
  scopes: AppAccessScope[],
): void {
  if (isAppAccessScope(value)) {
    scopes.push(value);
    return;
  }

  if (!Array.isArray(value)) return;
  for (const scope of value) {
    if (isAppAccessScope(scope)) scopes.push(scope);
  }
}

function isAppAccessScope(value: unknown): value is AppAccessScope {
  return value === "admin" || value === "marketer" || value === "unit_demand";
}

function isSignedInUserAuth(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  return (
    value["isAuthenticated"] === true && typeof value["userId"] === "string"
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
