/**
 * Guardrail: routes mounted under `protected.tsx` must not return a
 * public-cacheable `Cache-Control` header. Vercel's edge cache stores
 * any response with `s-maxage` / `stale-while-revalidate` / `public`
 * as a public asset, which means the protected layout's Clerk
 * middleware never runs for cached responses and authenticated HTML
 * leaks to logged-out visitors.
 *
 * See `docs/route-cache-policy.md`.
 */

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { HeadersFunction } from "react-router";
import { describe, expect, it } from "vitest";

const HERE: string = dirname(fileURLToPath(import.meta.url));
const ROUTES_CONFIG_PATH: string = resolve(HERE, "../routes.ts");
const PROTECTED_LAYOUT: string = "routes/protected.tsx";
const PUBLIC_CACHEABLE_PATTERN: RegExp =
  /s-maxage|stale-while-revalidate|\bpublic\b/i;

interface RouteHeadersArgs {
  loaderHeaders: Headers;
  parentHeaders: Headers;
  actionHeaders: Headers;
  errorHeaders: Headers | undefined;
}

function readProtectedRouteFiles(): string[] {
  const source: string = readFileSync(ROUTES_CONFIG_PATH, "utf8");
  const layoutMarker: string = `layout("${PROTECTED_LAYOUT}"`;
  const layoutStart: number = source.indexOf(layoutMarker);
  if (layoutStart === -1) {
    throw new Error(
      `Could not find ${layoutMarker} in ${ROUTES_CONFIG_PATH}. ` +
        "Update this test if the protected layout was renamed.",
    );
  }
  const openBracket: number = source.indexOf("[", layoutStart);
  if (openBracket === -1) {
    throw new Error("Malformed protected layout block — missing '['.");
  }
  let depth: number = 0;
  let closeBracket: number = -1;
  for (let i: number = openBracket; i < source.length; i += 1) {
    const ch: string | undefined = source[i];
    if (ch === "[") {
      depth += 1;
    } else if (ch === "]") {
      depth -= 1;
      if (depth === 0) {
        closeBracket = i;
        break;
      }
    }
  }
  if (closeBracket === -1) {
    throw new Error("Malformed protected layout block — unbalanced brackets.");
  }
  const body: string = source.slice(openBracket + 1, closeBracket);
  const pattern: RegExp =
    /(?:index|route)\s*\(\s*(?:"[^"]*"\s*,\s*)?"(routes\/[^"]+)"/g;
  const files: string[] = [];
  let match: RegExpExecArray | null = pattern.exec(body);
  while (match !== null) {
    const captured: string | undefined = match[1];
    if (captured !== undefined) {
      files.push(captured);
    }
    match = pattern.exec(body);
  }
  return files;
}

function isHeadersFunction(value: unknown): value is HeadersFunction {
  return typeof value === "function";
}

function buildHeadersArgs(): RouteHeadersArgs {
  return {
    loaderHeaders: new Headers(),
    parentHeaders: new Headers(),
    actionHeaders: new Headers(),
    errorHeaders: undefined,
  };
}

function toImportSpecifier(routeFile: string): string {
  const stripped: string = routeFile
    .replace(/^routes\//, "")
    .replace(/\.tsx?$/, "");
  return `./${stripped}`;
}

const protectedRouteFiles: string[] = readProtectedRouteFiles();

describe("protected routes must not be edge-cacheable", () => {
  it("discovers protected routes from app/routes.ts", () => {
    expect(protectedRouteFiles.length).toBeGreaterThan(0);
  });

  it.each(protectedRouteFiles)(
    "%s has a non-public Cache-Control",
    async (routeFile: string) => {
      const specifier: string = toImportSpecifier(routeFile);
      const mod: Record<string, unknown> = await import(specifier);
      const headersExport: unknown = mod["headers"];
      if (!isHeadersFunction(headersExport)) {
        throw new Error(
          `${routeFile} is mounted under protected.tsx but exports no \`headers\` function. ` +
            "Add `Cache-Control: private, no-store` per docs/route-cache-policy.md.",
        );
      }
      const result: Headers | HeadersInit = headersExport(buildHeadersArgs());
      const headers: Headers = new Headers(result);
      const cacheControl: string = headers.get("Cache-Control") ?? "";
      expect(
        cacheControl,
        `${routeFile} returns a public-cacheable Cache-Control ("${cacheControl}"). ` +
          "Routes mounted under protected.tsx must use private/no-store/no-cache. " +
          "See docs/route-cache-policy.md.",
      ).not.toMatch(PUBLIC_CACHEABLE_PATTERN);
    },
  );
});
