import type { MetaCreativeUrlCandidate } from "./meta-creative-url.types";

const DESTINATION_URL_KEYS: ReadonlySet<string> = new Set([
  "link",
  "url",
  "website_url",
  "object_url",
  "template_url",
]);

const SKIPPED_URL_KEYS: ReadonlySet<string> = new Set([
  "image_url",
  "picture",
  "thumbnail_url",
  "url_tags",
  "video_url",
]);

export function normalizeDestinationUrl(rawUrl: string): string | null {
  const trimmed: string = rawUrl.trim();
  if (trimmed.length === 0) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  const protocol: string = parsed.protocol.toLowerCase();
  if (protocol !== "http:" && protocol !== "https:") return null;

  parsed.protocol = "https:";
  parsed.hostname = parsed.hostname.toLowerCase();
  parsed.search = "";
  parsed.hash = "";
  parsed.pathname = normalizePathname(parsed.pathname);

  return parsed.toString();
}

export function extractMetaCreativeDestinationUrls(
  payload: unknown,
): MetaCreativeUrlCandidate[] {
  const candidates: MetaCreativeUrlCandidate[] = [];
  const seen: Set<string> = new Set();

  collectCreativeUrls(payload, candidates, seen, null);

  return candidates;
}

function normalizePathname(pathname: string): string {
  const normalized: string = pathname.toLowerCase();
  if (normalized === "/") return normalized;
  return normalized.endsWith("/") ? normalized.slice(0, -1) : normalized;
}

function collectCreativeUrls(
  value: unknown,
  candidates: MetaCreativeUrlCandidate[],
  seen: Set<string>,
  parentKey: string | null,
): void {
  if (typeof value === "string") {
    if (parentKey !== null && DESTINATION_URL_KEYS.has(parentKey)) {
      addCandidate(value, candidates, seen);
    }
    return;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      collectCreativeUrls(item, candidates, seen, parentKey);
    }
    return;
  }

  if (!isRecord(value)) return;

  for (const [key, child] of Object.entries(value)) {
    if (SKIPPED_URL_KEYS.has(key)) continue;
    collectCreativeUrls(child, candidates, seen, key);
  }
}

function addCandidate(
  rawUrl: string,
  candidates: MetaCreativeUrlCandidate[],
  seen: Set<string>,
): void {
  const normalizedUrl: string | null = normalizeDestinationUrl(rawUrl);
  if (normalizedUrl === null || seen.has(normalizedUrl)) return;

  seen.add(normalizedUrl);
  candidates.push({ rawUrl, normalizedUrl });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
