export function isTrustedAdminMutationOrigin(request: Request): boolean {
  if (isSafeRequestMethod(request.method)) return true;

  const requestOrigin = new URL(request.url).origin;
  const originHeader = request.headers.get("Origin");
  if (originHeader !== null) return originHeader === requestOrigin;

  const refererHeader = request.headers.get("Referer");
  if (refererHeader === null) return false;

  return headerUrlOrigin(refererHeader) === requestOrigin;
}

export function readFormString(formData: FormData, key: string): string | null {
  const value = formData.get(key);
  return typeof value === "string" ? value : null;
}

export function readOptionalFormString(
  formData: FormData,
  key: string,
): string | null {
  const value = readFormString(formData, key);
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

export function readFormInteger(
  formData: FormData,
  key: string,
): number | null {
  const value = readFormString(formData, key);
  if (value === null) return null;
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) ? parsed : null;
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (!isRecord(error)) return "";
  const message = error["message"];
  return typeof message === "string" ? message : "";
}

export function errorCode(error: unknown): string | null {
  if (!isRecord(error)) return null;
  const code = error["code"];
  if (typeof code === "string") return code;
  const cause = error["cause"];
  if (cause === error) return null;
  return errorCode(cause);
}

function isSafeRequestMethod(method: string): boolean {
  return method === "GET" || method === "HEAD" || method === "OPTIONS";
}

function headerUrlOrigin(value: string): string | null {
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
