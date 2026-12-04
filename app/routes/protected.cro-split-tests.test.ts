import { RouterContextProvider } from "react-router";
import { describe, expect, it } from "vitest";

import { action, headers, loader } from "./protected.cro-split-tests";

describe("legacy CRO split-test admin route", () => {
  it("returns private no-store headers for stale admin URLs", () => {
    const result = headers({
      loaderHeaders: new Headers(),
      parentHeaders: new Headers(),
      actionHeaders: new Headers(),
      errorHeaders: undefined,
    });

    expect(new Headers(result).get("Cache-Control")).toBe("private, no-store");
  });

  it("redirects stale CRO admin reads to Intelligems URL tests", async () => {
    const response = await loader(
      routeArgs(
        new Request("https://analytics.example.com/admin/cro-split-tests"),
      ),
    );

    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe(
      "/admin/intelligems-url-tests",
    );
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  });

  it("preserves text search when redirecting stale CRO admin reads", async () => {
    const response = await loader(
      routeArgs(
        new Request(
          "https://analytics.example.com/admin/cro-split-tests?q=neck%20cream&id=test-1",
        ),
      ),
    );

    expect(response.headers.get("Location")).toBe(
      "/admin/intelligems-url-tests?q=neck+cream",
    );
  });

  it("redirects stale CRO admin writes without applying manual mutations", async () => {
    const response = await action();

    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe(
      "/admin/intelligems-url-tests",
    );
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  });
});

function routeArgs(request: Request): Parameters<typeof loader>[0] {
  return {
    request,
    url: new URL(request.url),
    params: {},
    pattern: "/admin/cro-split-tests",
    context: new RouterContextProvider(),
  };
}
