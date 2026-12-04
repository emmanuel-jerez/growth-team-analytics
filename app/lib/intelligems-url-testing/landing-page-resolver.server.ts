import { Resolver } from "node:dns/promises";
import { isIP } from "node:net";

import { parse, type DefaultTreeAdapterTypes } from "parse5";
import {
  Agent,
  type Dispatcher,
  type Response as UndiciResponse,
  fetch as undiciFetch,
  interceptors,
} from "undici";

import type {
  IntelligemsLandingPageResolution,
  LandingPageResolverRuntime,
  ResolveIntelligemsLandingPageInput,
} from "./landing-page-resolver.types";
import type { IntelligemsResolutionErrorCode } from "./resolution-state.types";

const DEFAULT_REQUEST_TIMEOUT_MS = 8_000;
const DEFAULT_MAX_BODY_BYTES = 512 * 1_024;
const DEFAULT_MAX_REDIRECTS = 5;
const MAX_SUPPORTED_LINKS = 20;
const MAX_HREF_LENGTH = 2_048;

const LANDING_PAGE_HOSTS = new Set(["amazon.beautyco.example", "deals.beautyco.example"]);
const URL_GENIUS_HOSTS = new Set([
  "geni.us",
  "www.geni.us",
  "urlgeni.us",
  "www.urlgeni.us",
]);
const AMAZON_SHORT_LINK_HOSTS = new Set([
  "a.co",
  "www.a.co",
  "amzn.to",
  "www.amzn.to",
]);
const AMAZON_DESTINATION_HOSTS = new Set([
  "amazon.com",
  "www.amazon.com",
  "amazon.ca",
  "www.amazon.ca",
]);
const ATTRIBUTION_LINK_HOSTS = new Set([
  ...URL_GENIUS_HOSTS,
  ...AMAZON_SHORT_LINK_HOSTS,
  ...AMAZON_DESTINATION_HOSTS,
]);

interface ResolutionEvidence {
  landingStatus?: number;
  htmlBytes?: number;
  supportedLinkCount?: number;
  examinedLinkCount?: number;
  redirectCount?: number;
}

interface BoundedHtmlResponse {
  finalUrl: URL;
  html: string;
  status: number;
  bytesRead: number;
  redirectCount: number;
}

interface ResolvedAttributionLink {
  sourceUrl: URL;
  finalUrl: URL;
  redirectCount: number;
}

interface TaggedAttributionLink extends ResolvedAttributionLink {
  attributionTag: string;
}

class LandingPageResolutionError extends Error {
  readonly code: IntelligemsResolutionErrorCode;
  readonly captureStatus: "blocked" | "failed";

  constructor(
    code: IntelligemsResolutionErrorCode,
    captureStatus: "blocked" | "failed",
  ) {
    super(code);
    this.name = "LandingPageResolutionError";
    this.code = code;
    this.captureStatus = captureStatus;
  }
}

const DEFAULT_RUNTIME: LandingPageResolverRuntime = {
  async fetch(input, init, resolvedAddresses) {
    const dispatcher = createPinnedDispatcher(resolvedAddresses);
    try {
      return await undiciFetch(input, {
        ...init,
        dispatcher,
      });
    } finally {
      void dispatcher.close().catch(() => undefined);
    }
  },
  async resolveHost(hostname, signal) {
    const resolver = new Resolver();
    const cancel = (): void => resolver.cancel();
    if (signal.aborted) {
      throw new DOMException("aborted", "AbortError");
    }
    signal.addEventListener("abort", cancel, { once: true });
    try {
      const results = await Promise.allSettled([
        resolver.resolve4(hostname),
        resolver.resolve6(hostname),
      ]);
      const addresses = results.flatMap((result): string[] =>
        result.status === "fulfilled" ? result.value : [],
      );
      if (addresses.length === 0) {
        const rejection = results.find(
          (result): result is PromiseRejectedResult =>
            result.status === "rejected",
        );
        throw rejection?.reason ?? new Error("dns_resolution_failed");
      }
      return addresses;
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  },
};

export async function resolveIntelligemsLandingPage(
  input: ResolveIntelligemsLandingPageInput,
): Promise<IntelligemsLandingPageResolution> {
  const evidence: ResolutionEvidence = {};
  try {
    const runtime = input.runtime ?? DEFAULT_RUNTIME;
    const effectiveUrl = parseHttpsUrl(
      input.effectiveUrl,
      "invalid_effective_url",
    );
    const landing = await fetchBoundedHtml({
      initialUrl: effectiveUrl,
      allowedHosts: LANDING_PAGE_HOSTS,
      runtime,
      requestTimeoutMs: input.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
      maxBodyBytes: input.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES,
      maxRedirects: input.maxRedirects ?? DEFAULT_MAX_REDIRECTS,
      deadlineAtMs: input.deadlineAtMs,
    });
    evidence.landingStatus = landing.status;
    evidence.htmlBytes = landing.bytesRead;
    evidence.redirectCount = landing.redirectCount;

    const supportedLinks = extractSupportedLinks(
      landing.html,
      landing.finalUrl,
    );
    evidence.supportedLinkCount = supportedLinks.length;
    if (supportedLinks.length === 0) {
      throw new LandingPageResolutionError("no_attribution_link", "blocked");
    }
    if (supportedLinks.length > MAX_SUPPORTED_LINKS) {
      throw new LandingPageResolutionError(
        "ambiguous_attribution_tags",
        "blocked",
      );
    }

    const resolvedLinks: ResolvedAttributionLink[] = [];
    for (const sourceUrl of supportedLinks) {
      const resolved = await resolveAttributionLink({
        sourceUrl,
        runtime,
        requestTimeoutMs: input.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
        maxRedirects: input.maxRedirects ?? DEFAULT_MAX_REDIRECTS,
        deadlineAtMs: input.deadlineAtMs,
      });
      resolvedLinks.push(resolved);
      evidence.examinedLinkCount = resolvedLinks.length;
      evidence.redirectCount =
        (evidence.redirectCount ?? 0) + resolved.redirectCount;
    }

    const taggedLinks = resolvedLinks.flatMap(
      (resolved): TaggedAttributionLink[] => {
        const attributionTag = extractAttributionTag(resolved.finalUrl);
        return attributionTag === null ? [] : [{ ...resolved, attributionTag }];
      },
    );
    const distinctTags = new Set(
      taggedLinks.map((link): string => link.attributionTag),
    );
    if (distinctTags.size === 0) {
      throw new LandingPageResolutionError("no_attribution_link", "blocked");
    }
    if (distinctTags.size > 1) {
      throw new LandingPageResolutionError(
        "ambiguous_attribution_tags",
        "blocked",
      );
    }

    const match = taggedLinks[0];
    if (match === undefined) {
      throw new LandingPageResolutionError("no_attribution_link", "blocked");
    }
    const urlGeniusMatch = taggedLinks.find((link): boolean =>
      URL_GENIUS_HOSTS.has(link.sourceUrl.hostname),
    );
    return {
      captureStatus: "captured_tag",
      urlGeniusUrl:
        urlGeniusMatch === undefined
          ? null
          : sanitizeStoredUrl(urlGeniusMatch.sourceUrl),
      finalAllowedUrl: sanitizeStoredUrl(match.finalUrl, match.attributionTag),
      attributionTag: match.attributionTag,
      sanitizedEvidence: evidence,
      errorCode: null,
    };
  } catch (error: unknown) {
    const resolvedError =
      error instanceof LandingPageResolutionError
        ? error
        : new LandingPageResolutionError("http_error", "failed");
    return {
      captureStatus: resolvedError.captureStatus,
      urlGeniusUrl: null,
      finalAllowedUrl: null,
      attributionTag: null,
      sanitizedEvidence: evidence,
      errorCode: resolvedError.code,
    };
  }
}

async function fetchBoundedHtml(input: {
  initialUrl: URL;
  allowedHosts: ReadonlySet<string>;
  runtime: LandingPageResolverRuntime;
  requestTimeoutMs: number;
  maxBodyBytes: number;
  maxRedirects: number;
  deadlineAtMs?: number | undefined;
}): Promise<BoundedHtmlResponse> {
  let currentUrl = input.initialUrl;
  let redirectCount = 0;

  while (true) {
    const resolvedAddresses = await validateAllowedNetworkUrl(
      currentUrl,
      input.allowedHosts,
      input.runtime,
      input.requestTimeoutMs,
      input.deadlineAtMs,
    );
    const response = await fetchWithTimeout({
      url: currentUrl,
      runtime: input.runtime,
      requestTimeoutMs: input.requestTimeoutMs,
      deadlineAtMs: input.deadlineAtMs,
      accept: "text/html",
      resolvedAddresses,
    });
    if (isRedirect(response.status)) {
      const location = response.headers.get("location");
      discardResponseBody(response);
      if (location === null) {
        throw new LandingPageResolutionError("http_error", "failed");
      }
      if (redirectCount >= input.maxRedirects) {
        throw new LandingPageResolutionError(
          "redirect_limit_exceeded",
          "failed",
        );
      }
      currentUrl = parseRedirectUrl(location, currentUrl);
      redirectCount += 1;
      continue;
    }
    if (!response.ok) {
      discardResponseBody(response);
      throw new LandingPageResolutionError("http_error", "failed");
    }
    const contentType = response.headers.get("content-type")?.toLowerCase();
    if (contentType === undefined || !contentType.includes("text/html")) {
      discardResponseBody(response);
      throw new LandingPageResolutionError("unsupported_page", "blocked");
    }
    const { text, bytesRead } = await readBoundedText(
      response,
      input.maxBodyBytes,
      input.requestTimeoutMs,
      input.deadlineAtMs,
    );
    return {
      finalUrl: currentUrl,
      html: text,
      status: response.status,
      bytesRead,
      redirectCount,
    };
  }
}

async function resolveAttributionLink(input: {
  sourceUrl: URL;
  runtime: LandingPageResolverRuntime;
  requestTimeoutMs: number;
  maxRedirects: number;
  deadlineAtMs?: number | undefined;
}): Promise<ResolvedAttributionLink> {
  let currentUrl = input.sourceUrl;
  let redirectCount = 0;

  while (true) {
    const resolvedAddresses = await validateAllowedNetworkUrl(
      currentUrl,
      ATTRIBUTION_LINK_HOSTS,
      input.runtime,
      input.requestTimeoutMs,
      input.deadlineAtMs,
    );
    if (AMAZON_DESTINATION_HOSTS.has(currentUrl.hostname)) {
      return {
        sourceUrl: input.sourceUrl,
        finalUrl: currentUrl,
        redirectCount,
      };
    }
    if (redirectCount >= input.maxRedirects) {
      throw new LandingPageResolutionError("redirect_limit_exceeded", "failed");
    }

    const response = await fetchWithTimeout({
      url: currentUrl,
      runtime: input.runtime,
      requestTimeoutMs: input.requestTimeoutMs,
      deadlineAtMs: input.deadlineAtMs,
      accept: "text/html,application/xhtml+xml",
      resolvedAddresses,
    });
    discardResponseBody(response);
    if (!isRedirect(response.status)) {
      throw new LandingPageResolutionError("unsupported_page", "blocked");
    }
    const location = response.headers.get("location");
    if (location === null) {
      throw new LandingPageResolutionError("http_error", "failed");
    }
    currentUrl = parseRedirectUrl(location, currentUrl);
    redirectCount += 1;
  }
}

async function fetchWithTimeout(input: {
  url: URL;
  runtime: LandingPageResolverRuntime;
  requestTimeoutMs: number;
  deadlineAtMs?: number | undefined;
  accept: string;
  resolvedAddresses: readonly string[];
}): Promise<UndiciResponse> {
  const deadlineRemaining =
    input.deadlineAtMs === undefined
      ? input.requestTimeoutMs
      : Math.min(input.requestTimeoutMs, input.deadlineAtMs - Date.now());
  if (deadlineRemaining <= 0) {
    throw new LandingPageResolutionError("timeout", "failed");
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), deadlineRemaining);
  try {
    return await input.runtime.fetch(
      input.url,
      {
        method: "GET",
        redirect: "manual",
        credentials: "omit",
        signal: controller.signal,
        headers: {
          accept: input.accept,
          "user-agent": "growth-team-analytics/intelligems-resolver",
        },
      },
      input.resolvedAddresses,
    );
  } catch (error: unknown) {
    if (controller.signal.aborted || isAbortError(error)) {
      throw new LandingPageResolutionError("timeout", "failed");
    }
    throw new LandingPageResolutionError("http_error", "failed");
  } finally {
    clearTimeout(timeout);
  }
}

function discardResponseBody(response: UndiciResponse): void {
  if (response.body !== null) {
    void response.body.cancel().catch(() => undefined);
  }
}

async function readBoundedText(
  response: UndiciResponse,
  maxBodyBytes: number,
  requestTimeoutMs: number,
  deadlineAtMs: number | undefined,
): Promise<{ text: string; bytesRead: number }> {
  const contentLength = response.headers.get("content-length");
  if (
    contentLength !== null &&
    Number.isFinite(Number(contentLength)) &&
    Number(contentLength) > maxBodyBytes
  ) {
    discardResponseBody(response);
    throw new LandingPageResolutionError("body_limit_exceeded", "failed");
  }
  if (response.body === null) {
    return { text: "", bytesRead: 0 };
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytesRead = 0;
  const deadlineRemaining =
    deadlineAtMs === undefined
      ? requestTimeoutMs
      : Math.min(requestTimeoutMs, deadlineAtMs - Date.now());
  if (deadlineRemaining <= 0) {
    void reader.cancel().catch(() => undefined);
    throw new LandingPageResolutionError("timeout", "failed");
  }
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timeout = setTimeout(() => {
      reject(new LandingPageResolutionError("timeout", "failed"));
    }, deadlineRemaining);
  });
  try {
    while (true) {
      const next = await Promise.race([reader.read(), timeoutPromise]);
      if (next.done) break;
      bytesRead += next.value.byteLength;
      if (bytesRead > maxBodyBytes) {
        void reader.cancel().catch(() => undefined);
        throw new LandingPageResolutionError("body_limit_exceeded", "failed");
      }
      chunks.push(next.value);
    }
  } catch (error: unknown) {
    void reader.cancel().catch(() => undefined);
    if (error instanceof LandingPageResolutionError) throw error;
    throw new LandingPageResolutionError("http_error", "failed");
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }

  const combined = new Uint8Array(bytesRead);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { text: new TextDecoder().decode(combined), bytesRead };
}

function extractSupportedLinks(html: string, baseUrl: URL): URL[] {
  const links: URL[] = [];
  const seen = new Set<string>();
  for (const rawHref of extractDocumentAnchorHrefs(html)) {
    if (rawHref.length === 0 || rawHref.length > MAX_HREF_LENGTH) {
      continue;
    }
    try {
      const link = new URL(rawHref, baseUrl);
      if (
        link.protocol !== "https:" ||
        !ATTRIBUTION_LINK_HOSTS.has(link.hostname.toLowerCase())
      ) {
        continue;
      }
      link.hostname = link.hostname.toLowerCase();
      if (!seen.has(link.href)) {
        seen.add(link.href);
        links.push(link);
      }
    } catch {
      continue;
    }
  }
  return links;
}

function extractDocumentAnchorHrefs(html: string): string[] {
  const hrefs: string[] = [];
  function visit(node: DefaultTreeAdapterTypes.Node): void {
    if ("tagName" in node && node.tagName === "a") {
      const href = node.attrs.find((attribute) => attribute.name === "href");
      if (href !== undefined) hrefs.push(href.value);
    }
    if ("childNodes" in node) {
      for (const child of node.childNodes) visit(child);
    }
  }
  visit(parse(html));
  return hrefs;
}

async function validateAllowedNetworkUrl(
  url: URL,
  allowedHosts: ReadonlySet<string>,
  runtime: LandingPageResolverRuntime,
  requestTimeoutMs: number,
  deadlineAtMs: number | undefined,
): Promise<readonly string[]> {
  if (
    url.protocol !== "https:" ||
    url.username !== "" ||
    url.password !== "" ||
    (url.port !== "" && url.port !== "443")
  ) {
    throw new LandingPageResolutionError("invalid_effective_url", "blocked");
  }
  const hostname = url.hostname.toLowerCase();
  if (!allowedHosts.has(hostname)) {
    throw new LandingPageResolutionError("disallowed_host", "blocked");
  }

  let addresses: readonly string[];
  const deadlineRemaining =
    deadlineAtMs === undefined
      ? requestTimeoutMs
      : Math.min(requestTimeoutMs, deadlineAtMs - Date.now());
  if (deadlineRemaining <= 0) {
    throw new LandingPageResolutionError("timeout", "failed");
  }
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const controller = new AbortController();
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timeout = setTimeout(() => {
      controller.abort();
      reject(new LandingPageResolutionError("timeout", "failed"));
    }, deadlineRemaining);
  });
  try {
    addresses = await Promise.race([
      runtime.resolveHost(hostname, controller.signal),
      timeoutPromise,
    ]);
  } catch (error: unknown) {
    if (error instanceof LandingPageResolutionError) throw error;
    if (controller.signal.aborted || isAbortError(error)) {
      throw new LandingPageResolutionError("timeout", "failed");
    }
    throw new LandingPageResolutionError("http_error", "failed");
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
  if (
    addresses.length === 0 ||
    addresses.some((address): boolean => isPrivateNetworkAddress(address))
  ) {
    throw new LandingPageResolutionError("private_network_denied", "blocked");
  }
  return addresses;
}

export function createPinnedDispatcher(
  resolvedAddresses: readonly string[],
  baseDispatcher: Dispatcher = new Agent(),
): Dispatcher {
  const records = resolvedAddresses.map(
    (address): { address: string; family: 4 | 6; ttl: number } => {
      const family = isIP(address);
      if (family !== 4 && family !== 6) {
        throw new Error("invalid_resolved_address");
      }
      return { address, family: family === 4 ? 4 : 6, ttl: 1 };
    },
  );
  if (records.length === 0) {
    throw new Error("missing_resolved_address");
  }
  return baseDispatcher.compose(
    interceptors.dns({
      maxItems: 1,
      maxTTL: 1,
      lookup: (_origin, _options, callback) => callback(null, records),
    }),
  );
}

function parseHttpsUrl(
  rawUrl: string,
  errorCode: IntelligemsResolutionErrorCode,
): URL {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") {
      throw new LandingPageResolutionError(errorCode, "blocked");
    }
    parsed.hostname = parsed.hostname.toLowerCase();
    return parsed;
  } catch (error: unknown) {
    if (error instanceof LandingPageResolutionError) throw error;
    throw new LandingPageResolutionError(errorCode, "blocked");
  }
}

function parseRedirectUrl(location: string, currentUrl: URL): URL {
  try {
    return new URL(location, currentUrl);
  } catch {
    throw new LandingPageResolutionError("http_error", "failed");
  }
}

function extractAttributionTag(url: URL): string | null {
  const values = url.searchParams.getAll("maas");
  if (
    values.length === 0 ||
    values.some((value): boolean => !/^maas_adg_[a-z0-9_-]+$/iu.test(value))
  ) {
    return null;
  }

  const distinctTags = new Set(values);
  if (distinctTags.size > 1) {
    throw new LandingPageResolutionError(
      "ambiguous_attribution_tags",
      "blocked",
    );
  }
  return values[0] ?? null;
}

function sanitizeStoredUrl(
  url: URL,
  attributionTag: string | null = null,
): string {
  const sanitized = new URL(url);
  sanitized.username = "";
  sanitized.password = "";
  sanitized.hash = "";
  sanitized.search = "";
  if (attributionTag !== null) {
    sanitized.searchParams.set("maas", attributionTag);
  }
  return sanitized.toString();
}

function isRedirect(status: number): boolean {
  return status >= 300 && status < 400;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function isPrivateNetworkAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) return isPrivateIpv4(address);
  if (version !== 6) return true;

  const normalized = address.toLowerCase();
  if (
    normalized === "::" ||
    normalized === "::1" ||
    normalized.startsWith("fc") ||
    normalized.startsWith("fd") ||
    normalized.startsWith("fe8") ||
    normalized.startsWith("fe9") ||
    normalized.startsWith("fea") ||
    normalized.startsWith("feb") ||
    normalized.startsWith("fec") ||
    normalized.startsWith("fed") ||
    normalized.startsWith("fee") ||
    normalized.startsWith("fef") ||
    normalized.startsWith("2001:db8:") ||
    normalized.startsWith("::ffff:") ||
    normalized.startsWith("ff")
  ) {
    return true;
  }
  return false;
}

function isPrivateIpv4(address: string): boolean {
  const octets = address.split(".").map(Number);
  const first = octets[0];
  const second = octets[1];
  const third = octets[2];
  if (
    first === undefined ||
    second === undefined ||
    third === undefined ||
    octets.length !== 4
  ) {
    return true;
  }
  return (
    first === 0 ||
    first === 10 ||
    first === 127 ||
    (first === 100 && second >= 64 && second <= 127) ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 0 && (third === 0 || third === 2)) ||
    (first === 192 && second === 168) ||
    (first === 198 && (second === 18 || second === 19)) ||
    (first === 198 && second === 51 && third === 100) ||
    (first === 203 && second === 0 && third === 113) ||
    first >= 224
  );
}
